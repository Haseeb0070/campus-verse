"""Chat read positions, late joiners' unread counts, and the message-request lock."""

import uuid
from datetime import timedelta

import pytest
from django.core.exceptions import PermissionDenied, ValidationError
from django.test import Client

from apps.chat import services
from apps.chat.models import Conversation, ConversationMember, Message
from apps.enrollment.models import SectionEnrollment


@pytest.fixture(autouse=True)
def quiet(monkeypatch):
    monkeypatch.setattr("apps.core.realtime.publish", lambda *a, **k: None)
    monkeypatch.setattr("apps.core.realtime.broadcast", lambda *a, **k: None)


def send(user, conv, body="hi"):
    return services.send_message(user, conv, body=body, client_id=uuid.uuid4())[0]


def section_chat(campus):
    services.ensure_section_conversations(campus.ayesha)
    return Conversation.objects.get(section=campus.s3b)


def unread(user, conv):
    return next(s.unread for s in services.conversations_for(user) if s.conversation == conv)


# 4. mark_read only takes this conversation's messages -------------------------------------------


def test_mark_read_rejects_other_conversations_messages(campus):
    conv = section_chat(campus)
    mine = send(campus.teacher, conv)
    other = services.start_direct(campus.teacher, campus.admin)
    foreign = send(campus.teacher, other)
    assert foreign.pk > mine.pk
    with pytest.raises(ValidationError):
        services.mark_read(campus.ayesha, conv, foreign.pk)
    with pytest.raises(ValidationError):
        services.mark_read(campus.ayesha, conv, foreign.pk + 10_000)  # past the newest
    assert not ConversationMember.objects.filter(conversation=conv, user=campus.ayesha).exists()
    services.mark_read(campus.ayesha, conv, mine.pk)
    assert ConversationMember.objects.get(
        conversation=conv, user=campus.ayesha).last_read_message_id == mine.pk


def test_mark_read_api_answers_422_for_a_foreign_message(campus):
    conv = section_chat(campus)
    other = services.start_direct(campus.teacher, campus.admin)
    foreign = send(campus.teacher, other)
    client = Client()
    client.force_login(campus.ayesha)
    response = client.post(f"/api/chat/conversations/{conv.pk}/read",
                           {"message_id": foreign.pk}, content_type="application/json")
    assert response.status_code == 422


# 5. A late joiner starts with nothing unread -----------------------------------------------------


def test_late_joiner_starts_with_zero_unread(campus):
    conv = section_chat(campus)
    send(campus.teacher, conv, "before you joined")
    send(campus.teacher, conv, "also before")
    # Hamza joins 3B after those messages (move his join time after them to be certain).
    enrollment = SectionEnrollment.objects.create(
        institution=campus.inst, section=campus.s3b, student=campus.hamza)
    newest = Message.objects.filter(conversation=conv).latest("pk")
    SectionEnrollment.objects.filter(pk=enrollment.pk).update(
        created_at=newest.created_at + timedelta(seconds=1))
    assert unread(campus.hamza, conv) == 0
    later = send(campus.teacher, conv, "welcome")
    Message.objects.filter(pk=later.pk).update(
        created_at=newest.created_at + timedelta(seconds=2))
    assert unread(campus.hamza, conv) == 1
    # Ayesha was there all along and sees all three.
    assert unread(campus.ayesha, conv) == 3


# 6. A message request takes one opener even under parallel sends ----------------------------------


def test_request_check_locks_the_conversation(campus, monkeypatch):
    conv = services.start_direct(campus.ayesha, campus.teacher)
    locked = []
    real = Conversation.objects.select_for_update

    def spy(*a, **k):
        locked.append(True)
        return real(*a, **k)

    monkeypatch.setattr(Conversation.objects, "select_for_update", spy)
    send(campus.ayesha, conv)
    assert locked  # counted under a row lock, inside the send's transaction
    with pytest.raises(PermissionDenied):
        send(campus.ayesha, conv, "again")
    assert Message.objects.filter(conversation=conv).count() == 1
