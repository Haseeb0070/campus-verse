"""The platform console: whoever runs CampusVerse itself (apps.identity.roles.is_platform_owner)
adds colleges, gives each its first admin, keeps their details and email domains, and can pause
one. A college's own admins run everything inside it, as before.
"""

import re
from zoneinfo import available_timezones

from allauth.account.models import EmailAddress
from django.core.exceptions import PermissionDenied, ValidationError
from django.core.validators import validate_email
from django.db import transaction
from django.db.models import Count, Max, Q
from django.utils import timezone
from django.utils.text import slugify

from apps.academic.models import Institution
from apps.governance import audit
from apps.identity.models import RoleAssignment, User
from apps.identity.roles import is_platform_owner

DOMAIN = re.compile(r"^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$")
# Shared mail providers never mark a college: anyone can have an address there.
PUBLIC_MAIL = {"gmail.com", "googlemail.com", "yahoo.com", "hotmail.com", "outlook.com",
               "live.com", "icloud.com", "proton.me", "protonmail.com", "aol.com"}


def require_owner(user) -> None:
    if not is_platform_owner(user):
        raise PermissionDenied("Only the CampusVerse platform owner can do this.")


def colleges(owner) -> list[Institution]:
    """Every college with its people counted and when someone last signed in."""
    require_owner(owner)
    return list(
        Institution.objects.annotate(
            students=Count("members", filter=Q(members__kind="student", members__is_active=True),
                           distinct=True),
            teachers=Count("members", filter=Q(members__kind="teacher", members__is_active=True),
                           distinct=True),
            people=Count("members", filter=Q(members__is_active=True), distinct=True),
            last_seen=Max("members__last_login"),
        ).order_by("-is_active", "name")
    )


def admins_of(institution: Institution) -> list[User]:
    return list(User.objects.filter(
        roles__role=RoleAssignment.Role.INSTITUTION_ADMIN, roles__institution=institution,
    ).distinct().order_by("first_name", "email"))


def _clean_domains(domains: list[str], institution: Institution | None) -> list[str]:
    cleaned: list[str] = []
    for raw in domains or []:
        d = raw.strip().lower().lstrip("@")
        if not d:
            continue
        if not DOMAIN.match(d):
            raise ValidationError(f"“{raw}” isn't an email domain (like college.edu.pk).")
        if d in PUBLIC_MAIL:
            raise ValidationError(f"{d} is a public mail service, so it can't mark a campus.")
        if d not in cleaned:
            cleaned.append(d)
    # Several colleges may share one (affiliated colleges on a university's domain): domains are
    # for reference only and never decide who belongs where.
    return cleaned


def _clean_details(*, name: str, short_name: str, timezone_name: str) -> dict:
    name, short_name = name.strip(), short_name.strip()
    if not name:
        raise ValidationError("Enter the campus's name.")
    if len(name) > 200 or len(short_name) > 32:
        raise ValidationError("That name is too long.")
    if timezone_name not in available_timezones():
        raise ValidationError("Choose a time zone, like Asia/Karachi.")
    return {"name": name, "short_name": short_name, "timezone": timezone_name}


def _clean_rolls(roll_numbers: str | None) -> str | None:
    if roll_numbers is not None and roll_numbers not in Institution.RollNumbers.values:
        raise ValidationError("Choose one roll number or two.")
    return roll_numbers


def _slug_for(text: str) -> str:
    base = slugify(text)[:40] or "college"
    slug, n = base, 2
    while Institution.objects.filter(slug=slug).exists():
        slug, n = f"{base}-{n}", n + 1
    return slug


def _new_admin(owner, institution: Institution, *, email: str, first_name: str,
               last_name: str) -> User:
    email = (email or "").strip().lower()
    try:
        validate_email(email)
    except ValidationError:
        raise ValidationError("Enter the admin's email address.") from None
    if not first_name.strip():
        raise ValidationError("Enter the admin's first name.")
    if User.objects.filter(email__iexact=email).exists():
        raise ValidationError(f"{email} already has a CampusVerse account (one campus per "
                              "account). Use another email for this campus's admin.")
    user = User.objects.create_user(email=email, first_name=first_name.strip(),
                                    last_name=last_name.strip(), kind=User.Kind.STAFF,
                                    institution=institution)
    user.set_unusable_password()
    user.save(update_fields=["password"])
    EmailAddress.objects.create(user=user, email=email, verified=True, primary=True)
    RoleAssignment.objects.create(institution=institution, user=user,
                                  role=RoleAssignment.Role.INSTITUTION_ADMIN, granted_by=owner)
    from .people import send_invite

    transaction.on_commit(lambda: send_invite(user, owner))
    return user


