"""The public college-request form can't be used to send our email to strangers, and the
platform owner's answers are in the audit log."""

import json

import pytest
from django.core import mail
from django.test import Client

from apps.administration.models import CollegeRequest
from apps.governance.models import AuditLog

URL = "/api/platform/requests"
ASK = {"college_name": "Click here: http://phish.example", "contact_name": "You won a prize",
       "contact_email": "victim@example.com", "message": "free money"}


@pytest.fixture
def owner(campus, settings):
    settings.CAMPUSVERSE_PLATFORM_OWNERS = [campus.admin.email]
    settings.PROXY_SHARED_SECRET = ""
    return campus.admin


def post(body, ip="203.0.113.1", client=None):
    return (client or Client()).post(URL, json.dumps(body), content_type="application/json",
                                     REMOTE_ADDR="10.0.0.1", HTTP_X_FORWARDED_FOR=ip)


def test_the_acknowledgement_has_nothing_the_visitor_typed(
    owner, django_capture_on_commit_callbacks
):
    with django_capture_on_commit_callbacks(execute=True):
        assert post(ASK).status_code == 201
    ack = next(m for m in mail.outbox if m.to == ["victim@example.com"])
    for typed in ("phish", "prize", "free money", "Click here"):
        assert typed not in ack.subject and typed not in ack.body
    assert ack.body.startswith("Hello,")


def test_requests_are_capped_overall_across_addresses(owner, settings):
    from apps.administration import platform

    settings.PROXY_SHARED_SECRET = "a-long-shared-secret"
    cap = platform.REQUESTS_PER_HOUR
    codes = [post(ASK | {"contact_email": f"p{i}@example.com"},
                  ip=f"198.51.{i // 250}.{i % 250}").status_code for i in range(cap + 2)]
    assert codes[:cap] == [201] * cap and codes[cap:] == [429, 429]
    assert CollegeRequest.objects.count() == cap


def test_acknowledgements_stop_before_requests_do(owner, django_capture_on_commit_callbacks):
    from apps.administration import platform

    with django_capture_on_commit_callbacks(execute=True):
        for i in range(platform.ACKS_PER_HOUR + 3):
            assert post(ASK | {"contact_email": f"a{i}@example.com"},
                        ip=f"203.0.113.{i}").status_code == 201
    acks = [m for m in mail.outbox if m.subject == "We got your request for CampusVerse"]
    assert len(acks) == platform.ACKS_PER_HOUR  # the rest are saved, just not acknowledged
    assert CollegeRequest.objects.count() == platform.ACKS_PER_HOUR + 3


def test_a_faked_forwarded_address_does_not_dodge_the_per_address_limit(owner, settings):
    settings.PROXY_SHARED_SECRET = "a-long-shared-secret"
    codes = [post(ASK | {"contact_email": f"q{i}@example.com"},
                  ip=f"192.0.2.{i}, 203.0.113.9").status_code for i in range(7)]
    assert codes[:5] == [201] * 5 and codes[5:] == [429, 429]


def test_approving_and_declining_are_audited(client, owner):
    post(ASK)
    post(ASK | {"contact_email": "second@example.com"}, ip="203.0.113.2")
    first, second = CollegeRequest.objects.order_by("pk")
    client.force_login(owner)
    approved = client.post(f"{URL}/{first.pk}/approve", json.dumps({
        "name": "Punjab Science College", "short_name": "PSC", "timezone": "Asia/Karachi",
        "email_domains": [], "admin_email": "head@psc.edu.pk", "admin_first_name": "Sana"}),
        content_type="application/json")
    assert approved.status_code == 200, approved.json()
    declined = client.post(f"{URL}/{second.pk}/decline", json.dumps({"reason": "Not yet."}),
                           content_type="application/json")
    assert declined.status_code == 200
    a = AuditLog.objects.get(action="platform.request_approved")
    assert (a.actor, a.target_id, a.institution_id) == (owner, str(first.pk),
                                                        approved.json()["college_id"])
    d = AuditLog.objects.get(action="platform.request_declined")
    assert (d.actor, d.target_id, d.changes["reason"]) == (owner, str(second.pk), "Not yet.")
