"""Days with no classes: exams, holidays, events. College admins set them for the whole college,
one department or some classes; a department coordinator for their own department, or classes in
it. Classes those days show as off (apps.scheduling.services.expand), and everyone affected gets
an important notice, withdrawn again if the days are removed."""

from datetime import date, timedelta
from zoneinfo import ZoneInfo

from django.core.exceptions import PermissionDenied, ValidationError
from django.db import transaction
from django.db.models import Q

from apps.academic.models import Cohort, Department, Section
from apps.core.models import AudienceScope
from apps.governance import audit
from apps.identity.roles import coordinated_department_ids, is_institution_admin

from .models import NoClassDay


def when(off: NoClassDay) -> str:
    if off.starts_on == off.ends_on:
        return f"{off.starts_on:%a %d %b}"
    return f"{off.starts_on:%a %d %b} to {off.ends_on:%a %d %b}"


def campus_today(user) -> date:
    from django.utils import timezone

    return timezone.now().astimezone(ZoneInfo(user.institution.timezone)).date()


def _departments(user) -> set[int] | None:
    """None: an admin (every department and the whole college). Else the departments they
    coordinate; nobody else may set days off."""
    if is_institution_admin(user):
        return None
    mine = coordinated_department_ids(user)
    if not mine:
        raise PermissionDenied("Only admins and department coordinators can set days off.")
    return mine


def options(user) -> dict:
    """What this person may set days off for."""
    mine = _departments(user)
    departments = Department.objects.filter(institution_id=user.institution_id)
    cohorts = (Cohort.objects.filter(institution_id=user.institution_id,
                                     status=Cohort.Status.ACTIVE)
               .select_related("program"))
    if mine is not None:
        departments = departments.filter(pk__in=mine)
        cohorts = cohorts.filter(program__department_id__in=mine)
    return {
        "whole_college": mine is None,
        "departments": [{"id": d.pk, "name": d.name} for d in departments.order_by("name")],
        "classes": sorted(({"id": c.pk, "label": c.label,
                            "department_id": c.program.department_id if c.program_id else None}
                           for c in cohorts), key=lambda c: c["label"]),
    }


def can_remove(user, off: NoClassDay) -> bool:
    mine = _departments(user) if (is_institution_admin(user)
                                  or coordinated_department_ids(user)) else set()
    return mine is None or (off.department_id is not None and off.department_id in mine)


def upcoming(user) -> list[NoClassDay]:
    """From a month ago on, soonest first: all of them for an admin; for a coordinator, their
    departments' and the whole college's."""
    mine = _departments(user)
    since = campus_today(user) - timedelta(days=30)
    qs = NoClassDay.objects.filter(institution_id=user.institution_id, ends_on__gte=since)
    if mine is not None:
        qs = qs.filter(Q(department_id__in=mine) | Q(department__isnull=True, cohorts__isnull=True))
    return list(qs.distinct().prefetch_related("cohorts")
                .select_related("created_by", "department"))


@transaction.atomic
def add(user, *, starts_on: date, ends_on: date, reason: str, department_id: int | None = None,
        cohort_ids: list[int] | None = None, notify: bool = True) -> NoClassDay:
    mine = _departments(user)
    cohort_ids = list(dict.fromkeys(cohort_ids or []))
    reason = reason.strip()
    if not reason:
        raise ValidationError("Say why there are no classes (e.g. Mid-term exams).")
    if len(reason) > 120:
        raise ValidationError("Keep the reason under 120 characters.")
    if ends_on < starts_on:
        raise ValidationError("The last day can't be before the first.")
    if (ends_on - starts_on).days > 92:
        raise ValidationError("Set at most three months at a time.")

    department = None
    if department_id is not None:
        department = Department.objects.filter(pk=department_id,
                                               institution_id=user.institution_id).first()
        if department is None:
            raise ValidationError("Choose a department of your college.")
    cohorts = list(Cohort.objects.filter(pk__in=cohort_ids, institution_id=user.institution_id)
                   .select_related("program"))
    if len(cohorts) != len(cohort_ids):
        raise ValidationError("Choose classes from your college.")

    if mine is not None:
        # A coordinator: their own department, or classes in it. Never the whole college.
        if not cohorts and department is None:
            if len(mine) != 1:
                raise ValidationError("Choose which of your departments.")
            department = Department.objects.get(pk=next(iter(mine)))
        if department is not None and department.pk not in mine:
            raise PermissionDenied("You can only set days off for your own department.")
        outside = [c for c in cohorts if not c.program_id or c.program.department_id not in mine]
        if outside:
            raise PermissionDenied(f"{outside[0].label} isn't in your department.")
        if cohorts and department is None:
            department = cohorts[0].program.department
    elif cohorts:
        department = None  # an admin's chosen classes, wherever they are

    same = NoClassDay.objects.filter(institution_id=user.institution_id, starts_on=starts_on,
                                     ends_on=ends_on, department=department)
    for other in same.prefetch_related("cohorts"):
        if {c.pk for c in other.cohorts.all()} == {c.pk for c in cohorts}:
            raise ValidationError("These days off are already set.")
    off = NoClassDay.objects.create(institution_id=user.institution_id, starts_on=starts_on,
                                    ends_on=ends_on, reason=reason, department=department,
                                    created_by=user)
    off.cohorts.set(cohorts)
    # Days already over are recorded (their registers stop counting) without telling anyone.
    if notify and ends_on >= campus_today(user):
        off.notice = _tell(user, off, cohorts)
        off.save(update_fields=["notice"])
    from apps.classreps.services import close_for_day_off

    close_for_day_off(off)
    audit.record(actor=user, action="timetable.days_off_added", target=off,
                 changes={"from": str(starts_on), "to": str(ends_on), "reason": reason,
                          "for": [c.code for c in cohorts] or (department.name if department
                                                               else "whole college")})
    return off