@transaction.atomic
def add_college(owner, *, name: str, short_name: str = "", timezone_name: str = "Asia/Karachi",
                email_domains: list[str] | None = None, admin_email: str,
                admin_first_name: str, admin_last_name: str = "",
                roll_numbers: str | None = None) -> Institution:
    """A new college, empty, with its first admin invited by email to set a password."""
    require_owner(owner)
    details = _clean_details(name=name, short_name=short_name, timezone_name=timezone_name)
    if Institution.objects.filter(name__iexact=details["name"]).exists():
        raise ValidationError(f"{details['name']} is already on CampusVerse.")
    details["roll_numbers"] = _clean_rolls(roll_numbers) or Institution.RollNumbers.TWO
    institution = Institution(**details, slug=_slug_for(short_name or name))
    institution.email_domains = _clean_domains(email_domains or [], None)
    institution.save()
    admin = _new_admin(owner, institution, email=admin_email, first_name=admin_first_name,
                       last_name=admin_last_name)
    audit.record(actor=owner, action="platform.college_added", target=institution,
                 changes=details | {"email_domains": institution.email_domains,
                                    "admin": admin.email})
    return institution


@transaction.atomic
def update_college(owner, institution: Institution, *, name: str, short_name: str,
                   timezone_name: str, email_domains: list[str],
                   roll_numbers: str | None = None) -> Institution:
    require_owner(owner)
    after = _clean_details(name=name, short_name=short_name, timezone_name=timezone_name)
    after["email_domains"] = _clean_domains(email_domains, institution)
    # Left out (an older console): unchanged.
    after["roll_numbers"] = _clean_rolls(roll_numbers) or institution.roll_numbers
    before = {k: getattr(institution, k) for k in after}
    changed = {k: [before[k], v] for k, v in after.items() if before[k] != v}
    if changed:
        for k, v in after.items():
            setattr(institution, k, v)
        institution.save(update_fields=[*after, "updated_at"])
        audit.record(actor=owner, action="platform.college_changed", target=institution,
                     changes=changed)
    return institution


@transaction.atomic
def add_admin(owner, institution: Institution, *, email: str, first_name: str,
              last_name: str = "") -> User:
    """Another admin for a college (say its first one left): a new account, invited by email."""
    require_owner(owner)
    admin = _new_admin(owner, institution, email=email, first_name=first_name,
                       last_name=last_name)
    audit.record(actor=owner, action="platform.admin_added", target=institution,
                 changes={"admin": admin.email})
    return admin


@transaction.atomic
def set_paused(owner, institution: Institution, paused: bool, reason: str = "") -> Institution:
    """Pausing signs the college's people out and stops them signing in; nothing is deleted.
    The platform owner's own college can't be paused (it would lock the console out)."""
    require_owner(owner)
    if paused and institution.pk == owner.institution_id:
        raise ValidationError("You can't pause your own campus.")
    if paused == (not institution.is_active):
        return institution
    institution.is_active = not paused
    institution.paused_reason = reason.strip()[:200] if paused else ""
    institution.paused_at = timezone.now() if paused else None
    institution.save(update_fields=["is_active", "paused_reason", "paused_at", "updated_at"])
    audit.record(actor=owner, action="platform.college_paused" if paused
                 else "platform.college_resumed", target=institution,
                 changes={"reason": institution.paused_reason} if paused else {})
    return institution


def is_paused_for(user) -> bool:
    """Whether this person's college is paused (the platform owner is never shut out)."""
    if not getattr(user, "is_authenticated", False) or user.institution_id is None:
        return False
    institution = user.institution
    return not institution.is_active and not is_platform_owner(user)


PAUSED_MESSAGE = ("CampusVerse is paused for your campus right now. Your campus's data is "
                  "safe; ask your campus office when it will be back.")


# Requests from new colleges ------------------------------------------------------------------


