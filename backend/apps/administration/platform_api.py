"""/api/platform: the platform console (apps.administration.platform)."""

from datetime import datetime

from django.core.exceptions import ValidationError
from ninja import Router, Schema, Status

from apps.academic.models import Institution
from apps.identity.roles import is_platform_owner

from . import platform
from .structure_api import ErrorOut, _call

router = Router(tags=["platform"])


class AdminOut(Schema):
    id: int
    name: str
    email: str
    invited: bool
    active: bool = True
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
    student_limit: int | None
    roll_numbers: str


class PlatformOut(Schema):
    colleges: list[CollegeOut]


class CollegeIn(Schema):
    name: str
    short_name: str = ""
    timezone: str = "Asia/Karachi"
    email_domains: list[str] = []
    # "two" (affiliated college) or "one" (university). Left out: unchanged, or two when new.
    roll_numbers: str | None = None


class NewCollegeIn(CollegeIn):
    admin_email: str
    admin_first_name: str
    admin_last_name: str = ""


class NewAdminIn(Schema):
    email: str
    first_name: str
    last_name: str = ""


class LimitIn(Schema):
    student_limit: int | None = None


class UsageOut(Schema):
    students: int
    teachers: int
    staff: int
    student_limit: int | None
    signed_in_7_days: int
    signed_in_30_days: int
    never_signed_in: int
    messages_30_days: int
    notices_30_days: int
    posts_30_days: int
    submissions_30_days: int
    attendance_30_days: int
    files: int
    storage_bytes: int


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
                    "invited": not a.has_usable_password(), "active": a.is_active,
                    "last_login": a.last_login}
                   for a in platform.admins_of(c)],
        "yours": c.pk == request.user.institution_id,
        "student_limit": c.student_limit,
        "roll_numbers": c.roll_numbers,
    }


def _one(request, pk: int) -> dict:
    return _out(request, next(c for c in platform.colleges(request.user) if c.pk == pk))


def _college(pk: int) -> Institution | None:
    return Institution.objects.filter(pk=pk).first()


NOT_FOUND = Status(404, {"detail": "That campus doesn't exist."})
FORBIDDEN = Status(403, {"detail": "Only the CampusVerse platform owner can do this."})


@router.get("/public", auth=None, response={200: dict})
def public(request):
    """The landing page's "Used at" line: active colleges' names, nothing else."""
    colleges = Institution.objects.filter(is_active=True).order_by("name")
    return {"colleges": [{"name": c.name, "short_name": c.short_name} for c in colleges]}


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
            admin_last_name=payload.admin_last_name, roll_numbers=payload.roll_numbers)
        return Status(201, _one(request, c.pk))

    return _call(go)


@router.put("/colleges/{college_id}",
            response={200: CollegeOut, 403: ErrorOut, 404: ErrorOut, 422: ErrorOut})
def change(request, college_id: int, payload: CollegeIn):
    if not is_platform_owner(request.user):
        return FORBIDDEN
    college = _college(college_id)
    if college is None:
        return NOT_FOUND

    def go():
        platform.update_college(request.user, college, name=payload.name,
                                short_name=payload.short_name, timezone_name=payload.timezone,
                                email_domains=payload.email_domains,
                                roll_numbers=payload.roll_numbers)
        return _one(request, college.pk)

    return _call(go)


@router.post("/colleges/{college_id}/admins",
             response={200: CollegeOut, 403: ErrorOut, 404: ErrorOut, 422: ErrorOut})
def add_admin(request, college_id: int, payload: NewAdminIn):
    if not is_platform_owner(request.user):
        return FORBIDDEN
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
    if not is_platform_owner(request.user):
        return FORBIDDEN
    college = _college(college_id)
    if college is None:
        return NOT_FOUND

    def go():
        platform.set_paused(request.user, college, payload.paused, payload.reason)
        return _one(request, college.pk)

    return _call(go)


# Requests from new colleges ------------------------------------------------------------------


class RequestIn(Schema):
    college_name: str
    city: str = ""
    email_domain: str = ""
    students: int | None = None
    contact_name: str
    contact_email: str
    contact_role: str = ""
    contact_phone: str = ""
    message: str = ""
    # Left empty by people; bots that fill every field are quietly ignored.
    website: str = ""


class RequestOut(Schema):
    id: int
    college_name: str
    city: str
    email_domain: str
    students: int | None
    contact_name: str
    contact_email: str
    contact_role: str
    contact_phone: str
    message: str
    status: str
    created_at: datetime
    decided_at: datetime | None
    decided_by: str | None
    decline_reason: str
    college_id: int | None