def _targets(user, off: NoClassDay, cohorts):
    if cohorts:
        sections = Section.objects.filter(cohort__in=cohorts,
                                          offering__term__ends_on__gte=off.starts_on,
                                          offering__term__starts_on__lte=off.ends_on)
        return [(AudienceScope.SECTION.value, s.pk) for s in sections]
    if off.department_id:
        return [(AudienceScope.DEPARTMENT.value, off.department_id)]
    return [(AudienceScope.INSTITUTION.value, user.institution_id)]


def _tell(user, off: NoClassDay, cohorts):
    from apps.notices.models import Notice
    from apps.notices.services import publish_notice

    if cohorts:
        sections = Section.objects.filter(cohort__in=cohorts,
                                          offering__term__ends_on__gte=off.starts_on,
                                          offering__term__starts_on__lte=off.ends_on)
        targets = [(AudienceScope.SECTION.value, s.pk) for s in sections]
        if not targets:
            return None
    elif off.department_id:
        targets = [(AudienceScope.DEPARTMENT.value, off.department_id)]
    else:
        targets = [(AudienceScope.INSTITUTION.value, user.institution_id)]
    return publish_notice(
        author=user,
        notice=Notice(title=f"No classes on {when(off)}"[:200],
                      body=f"{off.reason}. Classes are off on your timetable for these days.",
                      priority=Notice.Priority.IMPORTANT),
        targets=targets,
    )


@transaction.atomic
def remove(user, off: NoClassDay) -> None:
    """Classes are on again; the notice about the days off is withdrawn."""
    if not can_remove(user, off):
        raise PermissionDenied("Only an admin can remove days off for the whole college or "
                               "another department.")
    told = off.notice_id is not None
    if told:
        off.notice.delete()
    # Whoever was told "no classes" hears that classes are back on (if the days aren't over).
    if told and off.ends_on >= campus_today(user):
        from apps.notices.models import Notice
        from apps.notices.services import publish_notice

        targets = _targets(user, off, list(off.cohorts.all()))
        if targets:
            publish_notice(author=user, targets=targets, notice=Notice(
                title=f"Classes are back on: {when(off)}"[:200],
                body=f"The days off for {off.reason} were removed. Classes run as on the "
                     "timetable.",
                priority=Notice.Priority.IMPORTANT))
    audit.record(actor=user, action="timetable.days_off_removed", target=off,
                 changes={"from": str(off.starts_on), "to": str(off.ends_on),
                          "reason": off.reason})
    off.delete()


def for_calendar(user, start: date, end: date) -> list[NoClassDay]:
    """The days off between start and end that matter to this person: those covering any class
    they're in or teach; for an admin, all of them; for a coordinator, their departments' too."""
    from .services import member_section_ids

    qs = list(NoClassDay.objects.filter(institution_id=user.institution_id, starts_on__lte=end,
                                        ends_on__gte=start)
              .prefetch_related("cohorts").select_related("department"))
    if is_institution_admin(user):
        return qs
    mine = coordinated_department_ids(user)
    sections = list(Section.objects.filter(pk__in=member_section_ids(user))
                    .select_related("offering__course"))
    return [off for off in qs
            if (off.department_id is not None and off.department_id in mine)
            or any(off.applies_to(s.cohort_id, s.offering.course.department_id)
                   for s in sections)]


def can_add(user) -> bool:
    return is_institution_admin(user) or bool(coordinated_department_ids(user))