def _owner_emails() -> list[str]:
    from django.conf import settings

    listed = [e.strip().lower() for e in settings.CAMPUSVERSE_PLATFORM_OWNERS if e.strip()]
    supers = User.objects.filter(is_superuser=True, is_active=True).values_list("email", flat=True)
    return sorted(set(listed) | {e.lower() for e in supers})


# Anyone can send the form, so it is limited per address and overall: someone with many
# addresses could otherwise use it to send our acknowledgement email to strangers.
REQUESTS_PER_ADDRESS_PER_HOUR = 5
REQUESTS_PER_HOUR = 100
#: Acknowledgement emails sent per hour; beyond that the request is still saved, just not
#: acknowledged, so a burst of spam can't block real requests or turn us into a mailer.
ACKS_PER_HOUR = 20


def _limit_by_address(ip: str) -> None:
    from apps.core.ratelimit import count_within

    count_within(f"college-request:{ip}", allowed=REQUESTS_PER_ADDRESS_PER_HOUR, seconds=3600,
                 message="Too many requests from this network. Try again in an hour.")


def _limit_overall() -> None:
    from apps.core.ratelimit import count_within

    count_within("college-request:all", allowed=REQUESTS_PER_HOUR, seconds=3600,
                 message="We're getting a lot of requests right now. Try again in an hour.")


def submit_request(*, ip: str, college_name: str, city: str = "", email_domain: str = "",
                   students: int | None = None, contact_name: str, contact_email: str,
                   contact_role: str = "", contact_phone: str = "", message: str = ""):
    """Anyone can ask to bring CampusVerse to their college; the platform owner is emailed."""
    from django.core.mail import send_mail

    from .models import CollegeRequest

    _limit_by_address(ip)
    college_name, contact_name = college_name.strip(), contact_name.strip()
    contact_email = contact_email.strip().lower()
    if not college_name or len(college_name) > 200:
        raise ValidationError("Enter your campus's name.")
    if not contact_name or len(contact_name) > 120:
        raise ValidationError("Enter your name.")
    try:
        validate_email(contact_email)
    except ValidationError:
        raise ValidationError("Enter an email address we can reply to.") from None
    domain = email_domain.strip().lower().lstrip("@")
    if domain and not DOMAIN.match(domain):
        raise ValidationError("The email domain looks wrong (like college.edu.pk).")
    if students is not None and not 0 < students <= 200000:
        raise ValidationError("Enter roughly how many students you have.")
    if CollegeRequest.objects.filter(contact_email__iexact=contact_email,
                                     status=CollegeRequest.Status.WAITING).exists():
        raise ValidationError("We already have a request from this email and will reply soon.")
    _limit_overall()
    req =CollegeRequest.objects.create(
        college_name=college_name, city=city.strip()[:100], email_domain=domain,
        students=students, contact_name=contact_name, contact_email=contact_email,
        contact_role=contact_role.strip()[:120], contact_phone=contact_phone.strip()[:32],
        message=message.strip()[:1000],
    )
    owners = _owner_emails()

    def tell():
        from apps.core.ratelimit import TooMany, count_within

        try:
            count_within("college-request:acks", allowed=ACKS_PER_HOUR, seconds=3600,
                         message="")
        except TooMany:
            pass  # saved, and the owner is told; just no acknowledgement this hour
        else:
            send_mail(
                subject="We got your request for CampusVerse",
                # Fixed words only: the address was typed by a visitor, so nothing a visitor
                # typed goes into an email we send to it.
                message=("Hello,\n\nThanks for asking to bring CampusVerse to your campus. "
                         "We'll look at your request and email you soon.\n\nIf you "
                         "didn't ask for this, you can ignore this email.\n"),
                from_email=None, recipient_list=[contact_email], fail_silently=True,
            )
        if owners:
            who = ", ".join(filter(None, [req.contact_role, contact_email, req.contact_phone]))
            where = f", {req.city}" if req.city else ""
            send_mail(
                subject=f"New campus request: {college_name}",
                message=(f"{contact_name} ({who}) asks to bring CampusVerse to "
                         f"{college_name}{where}.\n\n{req.message}\n\n"
                         "Review it in the Platform console."),
                from_email=None, recipient_list=owners, fail_silently=True,
            )

    transaction.on_commit(tell)
    return req


