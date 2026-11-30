"""The friendly timetable layout and filling in what's missing from the preview."""

import io
from datetime import time

import pytest
from django.core.exceptions import ValidationError
from django.core.files.uploadedfile import SimpleUploadedFile
from openpyxl import Workbook, load_workbook

from apps.academic.models import Cohort, Course, Section
from apps.administration import imports, timetable_file
from apps.enrollment.models import TeacherAssignment
from apps.identity.models import User
from apps.scheduling.models import ClassMeeting

HEADER = ["Section", "Course code", "Course title", "Day", "Start", "End", "Room", "Teacher",
          "Type"]


def book(*sheets):
    wb = Workbook()
    wb.remove(wb.active)
    for name, rows in sheets:
        ws = wb.create_sheet(name)
        for row in rows:
            ws.append(row)
    out = io.BytesIO()
    wb.save(out)
    return SimpleUploadedFile("tt.xlsx", out.getvalue(), content_type="application/zip")


def csv(*lines):
    body = ",".join(HEADER) + "\n" + "\n".join(lines) + "\n"
    return SimpleUploadedFile("tt.csv", body.encode())


def test_days_and_times_are_read_the_way_colleges_write_them():
    assert timetable_file.parse_days("Mon-Wed") == [0, 1, 2]
    assert timetable_file.parse_days("Mon, Thu") == [0, 3]
    assert timetable_file.parse_days("4-6") == [3, 4, 5]
    assert timetable_file.parse_days("Tuesday") == [1]
    assert timetable_file.parse_days("thur to sat") == [3, 4, 5]
    for bad in ("", "Xyz", "Wed-Mon", "8"):
        with pytest.raises(ValueError):
            timetable_file.parse_days(bad)
    assert timetable_file.parse_time("8:30") == time(8, 30)
    assert timetable_file.parse_time("1:45") == time(13, 45)  # afternoon, no AM/PM
    assert timetable_file.parse_time("1:45 PM") == time(13, 45)
    assert timetable_file.parse_time("12:45") == time(12, 45)
    assert timetable_file.parse_time("8.30") == time(8, 30)
    assert timetable_file.parse_time("9am") == time(9, 0)


def test_any_header_names_every_sheet_and_one_row_for_several_days(campus):
    upload = book(
        ("Notes", [["This sheet is just notes"]]),
        ("1st Sem", [["Morning shift timetable"],
                     ["Class", "Subject code", "Days", "Time", "Venue"],
                     ["3B", "cs 301", "Mon-Wed", "8:30-9:30", "B-204"]]),
        ("3rd Sem", [HEADER, ["3C", "CS-301", "", "Fri", "1:45", "2:45", "Online", "", "Lab"]]),
    )
    run = imports.preview(campus.admin, upload)
    rows = run.plan["rows"]
    assert [(r["sheet"], r["line"], r["day"], r["start"], r["end"]) for r in rows] == [
        ("1st Sem", 3, "Mon", "08:30", "09:30"), ("1st Sem", 3, "Tue", "08:30", "09:30"),
        ("1st Sem", 3, "Wed", "08:30", "09:30"), ("3rd Sem", 2, "Fri", "13:45", "14:45")]
    assert {r["status"] for r in rows} == {"new"}
    assert rows[3]["mode"] == "online" and rows[3]["kind"] == "lab"
    assert run.plan["missing"] == []


def test_a_file_without_the_columns_says_what_is_missing(campus):
    with pytest.raises(ValidationError, match="Day, Start and End"):
        imports.preview(campus.admin, book(("S", [["Section", "Course code", "Room"],
                                                  ["3B", "CS-301", "B-1"]])))


