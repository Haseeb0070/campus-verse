import hmac
import logging

from allauth.headless.contrib.ninja.security import XSessionTokenAuth
from django.conf import settings
from django.views.decorators.csrf import ensure_csrf_cookie
from ninja import NinjaAPI
from ninja.decorators import decorate_view
from ninja.errors import HttpError
from ninja.security import SessionAuth

from apps.academic.api import router as sections_router
from apps.administration.api import router as manage_router
from apps.administration.cohorts_api import router as cohorts_router
from apps.administration.platform_api import router as platform_router
from apps.administration.structure_api import router as structure_router
from apps.administration.timetable_api import router as weekly_router
from apps.assignments.api import router as assignments_router
from apps.attendance.api import progress_router
from apps.attendance.api import router as attendance_router
from apps.chat.api import router as chat_router
from apps.classreps.api import router as classreps_router
from apps.events.api import router as events_router
from apps.feed.api import router as feed_router
from apps.identity.api import router as me_router
from apps.notices.api import router as notices_router
from apps.notifications.api import router as notifications_router
from apps.resources.api import router as resources_router
from apps.scheduling.api import router as timetable_router
from apps.search.api import router as search_router

logger = logging.getLogger(__name__)


def keep_out_of_colleges(request, user) -> None:
    """An account with no college (a platform owner who only runs CampusVerse) may read itself,
    set light or dark, and use the platform console. Everything else belongs to a college, so
    it is refused here, in one place, before any college's code runs."""
    if user is None or not user.is_authenticated or user.institution_id is not None:
        return
    path = request.path_info.rstrip("/")
    if path in ("/api/me", "/api/me/appearance"):
        return
    if path == "/api/platform" or path.startswith("/api/platform/"):
        return
    raise HttpError(403, "This account isn't part of a campus.")


class WebSessionAuth(SessionAuth):
    """The web app's sign-in: Django's session cookie (with its CSRF check on writes)."""

    def authenticate(self, request, key):
        user = super().authenticate(request, key)
        keep_out_of_colleges(request, user)
        return user


class AppSessionAuth(XSessionTokenAuth):
    """The mobile app's sign-in: allauth's app session token, sent as X-Session-Token.

    allauth's own class only returns the user; the views read request.user, so set it too.
    No CSRF check: a header the app sets by hand isn't sent along by a browser on its own."""

    def __call__(self, request):
        from apps.administration.platform import is_paused_for

        user = super().__call__(request)
        if user is not None and is_paused_for(user):
            return None  # the college is paused: the app shows the sign-in screen
        if user is not None:
            request.user = user
            keep_out_of_colleges(request, user)
        return user


from apps.core.ratelimit import TooMany  # noqa: E402

api = NinjaAPI(
    title="CampusVerse API",
    version="0.1.0",
    # The mobile app's session token, then the web app's session cookie. Token first: the
    # cookie check fails a write without a CSRF token outright, before trying anything else.
    auth=[AppSessionAuth(), WebSessionAuth()],
    urls_namespace="api",
)


@api.exception_handler(TooMany)
def too_many(request, exc):
    return api.create_response(request, {"detail": str(exc)}, status=429)


@api.get("/health", auth=None, tags=["system"])
def health(request):
    return {"status": "ok"}


def _send_leftover_emails():
    from apps.notifications.emails import send_leftovers

    return send_leftovers()


def _purge_files():
    from apps.core.cleanup import purge_unused_files

    return purge_unused_files()


def _check_cron_secret(request) -> None:
    secret = settings.CAMPUSVERSE_CRON_SECRET
    sent = request.headers.get("Authorization", "").removeprefix("Bearer ").strip()
    if not secret or not hmac.compare_digest(sent.encode(), secret.encode()):
        raise HttpError(404, "Not found")


def _lecture_reminders():
    from apps.scheduling.reminders import send_lecture_reminders

    return send_lecture_reminders()


def _lapse_rep_requests():
    from apps.classreps.services import expire_overdue

    return expire_overdue()


@api.post("/cron/frequent", auth=None, tags=["system"])
def cron_frequent(request):
    """The jobs that need a timer every few minutes: lecture reminders and CR/GR requests that
    lapse 15 minutes before their lecture. Same CRON_SECRET as /cron."""
    _check_cron_secret(request)
    results: dict[str, object] = {}
    for name, job in (("reminders", _lecture_reminders), ("requests_lapsed", _lapse_rep_requests)):
        try:
            results[name] = job()
        except Exception:
            logger.exception("Frequent job %s failed", name)
            results[name] = "failed"
    return results


@api.post("/cron", auth=None, tags=["system"])
def cron(request):
    """Runs the scheduled jobs, for hosts with no Celery beat (an outside timer calls this).

    Locked behind CRON_SECRET, sent as "Authorization: Bearer <secret>". Without a secret set,
    the endpoint doesn't exist. Each job is idempotent, so a missed or doubled call is harmless:
    the next one catches up.
    """
    _check_cron_secret(request)

    from apps.administration.tasks import run_due_sources
    from apps.notices.tasks import publish_due
    from apps.notifications.tasks import send_scheduled

    results: dict[str, object] = {}
    # Quickest and most time-sensitive first; a slow sync source can't hold up a notice.
    for name, job in (
        ("notices_published", publish_due),
        ("notifications", send_scheduled),
        ("sources_synced", run_due_sources),
        ("emails_sent", _send_leftover_emails),
        ("files_removed", _purge_files),
        # Also here, so a college without the frequent timer still gets them, if later.
        ("reminders", _lecture_reminders),
        ("requests_lapsed", _lapse_rep_requests),
    ):
        try:
            results[name] = job()
        except Exception:  # one failing job shouldn't stop the others
            logger.exception("Scheduled job %s failed", name)
            results[name] = "failed"
    return results


@api.get("/theme", auth=None, tags=["system"])
def theme(request):
    """The site's look for whoever asks: their institution's theme, or the public one."""
    from apps.academic.theme import guide_name_for, public_institution, theme_of

    # Open to everyone, so no auth runs first: read the mobile app's token here, if it sent one.
    user = request.user if request.user.is_authenticated else AppSessionAuth()(request)
    out = theme_of(public_institution(user or request.user))
    return {**out, "guide_name": guide_name_for(user, out)}


@api.get("/csrf", auth=None, tags=["system"])
@decorate_view(ensure_csrf_cookie)
def csrf(request):
    """Sets the csrftoken cookie the web app sends back as X-CSRFToken."""
    return {"status": "ok"}


api.add_router("/me", me_router)
api.add_router("/notices", notices_router)
api.add_router("/timetable", timetable_router)
api.add_router("/chat", chat_router)
api.add_router("/sections", sections_router)
api.add_router("/assignments", assignments_router)
api.add_router("/notifications", notifications_router)
api.add_router("/manage/structure", structure_router)
api.add_router("/manage/sections", cohorts_router)
api.add_router("/manage/timetable", weekly_router)
api.add_router("/platform", platform_router)
api.add_router("/manage", manage_router)
api.add_router("/feed", feed_router)
api.add_router("/resources", resources_router)
api.add_router("/events", events_router)
api.add_router("/reps", classreps_router)
api.add_router("/attendance", attendance_router)
api.add_router("/progress", progress_router)
api.add_router("/search", search_router)