def requests_list(owner):
    from .models import CollegeRequest

    require_owner(owner)
    return list(CollegeRequest.objects.select_related("decided_by", "institution"))


@transaction.atomic
def approve_request(owner, req, *, name: str, short_name: str, timezone_name: str,
                    email_domains: list[str], admin_email: str, admin_first_name: str,
                    admin_last_name: str = "", roll_numbers: str | None = None) -> Institution:
    """Creates the college (with the details as the owner settled them) and invites its first
    admin, usually the person who asked."""
    from .models import CollegeRequest

    require_owner(owner)
    if req.status != CollegeRequest.Status.WAITING:
        raise ValidationError("This request was already answered.")
    institution = add_college(owner, name=name, short_name=short_name,
                              timezone_name=timezone_name, email_domains=email_domains,
                              admin_email=admin_email, admin_first_name=admin_first_name,
                              admin_last_name=admin_last_name, roll_numbers=roll_numbers)
    req.status = CollegeRequest.Status.APPROVED
    req.decided_by, req.decided_at, req.institution = owner, timezone.now(), institution
    req.save(update_fields=["status", "decided_by", "decided_at", "institution"])
    audit.record(actor=owner, action="platform.request_approved", target=req,
                 changes={"college": req.college_name, "contact": req.contact_email,
                          "institution": institution.pk})
    return institution


@transaction.atomic
def decline_request(owner, req, reason: str = "") -> None:
    from django.core.mail import send_mail

    from .models import CollegeRequest

    require_owner(owner)
    if req.status != CollegeRequest.Status.WAITING:
        raise ValidationError("This request was already answered.")
    req.status = CollegeRequest.Status.DECLINED
    req.decided_by, req.decided_at = owner, timezone.now()
    req.decline_reason = reason.strip()[:300]
    req.save(update_fields=["status", "decided_by", "decided_at", "decline_reason"])
    audit.record(actor=owner, action="platform.request_declined", target=req,
                 changes={"college": req.college_name, "contact": req.contact_email,
                          "reason": req.decline_reason})
    body = (f"Hi {req.contact_name},\n\nThank you for your interest in CampusVerse for "
            f"{req.college_name}. We can't set it up for your campus right now.")
    if req.decline_reason:
        body += f"\n\n{req.decline_reason}"
    body += "\n\nYou're welcome to ask again later.\n"
    transaction.on_commit(lambda: send_mail(
        subject=f"Your CampusVerse request for {req.college_name}", message=body,
        from_email=None, recipient_list=[req.contact_email], fail_silently=True))


# Usage and limits ----------------------------------------------------------------------------


def usage(owner, institution: Institution) -> dict:
    """How much a college uses CampusVerse: who signs in, what they do in the last 30 days, and
    the files it stores. For the platform owner (plans and pricing later)."""
    from datetime import timedelta

    from django.db.models import Sum

    from apps.assignments.models import Submission
    from apps.attendance.models import AttendanceSession
    from apps.chat.models import Message
    from apps.core.models import StoredFile
    from apps.feed.models import Post
    from apps.notices.models import Notice

    require_owner(owner)
    now = timezone.now()
    week, month = now - timedelta(days=7), now - timedelta(days=30)
    people = User.objects.filter(institution=institution, is_active=True)
    recent = {"institution": institution, "created_at__gte": month}
    return {
        "students": people.filter(kind=User.Kind.STUDENT).count(),
        "teachers": people.filter(kind=User.Kind.TEACHER).count(),
        "staff": people.filter(kind=User.Kind.STAFF).count(),
        "student_limit": institution.student_limit,
        "signed_in_7_days": people.filter(last_login__gte=week).count(),
        "signed_in_30_days": people.filter(last_login__gte=month).count(),
        "never_signed_in": people.filter(last_login__isnull=True).count(),
        "messages_30_days": Message.objects.filter(**recent, deleted_at__isnull=True).count(),
        "notices_30_days": Notice.objects.filter(**recent).count(),
        "posts_30_days": Post.objects.filter(**recent).count(),
        "submissions_30_days": Submission.objects.filter(**recent).count(),
        "attendance_30_days": AttendanceSession.objects.filter(**recent).count(),
        "files": StoredFile.objects.filter(institution=institution).count(),
        "storage_bytes": StoredFile.objects.filter(institution=institution)
        .aggregate(n=Sum("size"))["n"] or 0,
    }


