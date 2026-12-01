import uuid

import pytest
from django.core.exceptions import PermissionDenied

from apps.academic.models import Department
from apps.chat import services
from apps.chat.models import Conversation
from apps.enrollment.models import TeacherAssignment
from apps.identity.models import RoleAssignment, User


@pytest.fixture(autouse=True)
def quiet(monkeypatch):
    monkeypatch.setattr("apps.core.realtime.publish", lambda channel, data: None)
    monkeypatch.setattr("apps.core.realtime.broadcast", lambda channels, data: None)
    monkeypatch.setattr("apps.core.realtime.unsubscribe", lambda users, channel: None)


def send(user, conv, body="hi"):
    return services.send_message(user, conv, body=body, client_id=uuid.uuid4())[0]


def open_chat(campus):
    conv = services.start_direct(campus.ayesha, campus.teacher)
    send(campus.ayesha, conv, "Hello sir")
    services.answer_request(campus.teacher, conv, accept=True)
    return conv


def listed(user):
    return [s.conversation.pk for s in services.conversations_for(user)]


def person(campus, email, kind):
    return User.objects.create_user(email=email, password="x-pass-123", kind=kind,
                                    institution=campus.inst)


# Who shows in the new-message list -------------------------------------------------------------


def test_people_picker_is_sections_department_staff_and_admins(campus):
    other_dept = Department.objects.create(institution=campus.inst, name="Physics", code="PH")
    cs_coord = person(campus, "cs.office@test.edu", User.Kind.STAFF)
    ph_coord = person(campus, "ph.office@test.edu", User.Kind.STAFF)
    plain_staff = person(campus, "canteen@test.edu", User.Kind.STAFF)
    teacher_3c = person(campus, "sana@test.edu", User.Kind.TEACHER)
    TeacherAssignment.objects.create(institution=campus.inst, section=campus.s3c,
                                     teacher=teacher_3c)
    Role = RoleAssignment.Role
    RoleAssignment.objects.create(institution=campus.inst, user=cs_coord,
                                  role=Role.DEPARTMENT_COORDINATOR, department=campus.cs)
    RoleAssignment.objects.create(institution=campus.inst, user=ph_coord,
                                  role=Role.DEPARTMENT_COORDINATOR, department=other_dept)

    offered = {u.email for u in services.contacts(campus.ayesha)}
    # Her section's teacher, her department's staff, the admin. Not 3C's people, other
    # departments' staff, or staff with no department.
    assert offered == {"imran@test.edu", "cs.office@test.edu", "nadia@test.edu"}

    # The server refuses the rest too, not just the list.
    for nope in (teacher_3c, campus.hamza, ph_coord, plain_staff):
        assert not services.can_message(campus.ayesha, nope)
        with pytest.raises(PermissionDenied):
            services.start_direct(campus.ayesha, nope)

    # Department staff reach their department's students and teachers; admins reach anyone.
    assert {campus.ayesha.pk, campus.hamza.pk, teacher_3c.pk} <= {
        u.pk for u in services.contacts(cs_coord)}
    assert not services.can_message(ph_coord, campus.ayesha)
    assert services.can_message(campus.admin, plain_staff)
    assert services.can_message(plain_staff, campus.admin)
    assert not services.can_message(plain_staff, campus.ayesha)


# Blocking --------------------------------------------------------------------------------------


def test_blocking_after_accepting_stops_messages_and_new_chats(campus):
    conv = open_chat(campus)
    services.set_blocked(campus.teacher, conv, True)
    assert services.is_blocked_by(campus.teacher, campus.ayesha)

    with pytest.raises(PermissionDenied, match="can't message"):
        send(campus.ayesha, conv, "Sir?")
    with pytest.raises(PermissionDenied, match="can't message"):
        services.start_direct(campus.ayesha, campus.teacher)
    message = conv.messages.first()
    with pytest.raises(PermissionDenied):
        services.react(campus.ayesha, message, "👍")
    # The person blocking can't write either until they unblock.
    with pytest.raises(PermissionDenied, match="Unblock"):
        send(campus.teacher, conv, "ok")
    # And they no longer show in the blocked person's new-message list.
    assert campus.teacher not in services.contacts(campus.ayesha)

    services.set_blocked(campus.teacher, conv, False)
    send(campus.ayesha, conv, "Sorry, sir")
    assert campus.teacher in services.contacts(campus.ayesha)


