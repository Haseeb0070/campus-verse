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
            raise ValidationError(f"{d} is a public mail service, so it can't mark a college.")
        if d not in cleaned:
            cleaned.append(d)
    others = Institution.objects.exclude(pk=institution.pk if institution else None)
    for other in others:
        taken = set(cleaned) & {x.lower() for x in other.email_domains or []}
        if taken:
            raise ValidationError(f"{sorted(taken)[0]} already belongs to {other.name}.")
    return cleaned


def _clean_details(*, name: str, short_name: str, timezone_name: str) -> dict:
    name, short_name = name.strip(), short_name.strip()
    if not name:
        raise ValidationError("Enter the college's name.")
    if len(name) > 200 or len(short_name) > 32:
        raise ValidationError("That name is too long.")
    if timezone_name not in available_timezones():
        raise ValidationError("Choose a time zone, like Asia/Karachi.")
    return {"name": name, "short_name": short_name, "timezone": timezone_name}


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
        raise ValidationError(f"{email} already has a CampusVerse account (one college per "
                              "account). Use another email for this college's admin.")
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
                admin_first_name: str, admin_last_name: str = "") -> Institution:
    """A new college, empty, with its first admin invited by email to set a password."""
    require_owner(owner)
    details = _clean_details(name=name, short_name=short_name, timezone_name=timezone_name)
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
                   timezone_name: str, email_domains: list[str]) -> Institution:
    require_owner(owner)
    after = _clean_details(name=name, short_name=short_name, timezone_name=timezone_name)
    after["email_domains"] = _clean_domains(email_domains, institution)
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
        raise ValidationError("You can't pause your own college.")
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


PAUSED_MESSAGE = ("CampusVerse is paused for your college right now. Your college's data is "
                  "safe; ask your college office when it will be back.")
