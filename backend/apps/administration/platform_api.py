"""/api/platform: the platform console (apps.administration.platform)."""

from datetime import datetime

from ninja import Router, Schema, Status

from apps.academic.models import Institution

from . import platform
from .structure_api import ErrorOut, _call

router = Router(tags=["platform"])


class AdminOut(Schema):
    id: int
    name: str
    email: str
    invited: bool
    last_login: datetime | None


class CollegeOut(Schema):
    id: int
    name: str
    short_name: str
    slug: str
    timezone: str
    email_domains: list[str]
    active: bool
    paused_reason: str
    paused_at: datetime | None
    created_at: datetime
    students: int
    teachers: int
    people: int
    last_seen: datetime | None
    admins: list[AdminOut]
    yours: bool


class PlatformOut(Schema):
    colleges: list[CollegeOut]


class CollegeIn(Schema):
    name: str
    short_name: str = ""
    timezone: str = "Asia/Karachi"
    email_domains: list[str] = []


class NewCollegeIn(CollegeIn):
    admin_email: str
    admin_first_name: str
    admin_last_name: str = ""


class NewAdminIn(Schema):
    email: str
    first_name: str
    last_name: str = ""


class PauseIn(Schema):
    paused: bool
    reason: str = ""


def _out(request, c: Institution) -> dict:
    return {
        "id": c.pk, "name": c.name, "short_name": c.short_name, "slug": c.slug,
        "timezone": c.timezone, "email_domains": c.email_domains or [],
        "active": c.is_active, "paused_reason": c.paused_reason, "paused_at": c.paused_at,
        "created_at": c.created_at,
        "students": getattr(c, "students", 0), "teachers": getattr(c, "teachers", 0),
        "people": getattr(c, "people", 0), "last_seen": getattr(c, "last_seen", None),
        "admins": [{"id": a.pk, "name": a.get_full_name() or a.email, "email": a.email,
                    "invited": not a.has_usable_password(), "last_login": a.last_login}
                   for a in platform.admins_of(c)],
        "yours": c.pk == request.user.institution_id,
    }


def _one(request, pk: int) -> dict:
    return _out(request, next(c for c in platform.colleges(request.user) if c.pk == pk))


def _college(pk: int) -> Institution | None:
    return Institution.objects.filter(pk=pk).first()


NOT_FOUND = Status(404, {"detail": "That college doesn't exist."})


@router.get("", response={200: PlatformOut, 403: ErrorOut})
def overview(request):
    return _call(lambda: {"colleges": [_out(request, c)
                                       for c in platform.colleges(request.user)]})


@router.post("/colleges", response={201: CollegeOut, 403: ErrorOut, 422: ErrorOut})
def add(request, payload: NewCollegeIn):
    def go():
        c = platform.add_college(
            request.user, name=payload.name, short_name=payload.short_name,
            timezone_name=payload.timezone, email_domains=payload.email_domains,
            admin_email=payload.admin_email, admin_first_name=payload.admin_first_name,
            admin_last_name=payload.admin_last_name)
        return Status(201, _one(request, c.pk))

    return _call(go)


@router.put("/colleges/{college_id}",
            response={200: CollegeOut, 403: ErrorOut, 404: ErrorOut, 422: ErrorOut})
def change(request, college_id: int, payload: CollegeIn):
    college = _college(college_id)
    if college is None:
        return NOT_FOUND

    def go():
        platform.update_college(request.user, college, name=payload.name,
                                short_name=payload.short_name, timezone_name=payload.timezone,
                                email_domains=payload.email_domains)
        return _one(request, college.pk)

    return _call(go)


@router.post("/colleges/{college_id}/admins",
             response={200: CollegeOut, 403: ErrorOut, 404: ErrorOut, 422: ErrorOut})
def add_admin(request, college_id: int, payload: NewAdminIn):
    college = _college(college_id)
    if college is None:
        return NOT_FOUND

    def go():
        platform.add_admin(request.user, college, email=payload.email,
                           first_name=payload.first_name, last_name=payload.last_name)
        return _one(request, college.pk)

    return _call(go)


@router.post("/colleges/{college_id}/pause",
             response={200: CollegeOut, 403: ErrorOut, 404: ErrorOut, 422: ErrorOut})
def pause(request, college_id: int, payload: PauseIn):
    college = _college(college_id)
    if college is None:
        return NOT_FOUND

    def go():
        platform.set_paused(request.user, college, payload.paused, payload.reason)
        return _one(request, college.pk)

    return _call(go)
