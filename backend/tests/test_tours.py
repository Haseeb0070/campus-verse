"""Guided tours are remembered on the account, so the web and the app don't both show them."""

import json


def put(client, body):
    return client.put("/api/me/tours", json.dumps(body), content_type="application/json")


def test_tours_seen_are_kept_on_the_account(client, campus):
    client.force_login(campus.ayesha)
    assert client.get("/api/me").json()["tours_seen"] == []
    assert put(client, {"tour": "student"}).status_code == 204
    assert put(client, {"tour": "rep"}).status_code == 204
    assert put(client, {"tour": "student"}).status_code == 204  # twice is fine
    assert client.get("/api/me").json()["tours_seen"] == ["rep", "student"]
    # Take the tour again.
    assert put(client, {"tour": "student", "seen": False}).status_code == 204
    assert client.get("/api/me").json()["tours_seen"] == ["rep"]
    assert put(client, {"tour": "nonsense"}).status_code == 422