class ApproveIn(Schema):
    name: str
    short_name: str = ""
    timezone: str = "Asia/Karachi"
    email_domains: list[str] = []
    roll_numbers: str | None = None
    admin_email: str
    admin_first_name: str
    admin_last_name: str = ""


class DeclineIn(Schema):
    reason: str = ""


def _request_out(r) -> dict:
    return {
        "id": r.pk, "college_name": r.college_name, "city": r.city,
        "email_domain": r.email_domain, "students": r.students,
        "contact_name": r.contact_name, "contact_email": r.contact_email,
        "contact_role": r.contact_role, "contact_phone": r.contact_phone, "message": r.message,
        "status": r.status, "created_at": r.created_at, "decided_at": r.decided_at,
        "decided_by": (r.decided_by.get_full_name() or r.decided_by.email)
        if r.decided_by else None,
        "decline_reason": r.decline_reason, "college_id": r.institution_id,
    }


def _request(pk: int):
    from .models import CollegeRequest

    return CollegeRequest.objects.select_related("decided_by").filter(pk=pk).first()


@router.post("/requests", auth=None, response={201: dict, 422: ErrorOut, 429: ErrorOut})
def ask(request, payload: RequestIn):
    """The public "Bring CampusVerse to your college" form."""
    from apps.core.ratelimit import TooMany
    from apps.identity.adapters import client_ip

    if payload.website.strip():
        return Status(201, {"ok": True})
    data = payload.dict()
    data.pop("website")
    try:
        platform.submit_request(ip=client_ip(request) or "unknown", **data)
    except TooMany as err:
        return Status(429, {"detail": str(err)})
    except ValidationError as err:
        return Status(422, {"detail": err.messages[0]})
    return Status(201, {"ok": True})


@router.get("/requests", response={200: list[RequestOut], 403: ErrorOut})
def requests(request):
    return _call(lambda: [_request_out(r) for r in platform.requests_list(request.user)])


@router.post("/requests/{request_id}/approve",
             response={200: RequestOut, 403: ErrorOut, 404: ErrorOut, 422: ErrorOut})
def approve(request, request_id: int, payload: ApproveIn):
    if not is_platform_owner(request.user):
        return FORBIDDEN
    req = _request(request_id)
    if req is None:
        return Status(404, {"detail": "That request doesn't exist."})

    def go():
        platform.approve_request(
            request.user, req, name=payload.name, short_name=payload.short_name,
            timezone_name=payload.timezone, email_domains=payload.email_domains,
            admin_email=payload.admin_email, admin_first_name=payload.admin_first_name,
            admin_last_name=payload.admin_last_name, roll_numbers=payload.roll_numbers)
        return _request_out(_request(request_id))

    return _call(go)


@router.post("/requests/{request_id}/decline",
             response={200: RequestOut, 403: ErrorOut, 404: ErrorOut, 422: ErrorOut})
def decline(request, request_id: int, payload: DeclineIn):
    if not is_platform_owner(request.user):
        return FORBIDDEN
    req = _request(request_id)
    if req is None:
        return Status(404, {"detail": "That request doesn't exist."})

    def go():
        platform.decline_request(request.user, req, payload.reason)
        return _request_out(_request(request_id))

    return _call(go)


@router.get("/colleges/{college_id}/usage", response={200: UsageOut, 403: ErrorOut, 404: ErrorOut})
def college_usage(request, college_id: int):
    if not is_platform_owner(request.user):
        return FORBIDDEN
    college = _college(college_id)
    if college is None:
        return NOT_FOUND
    return _call(lambda: platform.usage(request.user, college))


@router.post("/colleges/{college_id}/limit",
             response={200: CollegeOut, 403: ErrorOut, 404: ErrorOut, 422: ErrorOut})
def student_limit(request, college_id: int, payload: LimitIn):
    if not is_platform_owner(request.user):
        return FORBIDDEN
    college = _college(college_id)
    if college is None:
        return NOT_FOUND

    def go():
        platform.set_student_limit(request.user, college, payload.student_limit)
        return _one(request, college.pk)

    return _call(go)


class HelpAdminIn(Schema):
    # "resend": a new set-your-password email; "reactivate": a deactivated admin can sign in.
    action: str


@router.post("/colleges/{college_id}/admins/{user_id}",
             response={200: CollegeOut, 403: ErrorOut, 404: ErrorOut, 422: ErrorOut})
def help_admin(request, college_id: int, user_id: int, payload: HelpAdminIn):
    if not is_platform_owner(request.user):
        return FORBIDDEN
    college = _college(college_id)
    if college is None:
        return NOT_FOUND

    def go():
        platform.help_admin(request.user, college, user_id, payload.action)
        return _one(request, college.pk)

    return _call(go)
