"""Feed pages stay full when hidden posts are left out; scheduled notices are re-checked before
they go out."""

from datetime import timedelta

import pytest
from django.contrib.contenttypes.models import ContentType
from django.utils import timezone

from apps.core.models import AudienceTarget
from apps.enrollment.models import TeacherAssignment
from apps.feed import services as feed
from apps.feed.models import Post, Visibility
from apps.governance.models import AuditLog
from apps.notices import services as notices
from apps.notices.models import Notice
from apps.notifications.models import Notification


@pytest.fixture(autouse=True)
def quiet(monkeypatch):
    monkeypatch.setattr("apps.core.realtime.broadcast", lambda *a, **k: None)


def make_post(campus, author, visibility=Visibility.VISIBLE, scope=None):
    post = Post.objects.create(institution=campus.inst, author=author, body="x",
                               visibility=visibility)
    scope_type, scope_id = scope or ("section", campus.s3b.pk)
    AudienceTarget.objects.create(
        institution=campus.inst, content_type=ContentType.objects.get_for_model(Post),
        object_id=post.pk, scope_type=scope_type, scope_id=scope_id,
    )
    return post


# 3. Hidden posts don't cut pages short ---------------------------------------------------------


def test_feed_pages_stay_full_past_many_hidden_posts(campus):
    older = [make_post(campus, campus.teacher) for _ in range(5)]
    for _ in range(45):  # more than limit * 2 hidden posts in a row
        make_post(campus, campus.teacher, Visibility.HIDDEN)
    page = feed.feed_for(campus.ayesha, limit=3)
    assert page == list(reversed(older))[:3]


def test_hidden_posts_still_reach_their_moderators_and_authors(campus):
    hidden = make_post(campus, campus.ayesha, Visibility.HIDDEN)
    wide = make_post(campus, campus.ayesha, Visibility.HIDDEN,
                     scope=("institution", campus.inst.pk))
    assert feed.feed_for(campus.ayesha) == [wide, hidden]  # the author
    assert feed.feed_for(campus.teacher) == [hidden]  # teaches 3B, not the whole campus
    assert feed.feed_for(campus.admin) == [wide]  # admin isn't in 3B, so only sees the wide one
    TeacherAssignment.objects.filter(teacher=campus.teacher).delete()
    assert feed.feed_for(campus.teacher) == []


# 7. Scheduled notices are re-checked ----------------------------------------------------------


def schedule(campus, **kw):
    return notices.schedule_notice(
        author=campus.teacher, notice=Notice(title="Lab moved", body="Lab 4 moved.", **kw),
        targets=[("section", campus.s3b.pk)], publish_at=timezone.now() + timedelta(hours=1),
    )


def run_due(capture, hours=2):
    with capture(execute=True):
        return notices.publish_due(now=timezone.now() + timedelta(hours=hours))


def test_expired_scheduled_notice_is_archived_not_sent(campus, django_capture_on_commit_callbacks):
    notice = schedule(campus, expires_at=timezone.now() + timedelta(hours=1, minutes=30))
    assert run_due(django_capture_on_commit_callbacks) == 0
    notice.refresh_from_db()
    assert notice.status == Notice.Status.ARCHIVED
    # Only the author hears it wasn't sent; the audience gets nothing.
    assert list(Notification.objects.values_list("recipient_id", "title")) == [
        (notice.author_id, f"Not sent: {notice.title}")]
    assert AuditLog.objects.filter(action="notice.schedule_skipped",
                                   changes__reason="expired").exists()


def test_deactivated_author_notice_is_not_sent(campus, django_capture_on_commit_callbacks):
    notice = schedule(campus)
    campus.teacher.is_active = False
    campus.teacher.save()
    assert run_due(django_capture_on_commit_callbacks) == 0
    notice.refresh_from_db()
    assert notice.status == Notice.Status.DRAFT
    # Nobody is told: the audience mustn't get it, and the author's account is inactive.
    assert not Notification.objects.exists()


def test_author_who_lost_the_audience_is_not_sent(campus, django_capture_on_commit_callbacks):
    notice = schedule(campus)
    TeacherAssignment.objects.filter(teacher=campus.teacher).delete()
    assert run_due(django_capture_on_commit_callbacks) == 0
    notice.refresh_from_db()
    assert notice.status == Notice.Status.DRAFT
    assert AuditLog.objects.filter(action="notice.schedule_skipped",
                                   changes__reason="audience_not_allowed").exists()
    # Only the author hears it wasn't sent; the audience gets nothing.
    assert list(Notification.objects.values_list("recipient_id", "title")) == [
        (notice.author_id, f"Not sent: {notice.title}")]
