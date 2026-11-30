"""Sync sources: one failing source never stops the others, a source whose owner or college can't
sync waits, its secret never follows it to another server, and a slow server is cut off."""

import pytest
from django.core.exceptions import ValidationError
from django.core.files.uploadedfile import SimpleUploadedFile

from apps.administration import sources, tasks
from apps.administration.models import SyncSource
from apps.identity.models import RoleAssignment
from apps.scheduling.models import ClassMeeting, Room


@pytest.fixture(autouse=True)
def quiet(monkeypatch, settings, tmp_path):
    settings.MEDIA_ROOT = tmp_path
    monkeypatch.setattr("apps.core.realtime.broadcast", lambda channels, data: None)


@pytest.fixture
def room(campus):
    return Room.objects.create(institution=campus.inst, code="B-204")


def source(campus, **kw):
    fields = {"name": "Registrar timetable", "kind": "timetable",
              "url": "https://registrar.example.edu/export.csv", "schedule": "daily",
              "auto_apply": True} | kw
    return sources.save_source(campus.admin, None, **fields)


def timetable():
    body = "course_code,section,day,start,end,room\nCS-301,3B,Thu,10:30,11:50,B-204\n"
    return SimpleUploadedFile("timetable-sync.csv", body.encode(), content_type="text/csv")


def test_one_broken_source_does_not_stop_the_others(campus, room, monkeypatch):
    bad = source(campus, name="Broken")
    good = source(campus, name="Working")

    def fetch(src):
        if src.name == "Broken":
            raise RuntimeError("boom")
        return timetable()

    monkeypatch.setattr(sources, "fetch", fetch)
    assert tasks.run_due_sources() == 2
    bad.refresh_from_db()
    good.refresh_from_db()
    assert bad.last_error == "The sync failed (RuntimeError)." and bad.last_attempt_at
    assert good.last_error == "" and good.last_success_at
    assert ClassMeeting.objects.count() == 1


def test_an_apply_that_fails_is_recorded(campus, room, monkeypatch):
    src = source(campus)
    monkeypatch.setattr(sources, "fetch", lambda s: timetable())

    def refuse(*args, **kwargs):
        raise ValidationError("The data changed since this preview.")

    monkeypatch.setattr(sources.imports, "apply", refuse)
    tasks.run_due_sources()
    src.refresh_from_db()
    assert src.last_error == "The data changed since this preview."


def test_a_source_whose_owner_is_no_longer_an_admin_waits(campus, monkeypatch):
    src = source(campus)
    monkeypatch.setattr(sources, "fetch", lambda s: pytest.fail("must not fetch"))
    RoleAssignment.objects.filter(user=campus.admin).delete()
    assert sources.run_source(SyncSource.objects.get(pk=src.pk)) is None
    src.refresh_from_db()
    assert "no longer an active admin" in src.last_error and src.last_attempt_at


def test_a_source_whose_owner_was_deactivated_waits(campus, monkeypatch):
    src = source(campus)
    monkeypatch.setattr(sources, "fetch", lambda s: pytest.fail("must not fetch"))
    campus.admin.is_active = False
    campus.admin.save()
    assert tasks.run_due_sources() == 1
    src.refresh_from_db()
    assert "no longer an active admin" in src.last_error


def test_a_paused_colleges_sources_wait(campus, monkeypatch):
    src = source(campus)
    monkeypatch.setattr(sources, "fetch", lambda s: pytest.fail("must not fetch"))
    campus.inst.is_active = False
    campus.inst.save()
    tasks.run_due_sources()
    src.refresh_from_db()
    assert "paused" in src.last_error


def save(campus, src, url, **kw):
    sources.save_source(campus.admin, src, name=src.name, kind=src.kind, url=url,
                        schedule=src.schedule, auto_apply=src.auto_apply, **kw)
    src.refresh_from_db()
    return src


def test_the_secret_never_follows_the_source_to_another_server(campus):
    src = source(campus, auth_header="Bearer s3cret")
    assert save(campus, src, "https://REGISTRAR.example.edu/other.csv").auth_header == \
        "Bearer s3cret"  # same server, another file
    assert save(campus, src, "https://registrar.example.edu:443/x.csv").auth_header == \
        "Bearer s3cret"
    assert save(campus, src, "https://registrar.example.edu:8443/x.csv").auth_header == ""

    src = source(campus, name="Second", auth_header="Bearer s3cret")
    assert save(campus, src, "https://attacker.example.com/x.csv").auth_header == ""
    src = source(campus, name="Third", auth_header="Bearer s3cret")
    moved = save(campus, src, "https://new-registrar.example.edu/x.csv",
                 auth_header="Bearer new")
    assert moved.auth_header == "Bearer new"  # typed again with the move: kept


class SlowResponse:
    status_code = 200
    headers = {"content-type": "text/csv"}

    def iter_bytes(self):
        yield b"course_code,section\n"
        yield b"more\n"

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


def test_a_slow_server_is_cut_off(campus, settings, monkeypatch):
    settings.CAMPUSVERSE_SYNC_ALLOW_PRIVATE = True
    src = source(campus)
    monkeypatch.setattr("httpx.stream", lambda *a, **kw: SlowResponse())
    monkeypatch.setattr(sources, "DEADLINE", -1)
    with pytest.raises(ValidationError, match="took too long"):
        sources.fetch(src)
