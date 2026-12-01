"""Days with no classes (exams, holidays), set by admins: classes those days are off."""

import json
from datetime import date, datetime, time
from zoneinfo import ZoneInfo

import pytest
from django.core.exceptions import ValidationError

from apps.academic.models import Course, CourseOffering, Department, Section
from apps.enrollment.models import SectionEnrollment
from apps.governance.models import AuditLog
from apps.identity.models import RoleAssignment
from apps.notices.models import Notice
from apps.scheduling.models import ClassMeeting, Room, ScheduleChange
from apps.scheduling.reminders import send_lecture_reminders
from apps.scheduling.services import change_class, occurrences

THURSDAY = date(2026, 11, 5)
MONDAY = date(2026, 11, 9)
URL = "/api/manage/timetable/days-off"


@pytest.fixture(autouse=True)
def early_november(monkeypatch):
    """The days off in these tests are still to come."""
    from django.utils import timezone

    nov_1 = datetime(2026, 11, 1, 9, 0, tzinfo=ZoneInfo("Asia/Karachi"))
    monkeypatch.setattr(timezone, "now", lambda: nov_1)


@pytest.fixture
def week(campus):
    room = Room.objects.create(institution=campus.inst, code="B-204")
    other = Room.objects.create(institution=campus.inst, code="B-210")
    return {
        "3b": ClassMeeting.objects.create(institution=campus.inst, section=campus.s3b, weekday=3,
                                          starts_at=time(10, 30), ends_at=time(11, 50), room=room),
        "3c": ClassMeeting.objects.create(institution=campus.inst, section=campus.s3c, weekday=3,
                                          starts_at=time(10, 30), ends_at=time(11, 50),
                                          room=other),
    }


def add(client, **body):
    base = {"starts_on": "2026-11-05", "ends_on": "2026-11-06", "reason": "Mid-term exams"}
    return client.post(URL, json.dumps(base | body), content_type="application/json")


def test_a_whole_college_day_off(client, campus, week):
    client.force_login(campus.teacher)
    assert add(client).status_code == 403
    client.force_login(campus.admin)
    r = add(client)
    assert r.status_code == 201 and r.json()["classes"] == []

    occ = occurrences(campus.ayesha, THURSDAY, 1)
    assert [(o.status, o.day_off, o.note) for o in occ] == [
        ("cancelled", True, "No classes: Mid-term exams")]
    # Everyone affected was told, with an important notice.
    notice = Notice.objects.get(title="No classes on Thu 05 Nov to Fri 06 Nov")
    assert notice.priority == "important"
    assert AuditLog.objects.filter(action="timetable.days_off_added").exists()
    # The days are listed for the admin.
    assert [d["reason"] for d in client.get(URL).json()] == ["Mid-term exams"]


def test_only_chosen_classes_are_off(client, campus, week):
    client.force_login(campus.admin)
    assert add(client, cohort_ids=[campus.c3b.pk]).status_code == 201
    assert occurrences(campus.ayesha, THURSDAY, 1)[0].day_off is True   # 3B
    assert occurrences(campus.hamza, THURSDAY, 1)[0].day_off is False   # 3C has class
    targets = Notice.objects.get().targets
    assert targets.filter(scope_type="section", scope_id=campus.s3b.pk).exists()


def test_no_changes_on_or_into_a_day_off(client, campus, week):
    client.force_login(campus.admin)
    add(client, starts_on="2026-11-09", ends_on="2026-11-09", reason="Holiday")
    ClassMeeting.objects.create(institution=campus.inst, section=campus.s3b, weekday=0,
                                starts_at=time(9, 0), ends_at=time(10, 0))
    monday_class = ClassMeeting.objects.get(weekday=0)
    with pytest.raises(ValidationError, match="no classes that day"):
        change_class(campus.teacher, meeting=monday_class, day=MONDAY, status="cancelled")
    with pytest.raises(ValidationError, match="no classes on Mon 09 Nov"):
        change_class(campus.teacher, meeting=week["3b"], day=THURSDAY, status="moved",
                     new_date=MONDAY, new_starts_at=time(12, 0), new_ends_at=time(13, 0))
    assert not ScheduleChange.objects.exists()


def test_no_reminders_on_a_day_off(client, campus, week, settings):
    client.force_login(campus.admin)
    add(client)
    tz = ZoneInfo(campus.inst.timezone)
    assert send_lecture_reminders(datetime(2026, 11, 5, 10, 20, tzinfo=tz)) == 0


def test_removing_brings_classes_back_and_withdraws_the_notice(client, campus, week):
    client.force_login(campus.admin)
    day_off = add(client).json()
    assert client.delete(f"{URL}/{day_off['id']}").status_code == 204
    assert occurrences(campus.ayesha, THURSDAY, 1)[0].status == "scheduled"
    assert not Notice.objects.filter(title__startswith="No classes").exists()


