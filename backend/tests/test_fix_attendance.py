"""CR/GR attendance can't be changed behind the teacher's back, and registers stay consistent."""

from datetime import date, timedelta

import pytest
from django.core.exceptions import PermissionDenied, ValidationError

from apps.attendance import services as attendance
from apps.attendance.models import AttendanceSession
from apps.classreps import services
from apps.classreps.models import RepRequest
from apps.notifications.models import Notification
from apps.scheduling.models import ScheduleChange
from apps.scheduling.services import change_class, mark_late

from .test_classreps import freezer, klass, quiet  # noqa: F401  (fixtures)


@pytest.fixture
def on(klass, freezer):  # noqa: F811
    klass.inst.attendance_enabled = True
    klass.inst.save()
    freezer.move_to("2026-12-07 12:00")
    for person in (klass.ayesha, klass.sana, klass.teacher):
        person.refresh_from_db()
    return klass


def take(user, campus, marks, change=False, day=None):
    return attendance.save(user, campus.s3b, day or campus.day, campus.meeting.pk, marks,
                           change=change)


def test_a_rep_cannot_mark_themselves(on):
    session = take(on.ayesha, on, {on.ayesha.pk: ("present", ""), on.sana.pk: ("present", "")})
    marked = set(session.records.values_list("student_id", flat=True))
    assert marked == {on.sana.pk}  # her own mark is left for the teacher


def test_changing_an_approved_register_asks_the_teacher_again(on):
    session = take(on.ayesha, on, {on.sana.pk: ("absent", "")})
    req = RepRequest.objects.get(action="attendance")
    services.teacher_decide(on.teacher, req, True)
    session.refresh_from_db()
    assert session.confirmed is True

    take(on.ayesha, on, {on.sana.pk: ("present", "")}, change=True)
    session.refresh_from_db()
    req.refresh_from_db()
    assert session.confirmed is False and req.stage == "teacher_approval"
    assert Notification.objects.filter(recipient=on.teacher,
                                       title__startswith="Approve again?").exists()


def test_a_rep_cannot_change_the_teachers_register(on):
    take(on.teacher, on, {on.sana.pk: ("absent", ""), on.ayesha.pk: ("absent", "")})
    with pytest.raises(PermissionDenied, match="only they or a coordinator"):
        take(on.ayesha, on, {on.sana.pk: ("present", "")}, change=True)
    assert not RepRequest.objects.exists()


def test_declining_only_removes_a_reps_own_register(on):
    session = take(on.ayesha, on, {on.sana.pk: ("absent", "")})
    req = RepRequest.objects.get(action="attendance")
    # The teacher corrects it instead of approving: it counts, and the request is settled.
    take(on.teacher, on, {on.ayesha.pk: ("present", "")}, change=True)
    session.refresh_from_db()
    req.refresh_from_db()
    assert session.confirmed is True and req.stage == "applied"
    with pytest.raises(ValidationError):
        services.teacher_decide(on.teacher, req, False)
    assert AttendanceSession.objects.filter(pk=session.pk).exists()


def test_approving_checks_the_marks_are_the_ones_seen(on, client):
    take(on.ayesha, on, {on.sana.pk: ("absent", "")})
    client.force_login(on.teacher)
    seen = client.get("/api/reps/requests").json()[0]
    assert seen["version"]
    take(on.ayesha, on, {on.sana.pk: ("present", "")}, change=True)
    r = client.post(f"/api/reps/requests/{seen['id']}/decide",
                    {"approve": True, "version": seen["version"]},
                    content_type="application/json")
    assert r.status_code == 422 and "changed since" in r.json()["detail"]
    fresh = client.get("/api/reps/requests").json()[0]
    r = client.post(f"/api/reps/requests/{seen['id']}/decide",
                    {"approve": True, "version": fresh["version"]},
                    content_type="application/json")
    assert r.json()["stage"] == "applied"


def test_attendance_only_on_days_the_class_meets(on):
    with pytest.raises(ValidationError, match="doesn't meet"):
        take(on.teacher, on, {on.sana.pk: ("present", "")}, day=on.day - timedelta(days=1))
    with pytest.raises(ValidationError, match="isn't in this subject's term"):
        attendance.save(on.admin, on.s3b, date(2020, 1, 6), None, {})
    # A class moved to another day can be taken on that day.
    change_class(on.teacher, meeting=on.meeting, day=on.day, status="moved",
                 new_date=on.day - timedelta(days=1), notify=False, check=False)
    take(on.teacher, on, {on.sana.pk: ("present", "")}, day=on.day - timedelta(days=1))


def test_reps_dont_see_the_class_report(on, client):
    take(on.teacher, on, {on.sana.pk: ("absent", "medical")})
    client.force_login(on.ayesha)
    assert client.get(f"/api/attendance/sections/{on.s3b.pk}/report").status_code == 403
    client.force_login(on.teacher)
    assert client.get(f"/api/attendance/sections/{on.s3b.pk}/report").status_code == 200


def test_a_rep_cannot_override_the_teachers_class_change(klass, freezer):  # noqa: F811
    freezer.move_to("2026-12-01 09:00")
    change_class(klass.teacher, meeting=klass.meeting, day=klass.day, status="moved",
                 new_date=klass.day + timedelta(days=1), notify=False, check=False)
    with pytest.raises(ValidationError, match="already changed"):
        services.request_change(klass.ayesha, meeting=klass.meeting, day=klass.day,
                                action="cancel")
    assert ScheduleChange.objects.get().status == "moved"


def test_every_running_late_change_is_announced(klass, freezer, monkeypatch):  # noqa: F811
    from datetime import datetime

    from apps.scheduling import services as svc

    from .test_classreps import TZ

    class Frozen(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime(2026, 12, 7, 9, 50, tzinfo=TZ)

    monkeypatch.setattr(svc, "datetime", Frozen)
    freezer.move_to("2026-12-07 09:50")
    for minutes in (10, 0, 10):
        mark_late(klass.teacher, meeting=klass.meeting, day=klass.day, minutes=minutes)
        freezer.move_to(freezer.now + timedelta(seconds=5))
    late = Notification.objects.filter(recipient=klass.ayesha, title__contains="min late")
    assert late.count() == 2


def test_a_teacher_can_let_reps_mark_themselves(on, client):
    client.force_login(on.teacher)
    r = client.put("/api/reps/settings", {"reps_mark_themselves": True},
                   content_type="application/json")
    assert r.json()["reps_mark_themselves"] is True
    assert r.json()["without_approval"] is False  # the other choice is left as it was
    sheet = client.get(f"/api/attendance/sections/{on.s3b.pk}/sheet",
                       {"day": on.day.isoformat(), "meeting_id": on.meeting.pk})
    client.force_login(on.ayesha)
    sheet = client.get(f"/api/attendance/sections/{on.s3b.pk}/sheet",
                       {"day": on.day.isoformat(), "meeting_id": on.meeting.pk}).json()
    assert not any(m["teacher_only"] for m in sheet["marks"])
    session = take(on.ayesha, on, {on.ayesha.pk: ("present", ""), on.sana.pk: ("absent", "")})
    assert set(session.records.values_list("student_id", flat=True)) == {on.ayesha.pk,
                                                                        on.sana.pk}
    # Approval still applies: her own mark counts once the teacher approves.
    session.refresh_from_db()
    assert session.confirmed is False