def check_student_room(institution_id: int, adding: int = 1) -> None:
    """Refuses more students than the college's limit allows (a plan set by the platform owner).
    Counts active students; nobody already in is affected."""
    limit = Institution.objects.filter(pk=institution_id).values_list("student_limit",
                                                                      flat=True).first()
    if limit is None:
        return
    have = User.objects.filter(institution_id=institution_id, kind=User.Kind.STUDENT,
                               is_active=True).count()
    if have + adding > limit:
        room = max(0, limit - have)
        raise ValidationError(
            f"Your campus's plan allows {limit} students and {have} are in "
            f"({room} more can be added). Ask CampusVerse to raise the limit.")


@transaction.atomic
def set_student_limit(owner, institution: Institution, limit: int | None) -> Institution:
    require_owner(owner)
    if limit is not None and not 0 < limit <= 1_000_000:
        raise ValidationError("Enter a limit of at least 1, or leave it empty for none.")
    if institution.student_limit != limit:
        audit.record(actor=owner, action="platform.student_limit", target=institution,
                     changes={"student_limit": [institution.student_limit, limit]})
        institution.student_limit = limit
        institution.save(update_fields=["student_limit", "updated_at"])
    return institution


# Recovering a college's admin -------------------------------------------------------------------


def _college_admin(institution: Institution, user_id: int) -> User:
    admin = User.objects.filter(
        pk=user_id, institution=institution, roles__role=RoleAssignment.Role.INSTITUTION_ADMIN,
        roles__institution=institution,
    ).first()
    if admin is None:
        raise ValidationError("That person isn't one of this college's admins.")
    return admin


@transaction.atomic
def help_admin(owner, institution: Institution, user_id: int, action: str) -> User:
    """When a college can't get into its own CampusVerse: resend an admin's invite (a new link
    to set a password), or reactivate an admin who was deactivated."""
    from .people import send_invite

    require_owner(owner)
    admin = _college_admin(institution, user_id)
    if action == "reactivate":
        if not admin.is_active:
            admin.is_active = True
            admin.save(update_fields=["is_active"])
    elif action == "resend":
        if not admin.is_active:
            raise ValidationError("Reactivate this admin first.")
        transaction.on_commit(lambda: send_invite(admin, owner))
    else:
        raise ValidationError("Unknown action.")
    audit.record(actor=owner, action=f"platform.admin_{action}", target=institution,
                 changes={"admin": admin.email})
    return admin


# Platform owners with no college ---------------------------------------------------------------


@transaction.atomic
def add_owner(*, email: str, first_name: str, last_name: str = "") -> User:
    """A platform owner who belongs to no college: they sign in to the platform area only. Made
    from the server (manage.py add_platform_owner), never from a web page. The account sets its
    own password from the emailed link."""
    from django.core.mail import send_mail

    from .people import invite_link

    email = (email or "").strip().lower()
    try:
        validate_email(email)
    except ValidationError:
        raise ValidationError("Enter the owner's email address.") from None
    if not first_name.strip():
        raise ValidationError("Enter the owner's first name.")
    if User.objects.filter(email__iexact=email).exists():
        raise ValidationError(f"{email} already has a CampusVerse account. Use another email.")
    # A superuser is a platform owner (is_platform_owner). Not staff: no Django admin.
    user = User.objects.create_user(email=email, first_name=first_name.strip(),
                                    last_name=last_name.strip(), kind=User.Kind.STAFF,
                                    institution=None, is_superuser=True)
    user.set_unusable_password()
    user.save(update_fields=["password"])
    EmailAddress.objects.create(user=user, email=email, verified=True, primary=True)
    audit.record(actor=None, action="platform.owner_added", target=user,
                 changes={"owner": email})
    link = invite_link(user)
    transaction.on_commit(lambda: send_mail(
        subject="You run CampusVerse: set your password",
        message=(f"Hi {user.first_name},\n\nYou were added as a CampusVerse platform owner: you "
                 "add campuses, answer their requests and keep their limits.\n\n"
                 f"Set your password to get started:\n{link}\n\n"
                 "This link works once and expires in a few days. Then sign in at "
                 "/platform/sign-in."),
        from_email=None, recipient_list=[email], fail_silently=True))
    return user