def test_bad_input(client, campus):
    client.force_login(campus.admin)
    assert add(client, reason=" ").status_code == 422
    assert add(client, ends_on="2026-11-01").status_code == 422
    assert add(client, ends_on="2027-06-01").status_code == 422
    assert add(client, cohort_ids=[999999]).status_code == 422


@pytest.fixture
def maths(campus):
    """A second department with its own class on Thursday."""
    dept = Department.objects.create(institution=campus.inst, name="Mathematics", code="MA")
    course = Course.objects.create(institution=campus.inst, department=dept, code="MA-101",
                                   title="Calculus")
    offering = CourseOffering.objects.create(institution=campus.inst, course=course,
                                             term=campus.term)
    section = Section.objects.create(institution=campus.inst, offering=offering, code="3B",
                                     cohort=campus.c3b)
    ClassMeeting.objects.create(institution=campus.inst, section=section, weekday=3,
                                starts_at=time(12, 0), ends_at=time(13, 0))
    SectionEnrollment.objects.create(institution=campus.inst, section=section,
                                     student=campus.ayesha)
    return dept


def test_a_coordinator_sets_days_off_for_their_department_only(client, campus, week, maths):
    RoleAssignment.objects.create(institution=campus.inst, user=campus.teacher,
                                  role="department_coordinator", department=maths)
    client.force_login(campus.teacher)
    opts = client.get(f"{URL}/options").json()
    assert opts["whole_college"] is False
    assert [d["name"] for d in opts["departments"]] == ["Mathematics"]
    # Their department by default; never the whole college or another department.
    r = add(client, reason="Maths week")
    assert r.status_code == 201 and r.json()["department"] == "Mathematics"
    cs = Department.objects.get(code="CS")
    assert add(client, department_id=cs.pk).status_code == 403

    week_for_ayesha = occurrences(campus.ayesha, THURSDAY, 1)
    assert {(o.course_code, o.day_off) for o in week_for_ayesha} == {
        ("CS-301", False), ("MA-101", True)}
    # Only the Maths department was told.
    assert Notice.objects.get().targets.filter(scope_type="department",
                                               scope_id=maths.pk).exists()

    # They see the college's days off but can't remove them; they can remove their own.
    client.force_login(campus.admin)
    college = add(client, starts_on="2026-11-20", ends_on="2026-11-20").json()
    client.force_login(campus.teacher)
    mine = {d["reason"]: d for d in client.get(URL).json()}
    assert mine["Mid-term exams"]["can_remove"] is False
    assert mine["Maths week"]["can_remove"] is True
    assert client.delete(f"{URL}/{college['id']}").status_code == 403
    assert client.delete(f"{URL}/{mine['Maths week']['id']}").status_code == 204


def test_an_admin_can_set_one_department(client, campus, week, maths):
    client.force_login(campus.admin)
    assert add(client, department_id=maths.pk).status_code == 201
    assert {(o.course_code, o.day_off) for o in occurrences(campus.ayesha, THURSDAY, 1)} == {
        ("CS-301", False), ("MA-101", True)}


def test_people_without_the_role_cant_set_days_off(client, campus):
    client.force_login(campus.teacher)
    assert client.get(f"{URL}/options").status_code == 403
    assert add(client).status_code == 403


def test_days_off_show_in_the_calendar_of_the_people_they_affect(client, campus, week, maths):
    client.force_login(campus.admin)
    add(client, department_id=maths.pk, reason="Maths week")
    cal = "/api/timetable/days-off?start=2026-11-01&end=2026-11-30"
    admin_view = client.get(cal).json()
    assert admin_view["can_add"] is True and admin_view["days"][0]["applies_to"] == "Mathematics"
    # Ayesha takes Maths: she sees it, but can't mark or remove days off.
    client.force_login(campus.ayesha)
    mine = client.get(cal).json()
    assert mine["can_add"] is False
    assert [(d["reason"], d["can_remove"]) for d in mine["days"]] == [("Maths week", False)]
    # Hamza (3C) has no Maths: nothing for him.
    client.force_login(campus.hamza)
    assert client.get(cal).json()["days"] == []


def test_removing_tells_people_classes_are_back_on(client, campus, week):
    client.force_login(campus.admin)
    day_off = add(client).json()
    client.delete(f"{URL}/{day_off['id']}")
    assert list(Notice.objects.values_list("title", flat=True)) == [
        "Classes are back on: Thu 05 Nov to Fri 06 Nov"]


def test_days_already_over_are_recorded_quietly_and_not_twice(client, campus, week):
    client.force_login(campus.admin)
    r = add(client, starts_on="2026-10-01", ends_on="2026-10-01", reason="Rain")
    assert r.status_code == 201 and not Notice.objects.exists()
    again = add(client, starts_on="2026-10-01", ends_on="2026-10-01", reason="Rain")
    assert again.status_code == 422
