"""Centrifugo integration. Django stays the source of truth: it checks membership, stores the
message, then publishes. Browsers only ever get short-lived tokens for channels they may join."""

import logging
import time

import httpx
import jwt
from django.conf import settings
from django.db import transaction

logger = logging.getLogger(__name__)

TOKEN_TTL = 60 * 15
# Channel access is re-checked whenever this token is refreshed, so keep it short. Removal from
# a chat also unsubscribes the person straight away (see `unsubscribe`).
SUBSCRIPTION_TOKEN_TTL = 60 * 5


def connection_token(user) -> str:
    # `info` is attached by Centrifugo to anything this client publishes (e.g. typing
    # signals), so other people see a name the server vouched for, not one the client made up.
    claims = {
        "sub": str(user.pk),
        "exp": int(time.time()) + TOKEN_TTL,
        "info": {"name": user.get_full_name() or user.email},
    }
    return jwt.encode(claims, settings.CENTRIFUGO_TOKEN_SECRET, algorithm="HS256")


def subscription_token(user, channel: str) -> str:
    """Call only after checking the user may read `channel`."""
    claims = {
        "sub": str(user.pk),
        "channel": channel,
        "exp": int(time.time()) + SUBSCRIPTION_TOKEN_TTL,
    }
    return jwt.encode(claims, settings.CENTRIFUGO_TOKEN_SECRET, algorithm="HS256")


def user_channel(user_id: int) -> str:
    """Centrifugo user-limited channel: only a connection whose token `sub` is this user's ID
    may subscribe, so no subscription token is needed."""
    return f"user:#{user_id}"


def broadcast(channels: list[str], data: dict) -> None:
    if not channels:
        return
    response = httpx.post(
        f"{settings.CENTRIFUGO_API_URL}/broadcast",
        json={"channels": channels, "data": data},
        headers={"X-API-Key": settings.CENTRIFUGO_API_KEY},
        timeout=5,
    )
    response.raise_for_status()


def publish(channel: str, data: dict, *, idempotency_key: str | None = None) -> None:
    payload = {"channel": channel, "data": data}
    if idempotency_key:
        payload["idempotency_key"] = idempotency_key
    response = httpx.post(
        f"{settings.CENTRIFUGO_API_URL}/publish",
        json=payload,
        headers={"X-API-Key": settings.CENTRIFUGO_API_KEY},
        timeout=5,
    )
    response.raise_for_status()


def _server_call(method: str, payload: dict) -> None:
    """Best effort: a failure is logged, never raised. Tokens are short-lived, so access still
    ends when they expire if Centrifugo couldn't be reached."""
    if not settings.CENTRIFUGO_API_URL:
        return
    try:
        response = httpx.post(
            f"{settings.CENTRIFUGO_API_URL}/{method}",
            json=payload,
            headers={"X-API-Key": settings.CENTRIFUGO_API_KEY},
            timeout=5,
        )
        response.raise_for_status()
    except Exception:  # noqa: BLE001 - cutting live access off early is best effort
        logger.warning("Centrifugo %s failed for %s", method, payload, exc_info=True)


def unsubscribe(user_ids, channel: str) -> None:
    """After commit, drop these people's live subscription to `channel` (they were removed
    from it), so they stop receiving messages now rather than when their token expires."""
    ids = sorted({int(uid) for uid in user_ids})
    if not ids:
        return

    def send():
        for uid in ids:
            _server_call("unsubscribe", {"user": str(uid), "channel": channel})

    transaction.on_commit(send)


def disconnect(user_id: int) -> None:
    """After commit, close every live connection of this person (e.g. their account was
    deactivated). Their next connect fails because they can't get a token any more."""

    def send():
        _server_call("disconnect", {"user": str(user_id)})

    transaction.on_commit(send)
