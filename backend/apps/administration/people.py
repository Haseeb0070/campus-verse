"""People management for institution admins: invites, (de)activation and scoped roles.
Every change is audit-logged (SRS 9.5)."""

from datetime import date

from allauth.account.forms import default_token_generator
from allauth.account.models import EmailAddress
from allauth.account.utils import user_pk_to_url_str
from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.exceptions import PermissionDenied, ValidationError
from django.core.mail import send_mail
from django.core.validators import validate_email
from django.db import transaction

from apps.academic.models import Department
from apps.governance import audit
from apps.identity.models import RoleAssignment
from apps.identity.roles import is_institution_admin

User = get_user_model()


def require_admin(user) -> None:
    if not is_institution_admin(user):
        raise PermissionDenied("Only institution admins can do this.")


def _same_institution(admin, person) -> None:
    if person.institution_id != admin.institution_id:
        raise PermissionDenied("That person isn't in your institution.")


def invite_link(user) -> str:
    """A set-your-password link using allauth's own reset key: it expires
    (PASSWORD_RESET_TIMEOUT) and stops working once the password is set."""
    key = f"{user_pk_to_url_str(user)}-{default_token_generator.make_token(user)}"
    return f"{settings.FRONTEND_URL}/account/password/reset/{key}"


def send_invite(user, invited_by) -> None:
    institution = user.institution.name
    send_mail(
        subject=f"You're invited to CampusVerse at {institution}",
        message=(
            f"Hi {user.first_name or 'there'},\n\n"
            f"{invited_by.get_full_name() or invited_by.email} added you to CampusVerse, "
            f"{institution}'s place for classes, notices, chat and coursework.\n\n"
            f"Set your password to get started:\n{invite_link(user)}\n\n"
            "This link works once and expires in a few days. If it has expired, ask your "
            "admin to resend the invite."
        ),
        from_email=None,
        recipient_list=[user.email],
    )


def kind_changed(actor, person, old: str, new: str) -> None:
    """Someone stops being a teacher, or a student: what came with the old kind goes. A former
    teacher loses their subjects (so they can't mark attendance or grade); a former student
    leaves their sections and subjects (history kept) and their CR/GR role."""
    from apps.academic.models import CohortMember
    from apps.classreps.models import ClassRep
    from apps.core.audience import invalidate_contexts
    from apps.enrollment.models import SectionEnrollment, TeacherAssignment

    if old == new:
        return
    changes = {}
    if new == User.Kind.STUDENT:
        n, _ = TeacherAssignment.objects.filter(teacher=person).delete()
        changes["subjects_taught_removed"] = n
    if old == User.Kind.STUDENT:
        changes["subjects_left"] = SectionEnrollment.objects.filter(
            student=person, status=SectionEnrollment.Status.ACTIVE,
        ).update(status=SectionEnrollment.Status.DROPPED)
        CohortMember.objects.filter(student=person, status=CohortMember.Status.ACTIVE).update(
            status=CohortMember.Status.LEFT)
        ClassRep.objects.filter(student=person).delete()
    invalidate_contexts([person.pk])
    audit.record(actor=actor, action="person.kind_changed", target=person,
                 changes={"kind": [old, new], **changes})


def _last_admin_guard(person) -> None:
    """A college always keeps at least one active admin (locks the admins' rows, so two admins
    removing each other at the same moment can't both succeed)."""
    admins = list(RoleAssignment.objects.select_for_update().filter(
        institution_id=person.institution_id, role=RoleAssignment.Role.INSTITUTION_ADMIN,
        user__is_active=True,
    ).values_list("user_id", flat=True))
    if person.pk in admins and len(set(admins) - {person.pk}) == 0:
        raise ValidationError("Every college needs at least one active admin. Make someone else "
                              "an admin first.")


def _guard_owner(admin, person) -> None:
    """Nobody but the platform owner can reset, edit, deactivate or take roles from the platform
    owner's account: a college admin who could would get every college."""
    from apps.identity.roles import is_platform_owner

    if is_platform_owner(person) and person.pk != admin.pk and not is_platform_owner(admin):
        raise PermissionDenied("Only the CampusVerse platform owner can change this account.")


# Said when an email belongs to an account outside the admin's own college: an admin must not
# learn who has accounts at other colleges.
EMAIL_UNUSABLE = "That email can't be used. Use a different address."


def _email_taken(admin, email: str, *, mine: str, exclude=None) -> None:
    """Refuse an email someone already has: `mine` when they're at the admin's own college,
    and a message that says nothing more when they're not."""
    taken = User.objects.filter(email__iexact=email)
    if exclude is not None:
        taken = taken.exclude(pk=exclude.pk)
    holder = taken.only("institution_id").first()
    if holder is None:
        return
    if holder.institution_id == admin.institution_id:
        raise ValidationError(mine)
    raise ValidationError(EMAIL_UNUSABLE)


