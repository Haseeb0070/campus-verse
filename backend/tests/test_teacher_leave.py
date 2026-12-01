"""A teacher marks leave: their classes those days are cancelled and the students told."""

import json
from datetime import date, datetime, time
from zoneinfo import ZoneInfo

import pytest
from django.core.exceptions import ValidationError

from apps.enrollment.models import TeacherAssignment
from apps.governance.models import AuditLog
from apps.identity.models import User
from apps.notices.models import Notice
from apps.notifications.models import Notification
from apps.scheduling import leave
from apps.scheduling.models import ClassMeeting, Room, TeacherLeave
from apps.scheduling.reminders import send_lecture_reminders
from apps.scheduling.services import change_class, occurrences

THURSDAY = date(2026, 11, 5)
MONDAY = date(2026, 11, 9)
URL = "/api/timetable/leave"


@pytest.fixture(autouse=True)
def early_november(monkeypatch):
    monkeypatch.setattr(leave, "_today", lambda user: date(2026, 11, 1))


@pytest.fixture
def week(campus):
    room = Room.objects.create(institution=campus.inst, code="B-204")
    return {
        "3b": ClassMeeting.objects.create(institution=campus.inst, section=campus.s3b, weekday=3,
                                          starts_at=time(10, 30), ends_at=time(11, 50), room=room),
        "3c": ClassMeeting.objects.create(institution=campus.inst, section=campus.s3c, weekday=3,
                                          starts_at=time(10, 30), ends_at=time(11, 50)),
    }


def add(client, **body):
    base = {"starts_on": "2026-11-05", "ends_on": "2026-11-06", "reason": "Sick"}
    return client.post(URL, json.dumps(base | body), content_type="application/json")


def test_leave_cancels_the_teachers_classes_and_tells_the_students(client, campus, week):
    client.force_login(campus.teacher)
    assert client.get(URL).json() == {"can_add": True, "leave": []}
    r = add(client)
    assert r.status_code == 201 and r.json()["classes"] == 1

    occ = occurrences(campus.ayesha, THURSDAY, 1)
    assert [(o.status, o.on_leave, o.note) for o in occ] == [
        ("cancelled", True, "Teacher on leave: Sick")]
    # Another teacher's class (3C) still runs.
    assert occurrences(campus.hamza, THURSDAY, 1)[0].status == "scheduled"

    notice = Notice.objects.get()
    assert notice.priority == "important" and "on leave" in notice.title
    assert list(notice.targets.values_list("scope_type", "scope_id")) == [
        ("section", campus.s3b.pk)]
    assert AuditLog.objects.filter(action="schedule.leave_added").exists()
    assert [lv["reason"] for lv in client.get(URL).json()["leave"]] == ["Sick"]


def test_no_reminders_and_no_changes_while_on_leave(client, campus, week):
    client.force_login(campus.teacher)
    add(client)
    tz = ZoneInfo(campus.inst.timezone)
    send_lecture_reminders(datetime(2026, 11, 5, 10, 20, tzinfo=tz))
    # Only 3C, which still runs, is reminded: not the teacher on leave nor 3B's students.
    reminded = set(Notification.objects.filter(kind=Notification.Kind.CLASS_REMINDER)
                   .values_list("recipient_id", flat=True))
    assert reminded == {campus.hamza.pk}
    with pytest.raises(ValidationError, match="on leave"):
        change_class(campus.teacher, meeting=week["3b"], day=THURSDAY, status="cancelled")
    with pytest.raises(ValidationError, match="on leave on Thu 05 Nov"):
        change_class(campus.teacher, meeting=week["3b"], day=date(2026, 10, 29), status="moved",
                     new_date=THURSDAY, new_starts_at=time(14, 0), new_ends_at=time(15, 0))


def test_removing_leave_brings_classes_back_and_withdraws_the_notice(client, campus, week):
    client.force_login(campus.teacher)
    lv = add(client).json()["leave"]
    assert client.delete(f"{URL}/{lv['id']}").status_code == 204
    assert occurrences(campus.ayesha, THURSDAY, 1)[0].status == "scheduled"
    assert not Notice.objects.exists() and not TeacherLeave.objects.exists()


def test_only_teachers_and_only_their_own(client, campus, week):
    client.force_login(campus.ayesha)
    assert client.get(URL).json()["can_add"] is False
    assert add(client).status_code == 403
    client.force_login(campus.teacher)
    lv = add(client).json()["leave"]
    other = User.objects.create_user(email="sara@test.edu", password="x",
                                     institution=campus.inst, kind=User.Kind.TEACHER)
    TeacherAssignment.objects.create(institution=campus.inst, section=campus.s3c, teacher=other)
    client.force_login(other)
    assert client.delete(f"{URL}/{lv['id']}").status_code == 404


def test_bad_input(client, campus, week):
    client.force_login(campus.teacher)
    assert add(client, ends_on="2026-11-04").json()["detail"].startswith("The last day")
    assert add(client, starts_on="2026-10-01", ends_on="2026-10-02").json()["detail"] == (
        "That leave is already over.")
    assert add(client).status_code == 201
    overlap = add(client, starts_on="2026-11-06", ends_on="2026-11-09")
    assert "already on leave" in overlap.json()["detail"]


def test_leave_with_no_classes_sends_no_notice(client, campus, week):
    client.force_login(campus.teacher)
    r = add(client, starts_on="2026-11-09", ends_on="2026-11-10", reason="")
    assert r.status_code == 201 and r.json()["classes"] == 0
    assert not Notice.objects.exists()
