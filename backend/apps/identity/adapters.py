import hmac
import ipaddress

from allauth.account.adapter import DefaultAccountAdapter
from django import forms
from django.conf import settings


def _valid_ip(value: str) -> str | None:
    value = value.strip()
    if value.startswith("[") and "]" in value:  # [ipv6]:port
        value = value[1 : value.index("]")]
    elif value.count(":") == 1:  # ipv4:port
        value = value.split(":")[0]
    try:
        return str(ipaddress.ip_address(value))
    except ValueError:
        return None


def _from_web_proxy(request) -> str | None:
    """The visitor's address as the web app's proxy (Vercel) saw it, but only when the request
    carries the secret that proxy shares with us (web/src/middleware.ts). Without the secret
    anyone could set the header."""
    secret = getattr(settings, "PROXY_SHARED_SECRET", "")
    if not secret:
        return None
    given = request.headers.get("x-cv-proxy-secret", "")
    if not given or not hmac.compare_digest(given.encode(), secret.encode()):
        return None
    return _valid_ip(request.headers.get("x-cv-client-ip", ""))


_warned = False


def _warn_no_secret() -> None:
    global _warned
    if not _warned and not settings.DEBUG:
        import logging

        logging.getLogger(__name__).warning(
            "PROXY_SHARED_SECRET isn't set: per-address sign-in limits trust the visitor's "
            "X-Forwarded-For. Set the same value on Render and Vercel.")
        _warned = True


def client_ip(request) -> str | None:
    """The visitor's own address, for sign-in limits and other per-address limits.

    Online, every request reaches Django through Render's proxy, so REMOTE_ADDR is the proxy's
    address and everyone would share one count. Render appends the address that connected to it
    as the last X-Forwarded-For entry; earlier entries are whatever the visitor sent, so they
    can't be trusted. The web app's requests come through Vercel, whose address would be shared
    by everyone, so Vercel passes the visitor's address in x-cv-client-ip along with a shared
    secret (PROXY_SHARED_SECRET).
    """
    if ip := _from_web_proxy(request):
        return ip
    forwarded = request.headers.get("x-forwarded-for", "").split(",")
    if not getattr(settings, "PROXY_SHARED_SECRET", ""):
        # Not set up yet: the web app's visitors can't be told apart from Vercel's own address,
        # and taking the last entry would give the whole college one shared count (a few wrong
        # passwords would lock everyone out). Until PROXY_SHARED_SECRET is set on both sides,
        # keep the first entry, as before. Each account still has its own limit.
        _warn_no_secret()
        forwarded = list(reversed(forwarded))
    for part in reversed(forwarded):
        if ip := _valid_ip(part):
            return ip
    return _valid_ip(request.META.get("REMOTE_ADDR", "") or "")


class AccountAdapter(DefaultAccountAdapter):
    def authenticate(self, request, **credentials):
        """A paused college's people can't sign in. Said only after the right password, so it
        tells nobody else whether a college is paused."""
        from apps.administration.platform import PAUSED_MESSAGE, is_paused_for

        user = super().authenticate(request, **credentials)
        if user is not None and is_paused_for(user):
            raise forms.ValidationError(PAUSED_MESSAGE, code="institution_paused")
        return user

    def is_open_for_signup(self, request):
        # Accounts come from admin invites or imports (SRS FR-AUTH-06).
        return settings.CAMPUSVERSE_OPEN_SIGNUP

    def get_client_ip(self, request):
        """The visitor's own address, for sign-in limits (see client_ip)."""
        return client_ip(request) or super().get_client_ip(request)
