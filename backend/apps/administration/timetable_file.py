"""Reading a timetable file in the simple CampusVerse layout: one row per class.

The layout is meant to be easy to fill by hand or export from any system:

    Section | Course code | Course title | Day     | Start | End   | Room  | Teacher      | Type
    BBA-1A  | GENG-101    | English I    | Mon-Wed | 8:30  | 9:30  | B21   | Saima Turab  | Lecture

It's forgiving about how a college writes things:
- column names: "Course code", "course_code", "Subject code" and the like all work, in any order;
  a title row or two above the header is fine;
- every sheet of an Excel file with this header is read (one sheet per semester is common), and
  other sheets (notes, instructions) are skipped;
- days: "Mon", "Monday", "Mon-Wed", "Mon, Thu", "1-3" (1 is Monday);
- times: "8:30", "08:30", "1:45 PM", "13:45", "8.30", or one "Time" column like "8:30-9:30";
  a time from 1:00 to 6:59 without AM/PM is read as afternoon, since classes don't run at 3 am;
- teachers: an email, the college's ID or a name; several separated by "/" or ";".
"""

import io
import re
from dataclasses import dataclass, field
from datetime import datetime, time

from django.core.exceptions import ValidationError

from .tables import MAX_ROWS, _from_csv, read_sheets

# Canonical column -> the names a college might give it (compared without case, spaces or
# punctuation).
COLUMNS = {
    "section": ["section", "class", "classsection", "group", "cohort", "batch", "sectioncode"],
    "course_code": ["coursecode", "course", "subjectcode", "code", "courseno", "coursenumber"],
    "course_title": ["coursetitle", "title", "subject", "subjectname", "coursename"],
    "day": ["day", "days", "weekday", "weekdays"],
    "start": ["start", "starttime", "from", "begins", "starts"],
    "end": ["end", "endtime", "to", "ends", "finish"],
    "time": ["time", "timing", "timings", "slot", "period"],
    "room": ["room", "venue", "roomno", "location", "hall"],
    "teacher": ["teacher", "teachers", "instructor", "faculty", "lecturer", "teachername"],
    "kind": ["type", "kind", "classtype"],
    "mode": ["mode"],
}
ALIAS = {name: col for col, names in COLUMNS.items() for name in names}

# What the template and the guide show, in order: (header, required, example, accepted).
GUIDE = [
    ("Section", True, "BBA-1A",
     "The section (class) code, as in Manage → Sections. A new one can be created in the "
     "preview."),
    ("Course code", True, "GENG-101",
     "The course code. Spacing and dashes don't matter: BBA 203 is BBA-203. A new course can be "
     "created in the preview."),
    ("Course title", False, "Functional English",
     "Only used when the course is new."),
    ("Day", True, "Mon-Wed",
     "Mon, Monday, a range like Mon-Wed, a list like Mon, Thu, or numbers 1-7 (1 is Monday)."),
    ("Start", True, "8:30",
     "8:30, 13:45 or 1:45 PM. 1:00 to 6:59 without AM/PM is read as afternoon."),
    ("End", True, "9:30",
     "Same as Start. Or leave Start and End out and use one Time column: 8:30-9:30."),
    ("Room", False, "B-21",
     "Any room name; new rooms are added. Online for an online class. Blank if not decided."),
    ("Teacher", False, "Saima Turab",
     "Email, college ID or name. Several: separate with / or ;. Unknown teachers can be matched "
     "or invited in the preview."),
    ("Type", False, "Lecture",
     "Lecture, Lab or Tutorial. Blank is Lecture."),
]
EXAMPLES = [
    ["BBA-1A", "GENG-101", "Functional English", "Mon-Wed", "8:30", "9:30", "B-21",
     "Saima Turab", "Lecture"],
    ["BBA-1A", "BBA-102", "Principles of Management", "Thu-Sat", "9:30", "10:30", "B-21",
     "Sana Shahzad", "Lecture"],
    ["BSCS-1A", "CSC-110", "Programming Fundamentals", "Mon, Wed", "11:45", "1:45", "Lab-2",
     "Naveed Arshad", "Lab"],
    ["BSCS-1A", "GE-167", "Pakistan Studies", "Fri", "12:45", "1:45", "Online", "", ""],
]

