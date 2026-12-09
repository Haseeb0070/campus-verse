"""The platform area is separate from every college: a platform owner needn't belong to one, and
such an account can use the platform console and nothing that belongs to a college."""

import json

import pytest
from allauth.account.models import EmailAddress
from django.core import mail
from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import Client

from apps.academic.models import Institution
from apps.administration import platform
from apps.identity.models import User

URL = "/api/platform"
APP = "/_allauth/app/v1"



def college_urls() -> list[str]:
    """Every signed-in page of the API that takes no id: all of a college's own system."""
    from config.api import api

    urls = []
    for path, operations in api.get_openapi_schema()["paths"].items():
        get = operations.get("get")
        if get is None or "{" in path or not get.get("security"):
            continue  # not a list, or open to everyone (health, theme, the landing page's list)
        if path in ("/api/me", "/api/platform", "/api/platform/requests"):
            continue
        urls.append(path)
    return urls


@pytest.fixture
def solo(campus):
    """A platform owner with no college."""
    user = platform.add_owner(email="owner@platform.example", first_name="Pat")
    user.set_password("test-pass-123")
    user.save()
    return user


def post(client, url, body):
    return client.post(url, json.dumps(body), content_type="application/json")


def test_an_owner_with_no_college_runs_the_platform(client, campus, solo):
    client.force_login(solo)
    me = client.get("/api/me").json()
    assert (me["platform_owner"], me["institution"], me["roles"], me["sections"]) == (
        True, None, [], [])
    colleges = client.get(URL).json()["colleges"]
    assert [c["name"] for c in colleges] == ["Other University", "Test University"]
    assert not any(c["yours"] for c in colleges)

    r = post(client, f"{URL}/colleges", {
        "name": "Punjab Science College", "short_name": "PSC", "timezone": "Asia/Karachi",
        "email_domains": [], "admin_email": "head@psc.edu.pk", "admin_first_name": "Sana"})
    assert r.status_code == 201, r.json()
    new = r.json()["id"]
    assert client.get(f"{URL}/colleges/{new}/usage").status_code == 200
    assert post(client, f"{URL}/colleges/{new}/limit", {"student_limit": 50}).status_code == 200
    assert client.get(f"{URL}/requests").status_code == 200
    # With no college of their own, any college can be paused, and resumed.
    paused = post(client, f"{URL}/colleges/{campus.inst.pk}/pause", {"paused": True})
    assert paused.status_code == 200 and paused.json()["active"] is False
    assert post(client, f"{URL}/colleges/{campus.inst.pk}/pause",
                {"paused": False}).json()["active"] is True
    # Light or dark is theirs to choose.
    r = client.put("/api/me/appearance", json.dumps({"appearance": "dark"}),
                   content_type="application/json")
    assert r.status_code == 204


def test_an_owner_with_no_college_is_kept_out_of_every_college(client, campus, solo):
    client.force_login(solo)
    urls = college_urls()
    assert len(urls) > 30 and {"/api/notices", "/api/manage/people"} <= set(urls)
    for url in urls:
        r = client.get(url)
        assert r.status_code == 403, (url, r.status_code)
        assert "campus" in r.json()["detail"], url
    assert post(client, "/api/manage/people",
                {"email": "x@test.edu", "first_name": "X"}).status_code == 403
    assert not User.objects.filter(email="x@test.edu").exists()


def test_the_mobile_app_keeps_them_out_too(campus, solo):
    EmailAddress.objects.filter(user=solo).update(verified=True)
    app = Client()
    token = app.post(f"{APP}/auth/login", json.dumps(
        {"email": solo.email, "password": "test-pass-123"}),
        content_type="application/json").json()["meta"]["session_token"]
    assert app.get("/api/me", HTTP_X_SESSION_TOKEN=token).status_code == 200
    assert app.get(URL, HTTP_X_SESSION_TOKEN=token).status_code == 200
    assert app.get("/api/notices", HTTP_X_SESSION_TOKEN=token).status_code == 403


def test_a_college_admin_cant_open_the_platform_area(client, campus, solo):
    client.force_login(campus.admin)  # an admin of their college, not a platform owner
    assert client.get("/api/me").json()["platform_owner"] is False
    other = campus.outsider.institution
    assert client.get(URL).status_code == 403
    assert client.get(f"{URL}/requests").status_code == 403
    assert client.get(f"{URL}/colleges/{other.pk}/usage").status_code == 403
    assert post(client, f"{URL}/colleges/{other.pk}/pause", {"paused": True}).status_code == 403
    assert post(client, f"{URL}/colleges/{other.pk}/limit", {"student_limit": 1}).status_code == 403
    assert post(client, f"{URL}/colleges", {"name": "X", "admin_email": "a@x.edu",
                                           "admin_first_name": "A"}).status_code == 403
    assert Institution.objects.get(pk=other.pk).is_active
    # Nor can they see or touch the owner's account: it isn't in their college.
    assert solo.email not in [p["email"] for p in client.get("/api/manage/people").json()]
    assert client.post(f"/api/manage/people/{solo.pk}/password-reset").status_code in (403, 404)
    r = post(client, "/api/manage/people", {"email": solo.email, "first_name": "P"})
    assert r.status_code == 422


def test_an_account_with_no_college_that_isnt_an_owner_gets_nothing(client, campus):
    stray = User.objects.create_user(email="stray@nowhere.example", password="test-pass-123")
    client.force_login(stray)
    assert client.get("/api/me").json()["platform_owner"] is False
    assert client.get(URL).status_code == 403
    assert client.get("/api/notices").status_code == 403


def test_an_owner_in_a_college_keeps_both(client, campus, settings):
    settings.CAMPUSVERSE_PLATFORM_OWNERS = [campus.admin.email]
    client.force_login(campus.admin)
    assert client.get(URL).status_code == 200
    assert client.get("/api/manage/people").status_code == 200
    assert client.get("/api/notices").status_code == 200


def test_the_command_adds_an_owner_and_emails_a_link(campus, django_capture_on_commit_callbacks):
    with django_capture_on_commit_callbacks(execute=True):
        call_command("add_platform_owner", "New.Owner@Platform.example", "--first-name", "Noor")
    owner = User.objects.get(email="new.owner@platform.example")
    assert owner.institution_id is None and owner.is_superuser and not owner.is_staff
    assert not owner.has_usable_password()
    assert mail.outbox[-1].to == [owner.email]
    assert "/account/password/reset/" in mail.outbox[-1].body
    # Not a second account for an address that already has one.
    with pytest.raises(CommandError):
        call_command("add_platform_owner", campus.teacher.email, "--first-name", "Imran")
