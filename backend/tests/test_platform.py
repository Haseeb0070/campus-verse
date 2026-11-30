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


def test_email_addresses_never_decide_the_college(client, campus, owner):
    # Even on another college's listed domain, or a personal address, a college can add anyone:
    # they belong to the college that added them.
    other = campus.outsider.institution
    Institution.objects.filter(pk=other.pk).update(email_domains=["other.edu"])
    client.force_login(campus.admin)
    for body in ({"email": "new@other.edu", "first_name": "New"},
                 {"email": "new@gmail.com", "first_name": "New"},
                 {"email": "guest@other.edu", "first_name": "Guest", "kind": "teacher"}):
        assert post(client, "/api/manage/people", body).status_code == 201
    assert User.objects.get(email="new@other.edu").institution_id == campus.inst.pk
    client.force_login(owner)
    r = post(client, f"{URL}/colleges", NEW | {"admin_email": "head@other.edu"})
    assert r.status_code == 201

def test_the_landing_page_lists_active_colleges_only(campus, owner):
    other = campus.outsider.institution
    Institution.objects.filter(pk=other.pk).update(is_active=False)
    names = [c["name"] for c in Client().get(f"{URL}/public").json()["colleges"]]
    assert names == ["Test University"]


def test_a_college_admin_cant_take_over_the_owner_account(client, campus, owner, settings):
    # Another admin at the owner's own college.
    from apps.identity.models import RoleAssignment as RA

    deputy = campus.teacher
    RA.objects.create(institution=campus.inst, user=deputy, role="institution_admin")
    client.force_login(deputy)
    base = f"/api/manage/people/{owner.pk}"
    assert client.post(f"{base}/password-reset").status_code == 403
    assert client.post(f"{base}/reset-two-step").status_code == 403
    r = client.patch(base, json.dumps({"first_name": "X", "email": "x@test.edu",
                                       "kind": "staff"}), content_type="application/json")
    assert r.status_code == 403
    # Nor hand out an owner's address to a new account.
    settings.CAMPUSVERSE_PLATFORM_OWNERS = [owner.email, "boss@test.edu"]
    r = post(client, "/api/manage/people", {"email": "boss@test.edu", "first_name": "B",
                                             "kind": "staff"})
    assert r.status_code == 422
    # Platform endpoints say "forbidden" before saying whether something exists.
    assert post(client, f"{URL}/colleges/999999/pause", {"paused": True}).status_code == 403
    assert post(client, f"{URL}/requests/999999/decline", {}).status_code == 403


def test_usage_counts_people_activity_and_storage(client, campus, owner):
    from django.utils import timezone

    User.objects.filter(pk=campus.ayesha.pk).update(last_login=timezone.now())
    client.force_login(campus.teacher)
    assert client.get(f"{URL}/colleges/{campus.inst.pk}/usage").status_code == 403
    client.force_login(owner)
    u = client.get(f"{URL}/colleges/{campus.inst.pk}/usage").json()
    assert u["students"] == User.objects.filter(institution=campus.inst, kind="student").count()
    assert u["signed_in_7_days"] >= 1 and u["storage_bytes"] == 0 and u["student_limit"] is None


def test_a_student_limit_stops_new_students_only(client, campus, owner):
    students = User.objects.filter(institution=campus.inst, kind="student", is_active=True).count()
    client.force_login(owner)
    r = post(client, f"{URL}/colleges/{campus.inst.pk}/limit", {"student_limit": students})
    assert r.status_code == 200 and r.json()["student_limit"] == students

    client.force_login(campus.admin)
    full = post(client, "/api/manage/people", {"email": "one@more.edu", "first_name": "One"})
    assert full.status_code == 422 and f"allows {students} students" in full.json()["detail"]
    # Teachers aren't counted.
    assert post(client, "/api/manage/people", {"email": "t@more.edu", "first_name": "T",
                                               "kind": "teacher"}).status_code == 201
    # Nor can a teacher be turned into a student past the limit.
    t = User.objects.get(email="t@more.edu")
    r = client.patch(f"/api/manage/people/{t.pk}", json.dumps(
        {"first_name": "T", "email": "t@more.edu", "kind": "student"}),
        content_type="application/json")
    assert r.status_code == 422
    # Clearing the limit lets them in again.
    client.force_login(owner)
    post(client, f"{URL}/colleges/{campus.inst.pk}/limit", {"student_limit": None})
    client.force_login(campus.admin)
    assert post(client, "/api/manage/people",
                {"email": "one@more.edu", "first_name": "One"}).status_code == 201