DAY_NAMES = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
DAY_LABEL = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
KINDS = {"lecture": "lecture", "theory": "lecture", "lec": "lecture", "lab": "lab",
         "practical": "lab", "tutorial": "tutorial", "tut": "tutorial", "": "lecture"}
TITLES = {"dr", "prof", "professor", "mr", "mrs", "ms", "miss", "sir", "madam", "engr", "hafiz"}


def norm(value: str) -> str:
    """For matching codes: case, spaces and punctuation don't count ("BBA 203" is "BBA-203")."""
    return re.sub(r"[^a-z0-9]", "", (value or "").lower())


def person_key(name: str) -> str:
    """For matching names: titles and punctuation don't count ("Dr. Abdul Rauf" is "abdul rauf")."""
    words = re.sub(r"[^a-z0-9 ]", " ", (name or "").lower()).split()
    return " ".join(w for w in words if w not in TITLES)


def _header_key(text: str) -> str:
    return re.sub(r"[^a-z0-9]", "", (text or "").lower())


@dataclass
class FileRow:
    line: int
    sheet: str
    section: str = ""
    course_code: str = ""
    course_title: str = ""
    days: list[int] = field(default_factory=list)
    start: time | None = None
    end: time | None = None
    room: str = ""
    teachers: list[str] = field(default_factory=list)
    kind: str = "lecture"
    mode: str = ""  # "" = decided by the room
    error: str = ""
    raw_day: str = ""

    @property
    def where(self) -> str:
        return f"{self.sheet} · row {self.line}" if self.sheet else f"Line {self.line}"


def parse_days(text: str) -> list[int]:
    """ "Mon-Wed" -> [0, 1, 2]; "Mon, Thu" -> [0, 3]; "1-3" -> [0, 1, 2]."""

    def one(token: str) -> int:
        token = token.strip().lower().rstrip(".")
        if token.isdigit() and 1 <= int(token) <= 7:
            return int(token) - 1
        if len(token) >= 2:
            for i, name in enumerate(DAY_NAMES):
                if name.startswith(token[:3]) or token.startswith(name):
                    # "tu" and "th" need three letters to tell Tuesday from Thursday.
                    if len(token) == 2 and token in ("tu", "th", "sa", "su"):
                        continue
                    return i
        raise ValueError(token)

    days: list[int] = []
    text = (text or "").strip()
    if not text:
        raise ValueError("blank")
    for part in re.split(r"\s*(?:,|;|/|&|\band\b)\s*", text, flags=re.I):
        if not part:
            continue
        bounds = re.split(r"\s*(?:-|–|—|\bto\b)\s*", part, flags=re.I)
        if len(bounds) == 1:
            found = [one(bounds[0])]
        elif len(bounds) == 2:
            a, b = one(bounds[0]), one(bounds[1])
            if b < a:
                raise ValueError(part)
            found = list(range(a, b + 1))
        else:
            raise ValueError(part)
        days += [d for d in found if d not in days]
    return sorted(days)


def parse_time(text: str) -> time:
    value = (text or "").strip().upper().replace(".", ":")
    value = re.sub(r"\s+", " ", value)
    value = re.sub(r"(\d)(AM|PM)$", r"\1 \2", value)
    if re.fullmatch(r"\d{1,2}", value):
        value += ":00"
    if re.fullmatch(r"\d{1,2} (AM|PM)", value):
        value = value.replace(" ", ":00 ")
    for fmt in ("%H:%M", "%I:%M %p", "%H:%M:%S"):
        try:
            parsed = datetime.strptime(value, fmt).time()
        except ValueError:
            continue
        if fmt == "%H:%M" and 1 <= parsed.hour <= 6:  # "1:45" on a college timetable is 13:45
            parsed = parsed.replace(hour=parsed.hour + 12)
        return parsed
    raise ValueError(text)