def test_missing_sections_courses_and_teachers_are_created_on_apply(
    campus, django_capture_on_commit_callbacks
):
    campus.teacher.first_name, campus.teacher.last_name = "Imran", "Teacher"
    campus.teacher.save()
    run = imports.preview(campus.admin, csv(
        "BBA-1A,GENG-101,Functional English,Mon-Tue,8:30,9:30,B21,Saima Turab,",
        "BBA-1B,GENG-101,,Mon-Tue,8:30,9:30,B21,Dr. Imran Teacher,",  # shared class, not a clash
        "3B,CS-301,,Sat,10:00,11:00,,imran@test.edu,",
    ))
    missing = {m["key"]: m for m in run.plan["missing"]}
    assert set(missing) == {"section:bba1a", "section:bba1b", "course:geng101",
                            "teacher:saima turab"}
    assert missing["section:bba1a"]["choice"] == "create"
    assert missing["teacher:saima turab"]["choice"] == "skip"
    # One department: new courses go in it without asking.
    assert missing["course:geng101"]["department_id"] == campus.cs.pk
    assert missing["course:geng101"]["title"] == "Functional English"
    assert run.plan["summary"]["clash"] == 0
    assert run.plan["summary"]["subjects_added"] == 2
    assert run.plan["summary"]["unresolved"] == 0

    # Invite the unknown teacher; until her email is given the import waits.
    run = imports.resolve(campus.admin, run, {"teacher:saima turab": {"choice": "invite"}})
    item = next(m for m in run.plan["missing"] if m["key"] == "teacher:saima turab")
    assert "email" in item["problem"] and run.plan["summary"]["unresolved"] == 1
    with pytest.raises(ValidationError, match="still need a choice"):
        imports.apply(campus.admin, run)
    run = imports.resolve(campus.admin, run, {"teacher:saima turab": {
        "choice": "invite", "email": "saima@test.edu", "first_name": "Saima",
        "last_name": "Turab"}})
    assert run.plan["summary"]["unresolved"] == 0

    with django_capture_on_commit_callbacks(execute=True):
        imports.apply(campus.admin, run)
    run.refresh_from_db()
    assert (run.result["sections_created"], run.result["courses_created"],
            run.result["teachers_invited"], run.result["subjects_added"],
            run.result["created"]) == (2, 1, 1, 2, 5)
    geng = Course.objects.get(code="GENG-101")
    assert geng.title == "Functional English" and geng.department_id == campus.cs.pk
    a = Section.objects.get(offering__course=geng, code="BBA-1A")
    assert a.cohort == Cohort.objects.get(code="BBA-1A")
    saima = User.objects.get(email="saima@test.edu")
    assert saima.kind == "teacher"
    assert TeacherAssignment.objects.filter(section=a, teacher=saima).exists()
    assert TeacherAssignment.objects.filter(section__code="BBA-1B",
                                            teacher=campus.teacher).exists()
    assert ClassMeeting.objects.filter(section=a).count() == 2
    assert ClassMeeting.objects.get(section=campus.s3b).room is None


def test_missing_items_can_be_matched_or_skipped(campus):
    run = imports.preview(campus.admin, csv(
        "3-B,CS 301,,Mon,9:00,10:00,B-1,,",       # spacing and dashes don't matter: CS-301
        "BS-CS-3B,CS-301,,Tue,9:00,10:00,B-1,,",  # really 3B, under another name
        "ZZ,CS-301,,Wed,9:00,10:00,B-1,,",
    ))
    assert {m["key"] for m in run.plan["missing"]} == {"section:bscs3b", "section:zz"}
    run = imports.resolve(campus.admin, run, {
        "section:bscs3b": {"choice": "match", "match_id": campus.c3b.pk},
        "section:zz": {"choice": "skip"},
        "unknown:key": {"choice": "create"},  # ignored
    })
    rows = run.plan["rows"]
    assert [(r["status"], r["section_id"]) for r in rows] == [
        ("new", campus.s3b.pk), ("new", campus.s3b.pk), ("error", None)]
    assert "Skipped" in rows[2]["message"]
    imports.apply(campus.admin, run)
    assert ClassMeeting.objects.filter(section=campus.s3b).count() == 2
    assert not Cohort.objects.filter(code="ZZ").exists()


def test_a_course_with_no_department_waits_for_one(campus):
    from apps.academic.models import Department

    Department.objects.create(institution=campus.inst, name="English", code="ENG")
    run = imports.preview(campus.admin, csv("3B,XYZ-1,,Mon,9:00,10:00,,,"))
    item = run.plan["missing"][0]
    assert item["key"] == "course:xyz1" and "department" in item["problem"]
    assert "Waits for a choice" in run.plan["rows"][0]["message"]
    run = imports.resolve(campus.admin, run, {"course:xyz1": {
        "choice": "create", "department_id": campus.cs.pk, "title": "Mystery"}})
    assert run.plan["summary"]["unresolved"] == 0


def test_resolve_and_template_over_the_api(client, campus):
    client.force_login(campus.admin)
    res = client.post("/api/manage/imports/timetable", {"file": csv(
        "NEW-1,CS-301,,Mon,9:00,10:00,B-1,,")})
    body = res.json()
    assert body["missing"][0]["key"] == "section:new1"
    assert {o["label"] for o in body["options"]["sections"]} == {"3B", "3C"}
    resolved = client.post(f"/api/manage/imports/{body['id']}/resolve",
                           {"choices": {"section:new1": {"choice": "skip"}}},
                           content_type="application/json")
    assert resolved.status_code == 200 and resolved.json()["summary"]["error"] == 1

    xlsx = client.get("/api/manage/imports/timetable/template.xlsx")
    wb = load_workbook(io.BytesIO(xlsx.content))
    assert wb.sheetnames == ["Timetable", "How to fill"]
    assert [c.value for c in wb["Timetable"][1]] == HEADER
    # The template's own examples read cleanly.
    rows = timetable_file.read(xlsx.content, "t.xlsx")
    assert not [r for r in rows if r.error]
