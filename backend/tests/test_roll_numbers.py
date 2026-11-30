"""One roll number (a university) or two (an affiliated college's university and class roll)."""

import io
from datetime import time

import pytest
from django.utils import timezone
from openpyxl import load_workbook

from apps.academic.models import Institution
from apps.academic.rolls import natural
from apps.administration.import_kinds import build_people
from apps.attendance import services
from apps.enrollment.models import SectionEnrollment
from apps.scheduling.models import ClassMeeting


@pytest.fixture
def numbered(campus):
    """3B has three students; their class rolls run against their university rolls."""
    from apps.identity.models import User

    campus.inst.attendance_enabled = True
    campus.inst.save()
    rolls = [(campus.ayesha, "10", "BSCS-F23-9")]
    bilal = User.objects.create_user(email="bilal@test.edu", kind="student",
                                     institution=campus.inst)
    sara = User.objects.create_user(email="sara@test.edu", kind="student", institution=campus.inst)
    rolls += [(bilal, "9", "BSCS-F23-10"), (sara, "2", "BSCS-F23-11")]
    for student, college, uni in rolls:
        student.college_roll, student.external_id = college, uni
        student.save()
        if student != campus.ayesha:
            SectionEnrollment.objects.create(institution=campus.inst, section=campus.s3b,
                                             student=student)
    campus.bilal, campus.sara = bilal, sara
    return campus


def one(campus):
    campus.inst.roll_numbers = Institution.RollNumbers.ONE
    campus.inst.save()
    campus.s3b.refresh_from_db()


def test_numbers_inside_rolls_sort_as_numbers():
    assert sorted(["BSCS-F23-10", "BSCS-F23-9", "bscs-f23-100"], key=natural) == \
        ["BSCS-F23-9", "BSCS-F23-10", "bscs-f23-100"]
    assert sorted(["12", "9", "A1"], key=natural) == ["9", "12", "A1"]


def test_the_class_list_follows_the_class_roll_or_the_one_roll_number(numbered):
    order = [s.email for s in services.roster(numbered.s3b)]
    assert order == ["sara@test.edu", "bilal@test.edu", "ayesha@test.edu"]  # 2, 9, 10
    one(numbered)
    order = [s.email for s in services.roster(numbered.s3b)]
    assert order == ["ayesha@test.edu", "bilal@test.edu", "sara@test.edu"]  # -9, -10, -11


def test_admins_choose_and_everyone_sees_it(client, numbered):
    client.force_login(numbered.teacher)
    assert client.put("/api/manage/roll-numbers", {"roll_numbers": "one"},
                      content_type="application/json").status_code == 403
    client.force_login(numbered.admin)
    assert client.put("/api/manage/roll-numbers", {"roll_numbers": "three"},
                      content_type="application/json").status_code == 422
    r = client.put("/api/manage/roll-numbers", {"roll_numbers": "one"},
                   content_type="application/json")
    assert r.status_code == 200 and r.json() == {"roll_numbers": "one"}
    client.force_login(numbered.teacher)
    assert client.get("/api/me").json()["institution"]["roll_numbers"] == "one"
    # The register leaves out the hidden class roll; nothing is deleted.
    sheet = client.get(f"/api/attendance/sections/{numbered.s3b.pk}/sheet",
                       {"day": timezone.localdate().isoformat()}).json()
    assert {m["college_roll"] for m in sheet["marks"]} == {""}
    assert sheet["marks"][0]["university_roll"] == "BSCS-F23-9"
    numbered.ayesha.refresh_from_db()
    assert numbered.ayesha.college_roll == "10"


def test_editing_someone_at_a_one_number_college_keeps_their_hidden_class_roll(client, numbered):
    one(numbered)
    client.force_login(numbered.admin)
    r = client.patch(f"/api/manage/people/{numbered.ayesha.pk}", {
        "first_name": "Ayesha", "email": "ayesha@test.edu", "kind": "student",
        "external_id": "BSCS-F23-9", "college_roll": ""}, content_type="application/json")
    assert r.status_code == 200
    numbered.ayesha.refresh_from_db()
    assert numbered.ayesha.college_roll == "10"
    r = client.patch(f"/api/manage/people/{numbered.bilal.pk}", {
        "first_name": "Bilal", "email": "bilal@test.edu", "kind": "student",
        "external_id": "BSCS-F23-9"}, content_type="application/json")
    assert r.json()["detail"] == "Someone else already has that roll number."


