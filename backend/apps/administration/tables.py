"""Reads an uploaded or fetched table (CSV or Excel) into rows of lower-cased column -> text."""

import csv
import io
import zipfile
from datetime import date, datetime, time

from django.core.exceptions import ValidationError

MAX_ROWS = 5000
MAX_COLS = 80  # columns read from each sheet; a sheet may claim far more than it uses
MAX_CELLS = 300_000
MAX_UNZIPPED = 50 * 1024 * 1024  # an .xlsx is a zip: refuse one that unpacks to more than this
TOO_MANY_CELLS = "The file has too many cells. Remove unused sheets, rows and columns."
UNREADABLE = "That Excel file couldn't be read. Save it as .xlsx and try again."


def _cell(value) -> str:
    if value is None:
        return ""
    if isinstance(value, datetime):
        return value.strftime("%H:%M") if value.date() == date(1899, 12, 30) else value.isoformat()
    if isinstance(value, time):
        return value.strftime("%H:%M")
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, float) and value.is_integer():
        return str(int(value))  # Excel stores 42 as 42.0
    return str(value).strip()


def _from_csv(raw: bytes) -> list[list[str]]:
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise ValidationError("Save the file as CSV UTF-8 and try again.") from None
    rows, cells = [], 0
    try:
        for row in csv.reader(io.StringIO(text)):
            cells += len(row)
            if cells > MAX_CELLS:
                raise ValidationError(TOO_MANY_CELLS)
            rows.append([c.strip() for c in row])
    except csv.Error:
        raise ValidationError("That CSV file couldn't be read. Save it as CSV UTF-8.") from None
    return rows


def _open_book(raw: bytes):
    """Opens an .xlsx file for reading, after checking it doesn't unpack to something huge (a
    small file can hold gigabytes of compressed nothing)."""
    from openpyxl import load_workbook
    from openpyxl.utils.exceptions import InvalidFileException

    try:
        with zipfile.ZipFile(io.BytesIO(raw)) as zf:
            unpacked = sum(info.file_size for info in zf.infolist())
        if unpacked > MAX_UNZIPPED:
            raise ValidationError("That Excel file is too large once opened. Remove unused "
                                  "sheets, rows and columns, or save it as CSV.")
        return load_workbook(io.BytesIO(raw), read_only=True, data_only=True)
    except (InvalidFileException, zipfile.BadZipFile, KeyError, OSError):
        raise ValidationError(UNREADABLE) from None


def _rows(sheet, budget: list[int]):
    """A sheet's rows as text, at most MAX_COLS wide, counting cells against budget[0]."""
    for row in sheet.iter_rows(max_col=MAX_COLS, values_only=True):
        # Read-only sheets pad each row to the full width: only cells with something in them
        # count, so a long, narrow sheet isn't refused.
        budget[0] -= sum(1 for v in row if v is not None and v != "")
        if budget[0] < 0:
            raise ValidationError(TOO_MANY_CELLS)
        yield [_cell(v) for v in row]


def _from_xlsx(raw: bytes) -> list[list[str]]:
    book = _open_book(raw)
    try:
        rows = []
        for row in _rows(book.worksheets[0], [MAX_CELLS]):
            rows.append(row)
            if len(rows) > MAX_ROWS + 1:
                break
        return rows
    finally:
        book.close()


def read_sheets(raw: bytes) -> list[tuple[str, list[list[str]]]]:
    """Every sheet of an Excel file: (sheet name, rows of text)."""
    book = _open_book(raw)
    try:
        sheets, total, budget = [], 0, [MAX_CELLS]
        for sheet in book.worksheets:
            rows = []
            for row in _rows(sheet, budget):
                rows.append(row)
                total += 1
                if total > MAX_ROWS * 2:
                    raise ValidationError(f"Import up to {MAX_ROWS} rows at a time.")
            sheets.append((sheet.title, rows))
        return sheets
    finally:
        book.close()


def finish_plan(rows: list[dict], not_in_file: list[str], extra: dict | None = None) -> dict:
    statuses = ("new", "update", "unchanged", "remove", "error")
    counts = {s: sum(1 for r in rows if r["status"] == s) for s in statuses}
    return {
        "rows": rows,
        "summary": counts | (extra or {}) | {"rows": len(rows), "not_in_file": len(not_in_file)},
        "not_in_file": sorted(not_in_file)[:50],
    }


def read_table(raw: bytes, filename: str, required: list[str]) -> list[dict]:
    name = (filename or "").lower()
    if name.endswith(".xlsx"):
        grid = _from_xlsx(raw)
    elif name.endswith(".csv"):
        grid = _from_csv(raw)
    else:
        raise ValidationError("Upload a .csv or .xlsx file.")
    grid = [row for row in grid if any(cell for cell in row)]  # skip blank lines
    if not grid:
        raise ValidationError("The file is empty.")
    headers = [h.strip().lower().replace(" ", "_") for h in grid[0]]
    missing = [h for h in required if h not in headers]
    if missing:
        raise ValidationError(
            f"The file is missing these columns: {', '.join(missing)}. "
            "Download the template to see the expected layout."
        )
    rows = [
        {h: (row[i] if i < len(row) else "") for i, h in enumerate(headers) if h}
        for row in grid[1:]
    ]
    if not rows:
        raise ValidationError("The file has no rows.")
    if len(rows) > MAX_ROWS:
        raise ValidationError(f"Import up to {MAX_ROWS} rows at a time.")
    return rows
