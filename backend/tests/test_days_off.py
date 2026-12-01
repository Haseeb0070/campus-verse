"""Days with no classes (exams, holidays), set by admins: classes those days are off."""

import json
from datetime import date, datetime, time
from zoneinfo import ZoneInfo

import pytest
from django.core.exceptions import ValidationError

from apps.governance.models import AuditLog
from apps.notices.models import Notice
from apps.scheduling.models import ClassMeeting, Room, ScheduleChange
from apps.scheduling.reminders import send_lecture_reminders
from apps.scheduling.services import change_class, occurrences

THURSDAY = date(2026, 11, 5)
MONDAY = date(2026, 11, 9)
URL = "/api/manage/timetable/days-off"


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
    assert not Notice.objects.exists()


def test_bad_input(client, campus):
    client.force_login(campus.admin)
    assert add(client, reason=" ").status_code == 422
    assert add(client, ends_on="2026-11-01").status_code == 422
    assert add(client, ends_on="2027-06-01").status_code == 422
    assert add(client, cohort_ids=[999999]).status_code == 422