def _split_time(text: str) -> tuple[str, str]:
    parts = re.split(r"\s*(?:-|–|—|\bto\b)\s*", (text or "").strip(), flags=re.I)
    if len(parts) != 2:
        raise ValueError(text)
    return parts[0], parts[1]


def _find_header(grid: list[list[str]]) -> tuple[int, dict[int, str]] | None:
    """The first row near the top that names the required columns: (index, column -> field)."""
    for index, row in enumerate(grid[:15]):
        mapping = {}
        for col, text in enumerate(row):
            key = ALIAS.get(_header_key(text))
            if key and key not in mapping.values():
                mapping[col] = key
        fields = set(mapping.values())
        if {"section", "course_code", "day"} <= fields and (
            {"start", "end"} <= fields or "time" in fields
        ):
            return index, mapping
    return None


def _missing_columns(grid: list[list[str]]) -> list[str]:
    best: set[str] = set()
    for row in grid[:15]:
        found = {ALIAS.get(_header_key(t)) for t in row} - {None}
        if len(found) > len(best):
            best = found
    need = ["Section", "Course code", "Day"]
    names = {"Section": "section", "Course code": "course_code", "Day": "day"}
    missing = [n for n in need if names[n] not in best]
    if not ({"start", "end"} <= best or "time" in best):
        missing.append("Start and End (or Time)")
    return missing


def _to_row(line: int, sheet: str, values: dict[str, str]) -> FileRow:
    row = FileRow(line=line, sheet=sheet, section=values.get("section", "").strip(),
                  course_code=values.get("course_code", "").strip(),
                  course_title=" ".join(values.get("course_title", "").split()),
                  room=values.get("room", "").strip(), raw_day=values.get("day", "").strip())
    if not row.section:
        row.error = "The section is blank."
        return row
    if not row.course_code:
        row.error = "The course code is blank."
        return row
    try:
        row.days = parse_days(row.raw_day)
    except ValueError:
        row.error = (f"“{row.raw_day or 'blank'}” isn't a day. Use Mon, Mon-Wed, Mon, Thu "
                     "or 1-7.")
        return row
    try:
        if values.get("start") or values.get("end"):
            start_text, end_text = values.get("start", ""), values.get("end", "")
        else:
            start_text, end_text = _split_time(values.get("time", ""))
    except ValueError:
        row.error = (f"“{values.get('time') or 'blank'}” isn't a time range. Use 8:30-9:30, "
                     "or Start and End columns.")
        return row
    for name, text in (("start", start_text), ("end", end_text)):
        try:
            setattr(row, name, parse_time(text))
        except ValueError:
            row.error = f"“{text or 'blank'}” isn't a time. Use 8:30, 13:45 or 1:45 PM."
            return row
    if row.end <= row.start:
        row.error = "The class has to end after it starts."
        return row
    kind = values.get("kind", "").strip().lower()
    if kind not in KINDS:
        row.error = f"“{values.get('kind')}” isn't a type. Use Lecture, Lab or Tutorial."
        return row
    row.kind = KINDS[kind]
    mode = values.get("mode", "").strip().lower().replace(" ", "_")
    if mode not in ("", "in_person", "online"):
        row.error = "Mode is in_person or online."
        return row
    if row.room.lower() == "online":
        mode, row.room = "online", ""
    row.mode = mode or "in_person"
    if row.mode == "online":
        row.room = ""
    row.teachers = [t.strip() for t in re.split(r"\s*[/;&]\s*", values.get("teacher", ""))
                    if t.strip()]
    return row