def test_the_register_file_has_one_roll_column(client, numbered):
    today = timezone.localdate()
    meeting = ClassMeeting.objects.create(institution=numbered.inst, section=numbered.s3b,
                                          weekday=today.weekday(), starts_at=time(8, 30),
                                          ends_at=time(9, 30))
    services.save(numbered.teacher, numbered.s3b, today, meeting.pk,
                  {numbered.ayesha.pk: ("present", "")})
    client.force_login(numbered.teacher)

    def header(path):
        ws = load_workbook(io.BytesIO(client.get(path).content)).worksheets[0]
        return next(r for r in ws.iter_rows(values_only=True) if r and r[0] == "Sr")

    day = f"/api/attendance/sections/{numbered.s3b.pk}/day.xlsx?day={today}"
    assert header(day)[:4] == ("Sr", "College roll", "University roll", "Name")
    one(numbered)
    row = header(day)
    assert row[:4] == ("Sr", "Roll no.", "Name", "Status")
    client.force_login(numbered.admin)
    summary = header(f"/api/attendance/sections/{numbered.s3b.pk}/class-day.xlsx?day={today}")
    assert summary[:3] == ("Sr", "Roll no.", "Name") and summary[3].startswith("CS-301")


def test_people_import_and_export_follow_the_choice(client, numbered):
    rows = [{"email": "new@test.edu", "first_name": "New", "last_name": "One", "kind": "student",
             "external_id": "BSCS-F23-12", "college_roll": "9"},
            {"email": "new2@test.edu", "first_name": "New", "last_name": "Two", "kind": "student",
             "external_id": "BSCS-F23-13", "college_roll": "30"},
            {"email": "new3@test.edu", "first_name": "New", "last_name": "Three",
             "kind": "student", "external_id": "BSCS-F23-14", "college_roll": "30"}]
    plan = build_people(numbered.inst.pk, None, rows)["rows"]
    assert plan[0]["message"] == "College roll 9 already belongs to bilal@test.edu."
    assert plan[1]["status"] == "new"
    assert plan[2]["message"] == "Same college roll as line 3."

    client.force_login(numbered.admin)
    csv = client.get("/api/manage/people.csv?kind=student").content.decode("utf-8-sig")
    assert csv.startswith("University roll,College roll,")
    one(numbered)
    plan = build_people(numbered.inst.pk, None, rows)["rows"]
    assert [r["status"] for r in plan] == ["new", "new", "new"]
    assert {r["college_roll"] for r in plan} == {""}
    csv = client.get("/api/manage/people.csv?kind=student").content.decode("utf-8-sig")
    assert csv.startswith("Roll number,First name,")
    template = client.get("/api/manage/imports/people/template.csv").content.decode("utf-8-sig")
    assert template.splitlines()[0] == "email,first_name,last_name,kind,external_id"


def test_the_platform_owner_sets_it_for_a_new_college(client, campus, settings):
    settings.CAMPUSVERSE_PLATFORM_OWNERS = [campus.admin.email]
    client.force_login(campus.admin)
    r = client.post("/api/platform/colleges", {
        "name": "City University", "roll_numbers": "one", "admin_email": "head@city.edu",
        "admin_first_name": "Head"}, content_type="application/json")
    assert r.status_code == 201 and r.json()["roll_numbers"] == "one"
    college = r.json()["id"]
    # An older console that leaves it out changes nothing.
    r = client.put(f"/api/platform/colleges/{college}", {"name": "City University"},
                   content_type="application/json")
    assert r.json()["roll_numbers"] == "one"
    r = client.put(f"/api/platform/colleges/{college}",
                   {"name": "City University", "roll_numbers": "two"},
                   content_type="application/json")
    assert r.json()["roll_numbers"] == "two"
