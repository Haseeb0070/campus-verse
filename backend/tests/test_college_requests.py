"""Colleges ask to use CampusVerse from a public form; the platform owner approves or declines."""

import json

import pytest
from django.core import mail
from django.test import Client

from apps.administration.models import CollegeRequest
from apps.identity.models import User

URL = "/api/platform/requests"
ASK = {"college_name": "Punjab Science College", "city": "Faisalabad",
       "email_domain": "psc.edu.pk", "students": 900, "contact_name": "Sana Malik",
       "contact_email": "Sana@PSC.edu.pk", "contact_role": "Principal",
       "message": "We'd like to try it next term."}


@pytest.fixture
def owner(campus, settings):
    settings.CAMPUSVERSE_PLATFORM_OWNERS = [campus.admin.email]
    return campus.admin


@pytest.fixture(autouse=True)
def fresh_limits():
    from django.core.cache import cache

    cache.clear()


def post(client, url, body):
    return client.post(url, json.dumps(body), content_type="application/json")


def test_anyone_can_ask_and_the_owner_is_told(owner, django_capture_on_commit_callbacks):
    with django_capture_on_commit_callbacks(execute=True):
        r = post(Client(), URL, ASK)
    assert r.status_code == 201
    req = CollegeRequest.objects.get()
    assert (req.contact_email, req.status) == ("sana@psc.edu.pk", "waiting")
    subjects = sorted(m.subject for m in mail.outbox)
    assert subjects == ["New college request: Punjab Science College",
                        "We got your request for CampusVerse"]
    assert [owner.email] == next(m.to for m in mail.outbox if m.subject.startswith("New"))
    # The same person again, while waiting: told it's already in.
    again = post(Client(), URL, ASK)
    assert again.status_code == 422 and "already have a request" in again.json()["detail"]


def test_the_form_checks_input_bots_and_floods(owner):
    bad = post(Client(), URL, ASK | {"contact_email": "nope"})
    assert bad.status_code == 422
    bot = post(Client(), URL, ASK | {"website": "http://spam"})
    assert bot.status_code == 201 and not CollegeRequest.objects.exists()
    codes = [post(Client(), URL, ASK | {"contact_email": f"p{i}@x.edu"}).status_code
             for i in range(7)]
    # Five tries an hour from one address, the invalid one above included.
    assert codes[:4] == [201] * 4 and codes[4:] == [429] * 3


def test_only_the_owner_sees_and_answers_requests(client, campus, owner):
    post(Client(), URL, ASK)
    req = CollegeRequest.objects.get()
    client.force_login(campus.teacher)
    assert client.get(URL).status_code == 403
    assert post(client, f"{URL}/{req.pk}/decline", {}).status_code == 403
    client.force_login(owner)
    assert [r["college_name"] for r in client.get(URL).json()] == ["Punjab Science College"]


def test_approving_creates_the_college_and_invites_the_contact(
    client, owner, django_capture_on_commit_callbacks
):
    post(Client(), URL, ASK)
    req = CollegeRequest.objects.get()
    client.force_login(owner)
    with django_capture_on_commit_callbacks(execute=True):
        r = post(client, f"{URL}/{req.pk}/approve", {
            "name": "Punjab Science College", "short_name": "PSC", "timezone": "Asia/Karachi",
            "email_domains": ["psc.edu.pk"], "admin_email": "sana@psc.edu.pk",
            "admin_first_name": "Sana", "admin_last_name": "Malik"})
    assert r.status_code == 200, r.json()
    assert r.json()["status"] == "approved" and r.json()["college_id"]
    sana = User.objects.get(email="sana@psc.edu.pk")
    assert sana.institution_id == r.json()["college_id"]
    assert any("You're invited to CampusVerse at Punjab Science College" == m.subject
               for m in mail.outbox)
    again = post(client, f"{URL}/{req.pk}/decline", {})
    assert again.status_code == 422 and "already answered" in again.json()["detail"]


def test_declining_emails_the_reason(client, owner, django_capture_on_commit_callbacks):
    post(Client(), URL, ASK)
    req = CollegeRequest.objects.get()
    client.force_login(owner)
    mail.outbox.clear()
    with django_capture_on_commit_callbacks(execute=True):
        r = post(client, f"{URL}/{req.pk}/decline", {"reason": "We're full this term."})
    assert r.json()["status"] == "declined"
    assert mail.outbox[0].to == ["sana@psc.edu.pk"]
    assert "We're full this term." in mail.outbox[0].body