def read(raw: bytes, filename: str) -> list[FileRow]:
    name = (filename or "").lower()
    if name.endswith(".xlsx"):
        sheets = read_sheets(raw)
    elif name.endswith(".csv"):
        sheets = [("", _from_csv(raw))]
    else:
        raise ValidationError("Upload a .csv or .xlsx file.")
    rows: list[FileRow] = []
    first_grid = None
    for sheet, grid in sheets:
        if first_grid is None and any(any(c for c in r) for r in grid):
            first_grid = grid
        found = _find_header(grid)
        if found is None:
            continue
        index, mapping = found
        for offset, cells in enumerate(grid[index + 1:], start=index + 2):
            if not any(c for c in cells):
                continue
            values = {key: (cells[col] if col < len(cells) else "")
                      for col, key in mapping.items()}
            rows.append(_to_row(offset, sheet if len(sheets) > 1 else "", values))
            if len(rows) > MAX_ROWS:
                raise ValidationError(f"Import up to {MAX_ROWS} classes at a time.")
    if not rows:
        if first_grid is None:
            raise ValidationError("The file is empty.")
        missing = _missing_columns(first_grid)
        if missing:
            raise ValidationError(
                f"The file is missing these columns: {', '.join(missing)}. "
                "Download the template to see the layout."
            )
        raise ValidationError("The file has no classes under its header row.")
    return rows


# The template ----------------------------------------------------------------------------------


def template_xlsx() -> bytes:
    """The timetable template: a Timetable sheet with examples, and a How to fill sheet."""
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.worksheet.datavalidation import DataValidation

    book = Workbook()
    sheet = book.active
    sheet.title = "Timetable"
    bold = Font(bold=True)
    fill = PatternFill("solid", fgColor="E8EEF7")
    sheet.append([h for h, *_ in GUIDE])
    for cell in sheet[1]:
        cell.font, cell.fill = bold, fill
    for example in EXAMPLES:
        sheet.append(example)
    for col, width in zip("ABCDEFGHI", (12, 13, 28, 12, 8, 8, 10, 22, 11), strict=True):
        sheet.column_dimensions[col].width = width
    sheet.freeze_panes = "A2"
    kinds = DataValidation(type="list", formula1='"Lecture,Lab,Tutorial"', allow_blank=True)
    sheet.add_data_validation(kinds)
    kinds.add("I2:I2000")
    # Times typed as 8:30 stay as written rather than turning into Excel times.
    for col in "EF":
        for r in range(2, 2001):
            sheet[f"{col}{r}"].number_format = "@"

    guide = book.create_sheet("How to fill")
    guide.append(["Column", "Needed?", "Example", "What to write"])
    for cell in guide[1]:
        cell.font, cell.fill = bold, fill
    for header, required, example, about in GUIDE:
        guide.append([header, "Yes" if required else "Optional", example, about])
    guide.append([])
    for note in [
        "One row per class. A class on several days can be one row: Mon-Wed or Mon, Thu.",
        "You can add more sheets with the same columns, for example one per semester.",
        "A title row above the header is fine. Sheets without these columns are skipped.",
        "The file is the whole week of every subject in it: a subject's classes left out are "
        "removed. Subjects not in the file stay as they are.",
        "Nothing changes until you review the preview and apply it.",
    ]:
        guide.append([note])
    for col, width in zip("ABCD", (14, 10, 20, 90), strict=True):
        guide.column_dimensions[col].width = width
    for row in guide.iter_rows(min_row=2):
        for cell in row:
            cell.alignment = Alignment(wrap_text=True, vertical="top")
    out = io.BytesIO()
    book.save(out)
    return out.getvalue()


def template_csv() -> str:
    lines = [",".join(h for h, *_ in GUIDE)]
    for example in EXAMPLES:
        lines.append(",".join(f'"{v}"' if "," in v else v for v in example))
    return "\n".join(lines) + "\n"