def _not_owner_email(admin, email: str) -> None:
    """The addresses that make someone platform owner can't be given out by a college admin."""
    from django.conf import settings

    from apps.identity.roles import is_platform_owner

    owners = {e.strip().lower() for e in settings.CAMPUSVERSE_PLATFORM_OWNERS}
    if email.lower() in owners and not is_platform_owner(admin):
        raise ValidationError("This email can't be used.")


def _clean_roll(institution_id: int, college_roll: str, person=None) -> str:
    """A college roll number: short, and nobody else's at the college."""
    roll = (college_roll or "").strip()
    if len(roll) > 16:
        raise ValidationError("A college roll number is at most 16 characters.")
    others = User.objects.filter(institution_id=institution_id, college_roll__iexact=roll,
                                 is_active=True)
    if person is not None:
        others = others.exclude(pk=person.pk)
    if roll and others.exists():
        raise ValidationError(f"College roll {roll} already belongs to {others.first().email}.")
    return roll


def _one_number(institution_id: int) -> bool:
    from apps.academic.models import Institution
    from apps.academic.rolls import one_number

    return one_number(Institution.objects.filter(pk=institution_id).first())


def _clean_id(institution_id: int, external_id: str, person=None) -> str:
    ext = (external_id or "").strip()
    others = User.objects.filter(institution_id=institution_id, external_id=ext)
    if person is not None:
        others = others.exclude(pk=person.pk)
    if ext and others.exists():
        which = "roll number" if _one_number(institution_id) else "university roll number"
        raise ValidationError(f"Someone else already has that {which}.")
    return ext


@transaction.atomic
def invite(admin, *, email: str, first_name: str, last_name: str, kind: str,
           external_id: str = "", college_roll: str = ""):
    require_admin(admin)
    email = (email or "").strip().lower()
    try:
        validate_email(email)
    except ValidationError:
        raise ValidationError("Enter a valid email address.") from None
    if kind not in User.Kind.values:
        raise ValidationError("Choose student, teacher or staff.")
    _email_taken(admin, email, mine="Someone with that email already has an account.")
    _not_owner_email(admin, email)
    if kind == User.Kind.STUDENT:
        from .platform import check_student_room

        check_student_room(admin.institution_id)
    first_name, last_name = first_name.strip(), last_name.strip()
    if not first_name:
        raise ValidationError("Enter a first name.")
    external_id = _clean_id(admin.institution_id, external_id)
    college_roll = ("" if _one_number(admin.institution_id)
                    else _clean_roll(admin.institution_id, college_roll))

    # The kind only describes the person; it never grants admin or teaching rights by itself.
    user = User.objects.create_user(
        email=email, first_name=first_name, last_name=last_name, kind=kind,
        institution_id=admin.institution_id, external_id=external_id, college_roll=college_roll,
    )
    user.set_unusable_password()
    user.save(update_fields=["password"])
    # The admin vouches for the address and the reset link proves the person controls it.
    EmailAddress.objects.create(user=user, email=email, verified=True, primary=True)
    audit.record(actor=admin, action="person.invited", target=user,
                 changes={"email": email, "kind": kind})
    transaction.on_commit(lambda: send_invite(user, admin))
    return user


def resend_invite(admin, person) -> None:
    require_admin(admin)
    _guard_owner(admin, person)
    _same_institution(admin, person)
    if person.has_usable_password():
        raise ValidationError("This person has already set a password.")
    send_invite(person, admin)
    audit.record(actor=admin, action="person.invite_resent", target=person)


@transaction.atomic
def set_active(admin, person, active: bool) -> None:
    require_admin(admin)
    _guard_owner(admin, person)
    if active and not person.is_active and person.kind == User.Kind.STUDENT:
        from .platform import check_student_room

        check_student_room(person.institution_id)
    _same_institution(admin, person)
    if person.pk == admin.pk and not active:
        raise ValidationError("You can't deactivate your own account.")
    if not active:
        _last_admin_guard(person)
    if person.is_active != active:
        person.is_active = active
        person.save(update_fields=["is_active"])
        # Ends their sessions on the next request: Django rejects inactive users.
        audit.record(actor=admin, action="person.activated" if active else "person.deactivated",
                     target=person)
        if not active:
            from apps.classreps.models import ClassRep
            from apps.core.audience import invalidate_contexts

            # A CR/GR who leaves gives up the role, so the class can choose another.
            ClassRep.objects.filter(student=person, term__ends_on__gte=date.today()).delete()
            invalidate_contexts([person.pk])
        else:
            # Back with a roll number someone else took meanwhile? Refuse: rolls stay unique.
            _clean_roll(person.institution_id, person.college_roll, person)


