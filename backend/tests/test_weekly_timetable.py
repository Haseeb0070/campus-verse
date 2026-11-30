"""Manage → Timetable: adding, changing and removing weekly classes by hand."""

from datetime import time

from apps.enrollment.models import TeacherAssignment
from apps.governance.models import AuditLog
from apps.scheduling.models import ClassMeeting, Room

URL = "/api/manage/timetable"


def body(section, **kw):
    return {"section_id": section.pk, "weekday": 0, "starts_at": "09:00", "ends_at": "10:00",
            "room": "B-204", "kind": "lecture", "mode": "in_person"} | kw


def test_admins_add_change_and_remove_weekly_classes(client, campus):
    client.force_login(campus.teacher)
    assert client.get(URL).status_code == 403
    client.force_login(campus.admin)

    r = client.post(URL, body(campus.s3b), content_type="application/json")
    assert r.status_code == 201
    made = r.json()
    assert (made["course_code"], made["room"], made["weekday"]) == ("CS-301", "B-204", 0)
    assert Room.objects.filter(code="B-204").exists()  # a new room is added

    r = client.put(f"{URL}/{made['id']}", body(campus.s3b, weekday=1, starts_at="11:00",
                                               ends_at="12:00", room="B-210"),
                   content_type="application/json")
    assert r.status_code == 200
    m = ClassMeeting.objects.get(pk=made["id"])
    assert (m.weekday, m.starts_at, m.room.code) == (1, time(11, 0), "B-210")

    week = client.get(URL).json()
    assert [c["id"] for c in week["classes"]] == [made["id"]]
    assert week["rooms"] == ["B-204", "B-210"]

    assert client.delete(f"{URL}/{made['id']}").status_code == 204
    assert not ClassMeeting.objects.exists()
    assert {"timetable.class_added", "timetable.class_changed", "timetable.class_removed"} <= set(
        AuditLog.objects.values_list("action", flat=True))


def test_clashes_are_shown_and_can_be_overridden(client, campus):
    client.force_login(campus.admin)
    first = client.post(URL, body(campus.s3b), content_type="application/json").json()
    clash = client.post(URL, body(campus.s3c, starts_at="09:30", ends_at="10:30"),
                        content_type="application/json")
    assert clash.status_code == 409
    assert clash.json()["conflicts"] == ["B-204 is already booked on Mon for CS-301 · 3B "
                                         "(09:00–10:00)."]
    assert ClassMeeting.objects.count() == 1
    # Another room is fine, unless the same teacher teaches both.
    TeacherAssignment.objects.create(institution=campus.inst, section=campus.s3c,
                                     teacher=campus.teacher)
    teacher = client.post(URL, body(campus.s3c, room="B-301"), content_type="application/json")
    assert teacher.status_code == 409
    assert "teacher already teaches" in teacher.json()["conflicts"][0]
    forced = client.post(URL, body(campus.s3c, room="B-301", force=True),
                         content_type="application/json")
    assert forced.status_code == 201
    # A class never clashes with itself when it's edited.
    r = client.put(f"{URL}/{first['id']}", body(campus.s3b, ends_at="09:50"),
                   content_type="application/json")
    assert r.status_code == 409  # still the 3C class with the same teacher at 09:00
    assert "teacher" in r.json()["conflicts"][0]


def test_bad_input(client, campus):
    client.force_login(campus.admin)
    late = client.post(URL, body(campus.s3b, ends_at="08:00"), content_type="application/json")
    assert late.status_code == 422 and "end after" in late.json()["detail"]
    no_room = client.post(URL, body(campus.s3b, room=""), content_type="application/json")
    assert no_room.status_code == 422
    online = client.post(URL, body(campus.s3b, room="", mode="online"),
                         content_type="application/json")
    assert online.status_code == 201 and online.json()["room"] is None
