"""Sign-in hardening: the Django admin goes through the app's sign-in, visitor addresses can't be
faked, and people can't change their own sign-in email."""

import json

import pytest
from allauth.account.models import EmailAddress
from django.test import RequestFactory

from apps.identity.adapters import AccountAdapter, client_ip

BASE = "/_allauth/browser/v1"


# The Django admin ------------------------------------------------------------------------------


@pytest.fixture
def owner(db, settings):
    from apps.identity.models import User

    settings.STORAGES = settings.STORAGES | {"staticfiles": {
        "BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage"}}
    return User.objects.create_superuser(email="owner@example.com", password="owner-pass-123")


def admin_post(client, password="owner-pass-123", code=""):
    return client.post("/admin/login/?next=/admin/", {
        "username": "owner@example.com", "password": password, "code": code,
        "next": "/admin/"})


def test_admin_sign_in_works_and_limits_wrong_passwords(client, owner):
    assert client.get("/admin/login/").status_code == 200
    for _ in range(5):
        assert admin_post(client, "wrong").status_code == 200
    # The sixth try is refused even with the right password.
    response = admin_post(client)
    assert response.status_code == 200 and b"Too many attempts" in response.content
    assert "_auth_user_id" not in client.session


def test_admin_sign_in_needs_the_two_step_code_when_it_is_on(client, owner):
    from allauth.mfa.totp.internal.auth import (
        TOTP,
        format_hotp_value,
        generate_totp_secret,
        hotp_value,
        yield_hotp_counters_from_time,
    )

    secret = generate_totp_secret()
    TOTP.activate(owner, secret)
    now_code = format_hotp_value(hotp_value(secret, next(yield_hotp_counters_from_time())))
    response = admin_post(client)
    assert response.status_code == 200 and b"two-step code" in response.content
    assert "_auth_user_id" not in client.session
    response = admin_post(client, code=now_code)
    assert response.status_code == 302 and response["Location"] == "/admin/"


def test_admin_needs_a_staff_account(client, campus, owner):
    assert client.get("/admin/").status_code == 302  # not signed in
    client.force_login(campus.teacher)
    assert client.get("/admin/").status_code == 302  # not staff: back to the sign-in
    client.force_login(owner)
    assert client.get("/admin/").status_code == 200


# The visitor's address ------------------------------------------------------------------------


def request(**meta):
    return RequestFactory().get("/", REMOTE_ADDR="10.0.0.1", **meta)


def test_the_last_forwarded_address_is_used_not_the_first(settings):
    settings.PROXY_SHARED_SECRET = "a-long-shared-secret"
    # The visitor wrote the first one; Render's proxy added the last.
    assert client_ip(request(HTTP_X_FORWARDED_FOR="1.2.3.4, 203.0.113.7")) == "203.0.113.7"
    assert client_ip(request(HTTP_X_FORWARDED_FOR="203.0.113.7, junk")) == "203.0.113.7"
    assert client_ip(request()) == "10.0.0.1"


def test_until_the_secret_is_set_the_first_address_is_kept(settings):
    # Without the secret, the web app's visitors would all share Vercel's address (the last
    # entry), so one count for the whole college: the old rule stays until it's set up.
    settings.PROXY_SHARED_SECRET = ""
    assert client_ip(request(HTTP_X_FORWARDED_FOR="198.51.100.4, 76.76.21.1")) == "198.51.100.4"


def test_the_web_proxys_address_is_trusted_only_with_the_secret(settings):
    settings.PROXY_SHARED_SECRET = "a-long-shared-secret"
    headers = {"HTTP_X_FORWARDED_FOR": "76.76.21.1", "HTTP_X_CV_CLIENT_IP": "198.51.100.4"}
    good = request(**headers, HTTP_X_CV_PROXY_SECRET="a-long-shared-secret")
    assert client_ip(good) == "198.51.100.4"
    assert AccountAdapter(good).get_client_ip(good) == "198.51.100.4"
    wrong = request(**headers, HTTP_X_CV_PROXY_SECRET="guess")
    assert client_ip(wrong) == "76.76.21.1"
    assert client_ip(request(**headers)) == "76.76.21.1"
    junk = request(HTTP_X_FORWARDED_FOR="76.76.21.1", HTTP_X_CV_CLIENT_IP="not-an-ip",
                   HTTP_X_CV_PROXY_SECRET="a-long-shared-secret")
    assert client_ip(junk) == "76.76.21.1"


def test_without_a_secret_the_header_is_ignored(settings):
    settings.PROXY_SHARED_SECRET = ""
    faked = request(HTTP_X_CV_CLIENT_IP="198.51.100.4", HTTP_X_CV_PROXY_SECRET="")
    assert client_ip(faked) == "10.0.0.1"


# Own email changes ----------------------------------------------------------------------------


@pytest.fixture
def signed_in(client, campus):
    EmailAddress.objects.create(user=campus.ayesha, email=campus.ayesha.email, primary=True,
                                verified=True)
    response = client.post(f"{BASE}/auth/login", json.dumps(
        {"email": campus.ayesha.email, "password": "test-pass-123"}),
        content_type="application/json")
    assert response.status_code == 200
    return campus.ayesha


def test_people_cannot_add_a_sign_in_email(client, signed_in):
    response = client.post(f"{BASE}/account/email", json.dumps({"email": "mine@example.com"}),
                           content_type="application/json")
    assert response.status_code == 403
    assert response.json()["errors"][0]["code"] == "email_change_not_allowed"
    assert not EmailAddress.objects.filter(email="mine@example.com").exists()
    # Listing still works.
    assert client.get(f"{BASE}/account/email").status_code == 200


def test_people_cannot_switch_or_remove_their_email(client, signed_in):
    EmailAddress.objects.create(user=signed_in, email="second@example.com", verified=True)
    for method in ("patch", "delete"):
        response = getattr(client, method)(
            f"{BASE}/account/email", json.dumps({"email": "second@example.com", "primary": True}),
            content_type="application/json")
        assert response.status_code == 403
    signed_in.refresh_from_db()
    assert signed_in.email == "ayesha@test.edu"


def test_the_app_client_is_refused_too(client, campus):
    response = client.post("/_allauth/app/v1/account/email",
                           json.dumps({"email": "mine@example.com"}),
                           content_type="application/json")
    assert response.status_code == 403
