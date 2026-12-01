"""Deactivated people and people who lose a class stop receiving things: no pushes or
notifications, live access cut off, and access caches refreshed after a semester rollover."""

import uuid
from datetime import date
from unittest import mock

import pytest
from django.core.exceptions import ValidationError

from apps.academic.models import Section
from apps.administration.rollover import start_semester
from apps.chat import services as chat
from apps.chat.models import Conversation
from apps.core import realtime
from apps.core.audience import audience_user_ids, context_keys
from apps.enrollment.models import SectionEnrollment
from apps.notifications import push
from apps.notifications.models import Notification, PushDevice
from apps.notifications.services import _students, notify

TOKEN = "ExponentPushToken[abcdefghij0123456789]"


@pytest.fixture(autouse=True)
def quiet(monkeypatch):
    monkeypatch.setattr("apps.core.realtime.publish", lambda *a, **k: None)
    monkeypatch.setattr("apps.core.realtime.broadcast", lambda *a, **k: None)


@pytest.fixture
def server_calls(monkeypatch):
    calls = []
    monkeypatch.setattr(realtime, "_server_call", lambda method, payload: calls.append(
        (method, payload)))
    return calls


def deactivate(user):
    user.is_active = False
    user.save()


# 1. Deactivated people -------------------------------------------------------------------------


def test_push_skips_deactivated_people(campus):
    PushDevice.objects.create(user=campus.ayesha, token=TOKEN)
    type(campus.ayesha).objects.filter(pk=campus.ayesha.pk).update(is_active=False)
    with mock.patch("apps.notifications.push._post") as post:
        assert push.send([campus.ayesha.pk], title="t", body="b", link="/", kind="x") == 0
    post.assert_not_called()


def test_deactivating_forgets_phones_and_disconnects(campus, server_calls,
                                                     django_capture_on_commit_callbacks):
    PushDevice.objects.create(user=campus.ayesha, token=TOKEN)
    with django_capture_on_commit_callbacks(execute=True):
        deactivate(campus.ayesha)
    assert not PushDevice.objects.exists()
    assert ("disconnect", {"user": str(campus.ayesha.pk)}) in server_calls


def test_audiences_and_notifications_leave_out_deactivated_people(campus):
    deactivate(campus.ayesha)
    deactivate(campus.teacher)
    assert audience_user_ids([("section", campus.s3b.pk)], campus.inst.pk) == set()
    assert _students(campus.s3b.pk) == set()
    sent = notify([campus.ayesha.pk, campus.hamza.pk], kind=Notification.Kind.NOTICE,
                  institution_id=campus.inst.pk, title="Hi", dedupe_key="fix-1")
    assert sent == 1
    assert not Notification.objects.filter(recipient=campus.ayesha).exists()


def test_no_direct_message_notification_for_a_deactivated_person(campus):
    conv = chat.start_direct(campus.teacher, campus.ayesha)
    deactivate(campus.ayesha)
    # Refused with a reason, rather than kept where nobody will read it.
    with pytest.raises(ValidationError, match="no longer active"):
        chat.send_message(campus.teacher, conv, body="hello", client_id=uuid.uuid4())
    assert not Notification.objects.filter(recipient=campus.ayesha).exists()


# 2. Live access ends when someone leaves a class -------------------------------------------------


def test_dropping_a_class_unsubscribes_from_its_chat(campus, server_calls,
                                                     django_capture_on_commit_callbacks):
    chat.ensure_section_conversations(campus.ayesha)
    conv = Conversation.objects.get(section=campus.s3b)
    enrollment = SectionEnrollment.objects.get(section=campus.s3b, student=campus.ayesha)
    with django_capture_on_commit_callbacks(execute=True):
        enrollment.status = SectionEnrollment.Status.DROPPED
        enrollment.save()
    assert ("unsubscribe", {"user": str(campus.ayesha.pk), "channel": conv.channel}) \
        in server_calls


def test_staying_in_a_class_does_not_unsubscribe(campus, server_calls,
                                                 django_capture_on_commit_callbacks):
    chat.ensure_section_conversations(campus.ayesha)
    enrollment = SectionEnrollment.objects.get(section=campus.s3b, student=campus.ayesha)
    with django_capture_on_commit_callbacks(execute=True):
        enrollment.save()
    assert server_calls == []


def test_realtime_server_calls_fail_safely(settings):
    settings.CENTRIFUGO_API_URL = "http://127.0.0.1:9/api"
    with mock.patch("apps.core.realtime.httpx.post", side_effect=OSError("down")):
        realtime._server_call("disconnect", {"user": "1"})  # logged, not raised


def test_subscription_tokens_are_short_lived():
    assert realtime.SUBSCRIPTION_TOKEN_TTL <= 5 * 60


# 8. Rollover refreshes access ------------------------------------------------------------------


def test_rollover_refreshes_cached_access(campus, server_calls,
                                          django_capture_on_commit_callbacks):
    chat.ensure_section_conversations(campus.ayesha)
    # Cache everyone's current access first.
    assert ("section", campus.s3b.pk) in context_keys(campus.ayesha)
    assert ("section", campus.s3b.pk) in context_keys(campus.teacher)
    with django_capture_on_commit_callbacks(execute=True):
        result = start_semester(
            campus.admin, campus.term, name="Spring 2027", code="S27",
            starts_on=date(2027, 2, 1), ends_on=date(2027, 6, 30),
            copy_sections=True, copy_teachers=True,
        )
    new_3b = Section.objects.get(offering__term=result.term, code="3B")
    ayesha_keys = context_keys(campus.ayesha)
    assert ("section", campus.s3b.pk) not in ayesha_keys
    assert ("section", new_3b.pk) in ayesha_keys
    assert ("section", campus.s3b.pk) not in context_keys(campus.teacher)
    # No per-person calls to the realtime server for a whole term (that would be thousands of
    # requests): the cleared access stops new tokens, and old ones expire within minutes.
    assert not [c for c in server_calls if c[0] == "unsubscribe"]