def test_blocking_an_unanswered_request_declines_it(campus):
    conv = services.start_direct(campus.ayesha, campus.teacher)
    send(campus.ayesha, conv)
    services.set_blocked(campus.teacher, conv, True)
    conv.refresh_from_db()
    assert conv.request_status == Conversation.Request.DECLINED


def test_only_one_to_one_chats_can_block_or_be_deleted(campus):
    services.ensure_section_conversations(campus.ayesha)
    section_chat = Conversation.objects.get(section=campus.s3b)
    with pytest.raises(PermissionDenied):
        services.set_blocked(campus.ayesha, section_chat, True)
    with pytest.raises(PermissionDenied):
        services.delete_for_me(campus.ayesha, section_chat)


def test_block_and_delete_over_the_api(campus, client):
    conv = open_chat(campus)
    client.force_login(campus.teacher)
    res = client.post(f"/api/chat/conversations/{conv.pk}/block", {"blocked": True},
                      content_type="application/json")
    assert res.status_code == 200 and res.json()["blocked_by_me"] is True
    res = client.delete(f"/api/chat/conversations/{conv.pk}")
    assert res.status_code == 204
    assert conv.pk not in [c["id"] for c in client.get("/api/chat/conversations").json()]


# Deleting a chat for yourself ------------------------------------------------------------------


def test_deleting_a_chat_hides_it_and_its_history_only_for_you(campus):
    conv = open_chat(campus)
    send(campus.teacher, conv, "See me after class")
    services.delete_for_me(campus.ayesha, conv)

    assert conv.pk not in listed(campus.ayesha)
    assert conv.pk in listed(campus.teacher)  # theirs is untouched
    messages, _ = services.list_messages(conv, after_id=services.cleared_up_to(campus.ayesha, conv))
    assert messages == []
    assert len(services.list_messages(conv)[0]) == 2

    # A new message brings it back, holding only what's new, and counted as unread.
    send(campus.teacher, conv, "Reminder: quiz tomorrow")
    summary = next(s for s in services.conversations_for(campus.ayesha) if s.conversation == conv)
    assert summary.unread == 1 and summary.last_message.body == "Reminder: quiz tomorrow"
    messages, _ = services.list_messages(conv, after_id=services.cleared_up_to(campus.ayesha, conv))
    assert [m.body for m in messages] == ["Reminder: quiz tomorrow"]


def test_starting_a_deleted_chat_again_reopens_it(campus):
    conv = open_chat(campus)
    services.delete_for_me(campus.ayesha, conv)
    assert services.start_direct(campus.ayesha, campus.teacher) == conv
    assert conv.pk in listed(campus.ayesha)


# Replies -----------------------------------------------------------------------------------------


def test_a_reply_quotes_the_message_it_answers(campus, client):
    from django.core.exceptions import ValidationError

    from apps.chat.serializers import message_payload

    conv = open_chat(campus)
    question = conv.messages.get()
    reply = services.send_message(campus.teacher, conv, body="Yes, by Friday",
                                  client_id=uuid.uuid4(), reply_to_id=question.pk)[0]
    quoted = message_payload(reply, set())["reply_to"]
    assert quoted["id"] == question.pk and quoted["body"] == "Hello sir"
    assert quoted["sender_id"] == campus.ayesha.pk

    # Only a message in the same chat can be answered.
    services.ensure_section_conversations(campus.ayesha)
    other = Conversation.objects.get(section=campus.s3b)
    elsewhere = send(campus.ayesha, other, "in the class chat")
    with pytest.raises(ValidationError):
        services.send_message(campus.teacher, conv, body="?", client_id=uuid.uuid4(),
                              reply_to_id=elsewhere.pk)

    # Over the API, and the quote empties once the original is deleted.
    client.force_login(campus.ayesha)
    res = client.post(f"/api/chat/conversations/{conv.pk}/messages",
                      {"body": "Thank you", "client_id": str(uuid.uuid4()), "reply_to": reply.pk},
                      content_type="application/json")
    assert res.status_code == 201 and res.json()["reply_to"]["body"] == "Yes, by Friday"
    services.delete_message(campus.ayesha, question)
    reply.refresh_from_db()
    assert message_payload(reply, set())["reply_to"]["deleted"] is True
