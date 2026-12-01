import uuid

import pytest
from django.core.exceptions import PermissionDenied, ValidationError

from apps.chat import services
from apps.chat.models import Conversation, MessageReaction


@pytest.fixture(autouse=True)
def published(monkeypatch):
    """Capture realtime publishes instead of calling Centrifugo."""
    calls = []
    monkeypatch.setattr(
        "apps.core.realtime.publish", lambda channel, data: calls.append((channel, data))
    )
    return calls


def section_chat(user, section):
    services.ensure_section_conversations(user)
    return Conversation.objects.get(section=section)


def send(user, conv, body="Hello"):
    message, _ = services.send_message(user, conv, body=body, client_id=uuid.uuid4())
    return message


def test_one_reaction_per_person_swaps_and_clears(campus):
    conv = section_chat(campus.ayesha, campus.s3b)
    message = send(campus.ayesha, conv)

    [thumbs] = services.react(campus.teacher, message, "👍")
    assert (thumbs["emoji"], thumbs["count"], thumbs["user_ids"]) == ("👍", 1, [campus.teacher.pk])
    assert len(thumbs["names"]) == 1
    services.react(campus.ayesha, message, "👍")
    # Picking another swaps yours; it doesn't add a second.
    reactions = services.react(campus.ayesha, message, "❤️")
    assert [(r["emoji"], r["count"]) for r in reactions] == [("👍", 1), ("❤️", 1)]
    assert MessageReaction.objects.filter(message=message, user=campus.ayesha).count() == 1

    [left] = services.react(campus.ayesha, message, None)
    assert (left["emoji"], left["user_ids"]) == ("👍", [campus.teacher.pk])


def test_reactions_are_published_after_commit(
    campus, published, django_capture_on_commit_callbacks
):
    conv = section_chat(campus.ayesha, campus.s3b)
    message = send(campus.ayesha, conv)
    published.clear()
    with django_capture_on_commit_callbacks(execute=True):
        services.react(campus.teacher, message, "😂")
    [(channel, data)] = published
    assert channel == conv.channel
    assert data["type"] == "message.reactions"
    assert data["id"] == message.pk
    assert data["reactions"][0]["emoji"] == "😂"


def test_only_offered_reactions_on_live_messages_by_members(campus):
    conv = section_chat(campus.ayesha, campus.s3b)
    message = send(campus.ayesha, conv)
    with pytest.raises(ValidationError):
        services.react(campus.ayesha, message, "🍕")
    with pytest.raises(PermissionDenied):
        services.react(campus.hamza, message, "👍")  # not in 3B
    services.delete_message(campus.ayesha, message)
    message.refresh_from_db()
    with pytest.raises(ValidationError):
        services.react(campus.ayesha, message, "👍")


def test_a_message_request_has_no_reactions_until_accepted(campus):
    conv = services.start_direct(campus.ayesha, campus.teacher)
    message = send(campus.ayesha, conv, "Hello sir")
    with pytest.raises(PermissionDenied):
        services.react(campus.teacher, message, "👍")
    services.answer_request(campus.teacher, conv, accept=True)
    conv.refresh_from_db()
    message.refresh_from_db()
    assert services.react(campus.teacher, message, "👍")[0]["count"] == 1


def test_reactions_come_with_messages_and_through_the_api(client, campus):
    conv = section_chat(campus.ayesha, campus.s3b)
    message = send(campus.ayesha, conv)
    client.force_login(campus.teacher)
    url = f"/api/chat/messages/{message.pk}/reaction"

    res = client.post(url, {"emoji": "🙏"}, content_type="application/json")
    assert res.status_code == 200
    assert res.json()["reactions"][0]["emoji"] == "🙏"
    assert client.post(url, {"emoji": "🍕"}, content_type="application/json").status_code == 422

    page = client.get(f"/api/chat/conversations/{conv.pk}/messages").json()
    assert page["messages"][-1]["reactions"][0]["user_ids"] == [campus.teacher.pk]
    # The conversation list's preview doesn't carry them.
    [summary] = [c for c in client.get("/api/chat/conversations").json() if c["id"] == conv.pk]
    assert summary["last_message"]["reactions"] == []

    assert client.post(url, {"emoji": None}, content_type="application/json").json() == {
        "reactions": []
    }
    client.force_login(campus.hamza)
    assert client.post(url, {"emoji": "👍"}, content_type="application/json").status_code == 404
