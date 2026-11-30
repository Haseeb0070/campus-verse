"""The platform console: the CampusVerse owner adds colleges, keeps them, and can pause one."""

import json

import pytest
from allauth.account.models import EmailAddress
from django.core import mail
from django.test import Client

from apps.academic.models import Institution
from apps.governance.models import AuditLog
from apps.identity.models import RoleAssignment, User

URL = "/api/platform"
APP = "/_allauth/app/v1"


@pytest.fixture
def owner(campus, settings):
    settings.CAMPUSVERSE_PLATFORM_OWNERS = [campus.admin.email.upper()]
    return campus.admin


def post(client, url, body):
    return client.post(url, json.dumps(body), content_type="application/json")


NEW = {"name": "Punjab Science College", "short_name": "PSC", "timezone": "Asia/Karachi",
       "email_domains": ["@PSC.edu.pk "], "admin_email": "head@psc.edu.pk",
       "admin_first_name": "Sana", "admin_last_name": "Malik"}


def test_only_the_platform_owner_sees_the_console(client, campus, owner):
    client.force_login(campus.teacher)
    assert client.get(URL).status_code == 403
    assert client.get("/api/me").json()["platform_owner"] is False
    # A college's own admin isn't the platform owner unless named.
    client.force_login(campus.hamza)
    assert client.get(URL).status_code == 403
    client.force_login(owner)
    assert client.get("/api/me").json()["platform_owner"] is True
    names = [c["name"] for c in client.get(URL).json()["colleges"]]
    assert names == ["Other University", "Test University"]


def test_adding_a_college_invites_its_first_admin(
    client, campus, owner, django_capture_on_commit_callbacks
):
    client.force_login(owner)
    with django_capture_on_commit_callbacks(execute=True):
        r = post(client, f"{URL}/colleges", NEW)
    assert r.status_code == 201, r.json()
    college = r.json()
    assert (college["slug"], college["email_domains"]) == ("psc", ["psc.edu.pk"])
    assert [a["email"] for a in college["admins"]] == ["head@psc.edu.pk"]
    assert college["admins"][0]["invited"] is True
    head = User.objects.get(email="head@psc.edu.pk")
    assert head.institution.name == "Punjab Science College"
    assert RoleAssignment.objects.filter(user=head, role="institution_admin",
                                         institution=head.institution).exists()
    assert "Punjab Science College" in mail.outbox[-1].subject
    log = AuditLog.objects.get(action="platform.college_added")
    assert log.institution_id == head.institution_id  # in the new college's own log

    # The new admin runs their own college only.
    client.force_login(head)
    people = client.get("/api/manage/people").json()
    assert [p["email"] for p in people] == ["head@psc.edu.pk"]


def test_details_are_checked(client, campus, owner):
    client.force_login(owner)
    Institution.objects.filter(pk=campus.inst.pk).update(email_domains=["test.edu"])
    taken = post(client, f"{URL}/colleges", NEW | {"email_domains": ["test.edu"]})
    assert taken.status_code == 422 and "Test University" in taken.json()["detail"]
    gmail = post(client, f"{URL}/colleges", NEW | {"email_domains": ["gmail.com"]})
    assert gmail.status_code == 422 and "public mail" in gmail.json()["detail"]
    existing = post(client, f"{URL}/colleges", NEW | {"admin_email": campus.ayesha.email})
    assert existing.status_code == 422 and "one college per account" in existing.json()["detail"]
    zone = post(client, f"{URL}/colleges", NEW | {"timezone": "Mars/Base"})
    assert zone.status_code == 422
    assert not Institution.objects.filter(name="Punjab Science College").exists()

    other = campus.outsider.institution
    r = client.put(f"{URL}/colleges/{other.pk}", json.dumps(
        {"name": "Other Uni", "short_name": "OU", "timezone": "Asia/Karachi",
         "email_domains": ["other.edu"]}), content_type="application/json")
    assert r.status_code == 200 and r.json()["short_name"] == "OU"
    r = post(client, f"{URL}/colleges/{other.pk}/admins",
             {"email": "office@other.edu", "first_name": "Office"})
    assert [a["email"] for a in r.json()["admins"]] == ["office@other.edu"]


def test_pausing_signs_people_out_and_keeps_them_out(campus, owner):
    other = campus.outsider.institution
    EmailAddress.objects.create(user=campus.outsider, email=campus.outsider.email,
                                primary=True, verified=True)
    web = Client()
    web.force_login(campus.outsider)
    app = Client()
    token = app.post(f"{APP}/auth/login", json.dumps(
        {"email": campus.outsider.email, "password": "test-pass-123"}),
        content_type="application/json").json()["meta"]["session_token"]
    assert web.get("/api/me").status_code == 200

    console = Client()
    console.force_login(owner)
    r = post(console, f"{URL}/colleges/{other.pk}/pause", {"paused": True, "reason": "Term break"})
    assert r.status_code == 200 and r.json()["active"] is False

    assert web.get("/api/me").status_code == 401  # signed out
    assert app.get("/api/me", HTTP_X_SESSION_TOKEN=token).status_code == 401
    again = Client().post(f"{APP}/auth/login", json.dumps(
        {"email": campus.outsider.email, "password": "test-pass-123"}),
        content_type="application/json")
    assert again.status_code == 400
    assert again.json()["errors"][0]["code"] == "institution_paused"
    # Nothing was deleted, and resuming lets them back in.
    assert User.objects.filter(pk=campus.outsider.pk, is_active=True).exists()
    post(console, f"{URL}/colleges/{other.pk}/pause", {"paused": False})
    back = Client().post(f"{APP}/auth/login", json.dumps(
        {"email": campus.outsider.email, "password": "test-pass-123"}),
        content_type="application/json")
    assert back.status_code == 200


def test_the_owner_cant_pause_their_own_college(client, campus, owner):
    client.force_login(owner)
    r = post(client, f"{URL}/colleges/{campus.inst.pk}/pause", {"paused": True})
    assert r.status_code == 422
    assert Institution.objects.get(pk=campus.inst.pk).is_active
