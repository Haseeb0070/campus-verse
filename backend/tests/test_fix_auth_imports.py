"""Imports: oversized files and spreadsheet bombs are refused early, other colleges' accounts
stay private, every choice is audited, and a preview can't be applied into a new term."""

import io
import zipfile
from datetime import date

import pytest
from django.core.exceptions import ValidationError
from django.core.files.uploadedfile import SimpleUploadedFile
from openpyxl import Workbook

from apps.academic.models import AcademicTerm
from apps.administration import imports, people, tables
from apps.administration.models import ImportRun
from apps.governance.models import AuditLog

UNUSABLE = "That email can't be used. Use a different address."


@pytest.fixture(autouse=True)
def quiet(monkeypatch, settings, tmp_path):
    settings.MEDIA_ROOT = tmp_path
    monkeypatch.setattr("apps.core.realtime.broadcast", lambda channels, data: None)


def csv(name, *lines):
    return SimpleUploadedFile(name, ("\n".join(lines) + "\n").encode(), content_type="text/csv")


def workbook(fill) -> bytes:
    book = Workbook()
    fill(book.active)
    out = io.BytesIO()
    book.save(out)
    return out.getvalue()


# Size limits ----------------------------------------------------------------------------------


class Unreadable(SimpleUploadedFile):
    def read(self, *args):
        raise AssertionError("an oversized upload must be refused before it is read")


def test_an_upload_over_10_mb_is_refused_before_reading(campus):
    big = Unreadable("people.csv", b"x", content_type="text/csv")
    big.size = imports.MAX_UPLOAD_BYTES + 1
    with pytest.raises(ValidationError, match="larger than 10 MB"):
        imports.preview(campus.admin, big, kind="people")
    assert not ImportRun.objects.exists()


def test_an_xlsx_that_unpacks_to_too_much_is_refused():
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("xl/worksheets/sheet1.xml", b"\0" * (tables.MAX_UNZIPPED + 1))
    raw = out.getvalue()
    assert len(raw) < 1024 * 1024  # small on the way in
    with pytest.raises(ValidationError, match="too large once opened"):
        tables.read_sheets(raw)
    with pytest.raises(ValidationError, match="too large once opened"):
        tables.read_table(raw, "x.xlsx", [])


def test_only_the_first_columns_of_a_wide_sheet_are_read():
    def fill(sheet):
        sheet.append(["email", "first_name"])
        sheet.cell(row=2, column=5000, value="far away")

    [(_, rows)] = tables.read_sheets(workbook(fill))
    assert max(len(r) for r in rows) == tables.MAX_COLS


def test_too_many_cells_are_refused(monkeypatch):
    monkeypatch.setattr(tables, "MAX_CELLS", 50)

    def fill(sheet):
        for i in range(30):
            sheet.append([i, i, i])

    with pytest.raises(ValidationError, match="too many cells"):
        tables.read_sheets(workbook(fill))
    with pytest.raises(ValidationError, match="too many cells"):
        tables.read_table(b"a,b,c\n" * 30, "x.csv", [])


# Other colleges' accounts ---------------------------------------------------------------------


def test_inviting_another_colleges_email_says_nothing_about_it(campus):
    with pytest.raises(ValidationError) as err:
        people.invite(campus.admin, email=campus.outsider.email, first_name="X", last_name="",
                      kind="student")
    assert err.value.messages == [UNUSABLE]
    with pytest.raises(ValidationError, match="already has an account"):  # own college: clear
        people.invite(campus.admin, email=campus.ayesha.email, first_name="X", last_name="",
                      kind="student")


def test_moving_someone_to_another_colleges_email_says_nothing_about_it(campus):
    with pytest.raises(ValidationError) as err:
        people.update_person(campus.admin, campus.ayesha, first_name="Ayesha", last_name="",
                             email=campus.outsider.email, kind="student")
    assert err.value.messages == [UNUSABLE]
    with pytest.raises(ValidationError, match="Someone else already has that email"):
        people.update_person(campus.admin, campus.ayesha, first_name="Ayesha", last_name="",
                             email=campus.hamza.email, kind="student")


def test_people_import_says_nothing_about_other_colleges(campus):
    run = imports.preview(campus.admin, csv(
        "people.csv", "email,first_name,last_name,kind", f"{campus.outsider.email},S,O,student",
    ), kind="people")
    assert run.plan["rows"][0]["message"] == UNUSABLE


# Audit, locking and the term ------------------------------------------------------------------


def test_resolve_choices_are_audited(campus):
    run = imports.preview(campus.admin, csv(
        "tt.csv", "section,course_code,day,start,end", "ZZ,CS-301,Wed,9:00,10:00",
    ))
    imports.resolve(campus.admin, run, {"section:zz": {"choice": "skip"},
                                        "unknown:key": {"choice": "create"}})
    log = AuditLog.objects.get(action="import.resolved")
    assert log.actor == campus.admin and log.target_id == str(run.pk)
    assert log.changes["choices"] == {"section:zz": {"choice": "skip"}}


def test_discard_happens_once(campus):
    run = imports.preview(campus.admin, csv(
        "people.csv", "email,first_name,last_name,kind", "z@test.edu,Zed,Q,staff"), kind="people")
    imports.discard(campus.admin, run)
    with pytest.raises(ValidationError, match="waiting for review"):
        imports.discard(campus.admin, run)  # the stale object is re-read under a lock
    assert AuditLog.objects.filter(action="import.discarded").count() == 1


def test_a_preview_is_not_applied_into_a_new_term(campus):
    run = imports.preview(campus.admin, csv("e.csv", "course_code,section,person",
                                           "CS-301,3C,ayesha@test.edu"), kind="enrollment")
    AcademicTerm.objects.filter(pk=campus.term.pk).update(is_current=False)
    AcademicTerm.objects.create(institution=campus.inst, name="Spring 2027", code="S27",
                                starts_on=date(2027, 2, 1), ends_on=date(2027, 6, 30),
                                is_current=True)
    with pytest.raises(ValidationError, match="current term changed"):
        imports.apply(campus.admin, run)
    run.refresh_from_db()
    assert run.status == ImportRun.Status.PREVIEW


def test_people_imports_need_no_term(campus):
    run = imports.preview(campus.admin, csv(
        "people.csv", "email,first_name,last_name,kind", "z@test.edu,Zed,Q,staff"), kind="people")
    AcademicTerm.objects.update(is_current=False)
    assert imports.apply(campus.admin, run).status == ImportRun.Status.APPLIED