@transaction.atomic
def grant_role(admin, person, *, role: str, department_id: int | None = None):
    require_admin(admin)
    _same_institution(admin, person)
    Role = RoleAssignment.Role
    if role not in Role.values:
        raise ValidationError("Unknown role.")
    department = None
    if role == Role.DEPARTMENT_COORDINATOR:
        department = Department.objects.filter(
            pk=department_id, institution_id=admin.institution_id
        ).first()
        if department is None:
            raise ValidationError("Choose the department they coordinate.")
    exists = RoleAssignment.objects.filter(user=person, role=role, department=department)
    if exists.exists():
        raise ValidationError("They already have that role.")
    assignment = RoleAssignment.objects.create(
        institution_id=admin.institution_id, user=person, role=role, department=department,
        granted_by=admin,
    )
    audit.record(actor=admin, action="role.granted", target=person,
                 changes={"role": role, "department": department_id})
    return assignment


@transaction.atomic
def revoke_role(admin, assignment: RoleAssignment) -> None:
    require_admin(admin)
    _guard_owner(admin, assignment.user)
    _same_institution(admin, assignment.user)
    if (
        assignment.user_id == admin.pk
        and assignment.role == RoleAssignment.Role.INSTITUTION_ADMIN
    ):
        raise ValidationError("You can't remove your own admin role. Ask another admin.")
    if assignment.role == RoleAssignment.Role.INSTITUTION_ADMIN:
        _last_admin_guard(assignment.user)
    audit.record(actor=admin, action="role.revoked", target=assignment.user,
                 changes={"role": assignment.role, "department": assignment.department_id})
    assignment.delete()


@transaction.atomic
def update_person(admin, person, *, first_name: str, last_name: str, email: str, kind: str,
                  external_id: str = "", college_roll: str | None = None) -> None:
    """Fix someone's details: names, email, student/teacher/staff and their ID in the college's
    own records (a roll number)."""
    require_admin(admin)
    _guard_owner(admin, person)
    _same_institution(admin, person)
    email = email.strip().lower()
    try:
        validate_email(email)
    except ValidationError:
        raise ValidationError("Enter a valid email address.") from None
    _email_taken(admin, email, mine="Someone else already has that email.", exclude=person)
    if email != person.email.lower():
        _not_owner_email(admin, email)
    if kind not in User.Kind.values:
        raise ValidationError("Choose student, teacher or staff.")
    first_name, last_name, external_id = first_name.strip(), last_name.strip(), external_id.strip()
    if not first_name:
        raise ValidationError("Enter a first name.")
    external_id = _clean_id(person.institution_id, external_id, person)
    if college_roll is None or _one_number(person.institution_id):
        # Not sent (older apps), or hidden at a college with one roll number: kept as it is.
        college_roll = person.college_roll
    college_roll = _clean_roll(person.institution_id, college_roll, person)

    if kind == User.Kind.STUDENT and person.kind != User.Kind.STUDENT and person.is_active:
        from .platform import check_student_room

        check_student_room(person.institution_id)
    before = {"first_name": person.first_name, "last_name": person.last_name,
              "email": person.email, "kind": person.kind, "external_id": person.external_id,
              "college_roll": person.college_roll}
    after = {"first_name": first_name, "last_name": last_name, "email": email, "kind": kind,
             "external_id": external_id, "college_roll": college_roll}
    changed = {k: [before[k], v] for k, v in after.items() if before[k] != v}
    if not changed:
        return
    for k, v in after.items():
        setattr(person, k, v)
    person.save(update_fields=list(after))
    if "kind" in changed:
        kind_changed(admin, person, changed["kind"][0], changed["kind"][1])
    if "email" in changed:
        # Sign-in uses the new address from now on; the admin vouches for it.
        EmailAddress.objects.filter(user=person).delete()
        EmailAddress.objects.create(user=person, email=email, verified=True, primary=True)
    audit.record(actor=admin, action="person.updated", target=person, changes=changed)


def password_reset_link(admin, person) -> str:
    """A link that lets this person choose a new password, emailed to them and handed to the admin
    (to pass on in person while email isn't set up). It works once and expires."""
    require_admin(admin)
    _guard_owner(admin, person)
    _same_institution(admin, person)
    if not person.is_active:
        raise ValidationError("Reactivate this person first.")
    link = invite_link(person)
    send_mail(
        subject="Reset your CampusVerse password",
        message=(
            f"Hi {person.first_name or 'there'},\n\n"
            f"{admin.get_full_name() or admin.email} sent you a link to choose a new password:\n"
            f"{link}\n\nIt works once and expires in a few days."
        ),
        from_email=None,
        recipient_list=[person.email],
    )
    audit.record(actor=admin, action="person.password_reset_sent", target=person)
    return link


@transaction.atomic
def reset_two_step(admin, person) -> int:
    """Turns off two-step sign-in for someone who lost their phone and recovery codes. They sign
    in with their password and can set it up again."""
    from allauth.mfa.models import Authenticator

    require_admin(admin)
    _guard_owner(admin, person)
    _same_institution(admin, person)
    removed, _ = Authenticator.objects.filter(user=person).delete()
    if removed:
        audit.record(actor=admin, action="person.two_step_reset", target=person)
    return removed
