"""A teacher marks themselves on leave for a day or a few. Every class they teach those days shows
as cancelled ("Teacher on leave") on everyone's timetable (apps.scheduling.services.expand),
reminders aren't sent, and the students of each class get an important notice. Taking the leave
back brings the classes back and withdraws the notice."""

from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from django.core.exceptions import PermissionDenied, ValidationError
from django.db import transaction

from apps.academic.models import Section
from apps.core.models import AudienceScope
from apps.enrollment.models import TeacherAssignment
from apps.governance import audit

from .models import ClassMeeting, TeacherLeave


def when(leave: TeacherLeave) -> str:
    if leave.starts_on == leave.ends_on:
        return f"{leave.starts_on:%a %d %b}"
    return f"{leave.starts_on:%a %d %b} to {leave.ends_on:%a %d %b}"


def note(leave: TeacherLeave) -> str:
    """What a cancelled class says on the timetable."""
    return f"Teacher on leave: {leave.reason}" if leave.reason else "Teacher on leave"


def can_add(user) -> bool:
    """Anyone who teaches a class may mark leave."""
    return user.institution_id is not None and TeacherAssignment.objects.filter(
        teacher=user, section__institution_id=user.institution_id).exists()


def _sections(user, starts_on: date, ends_on: date) -> list[Section]:
    """The classes this person teaches whose term overlaps those days."""
    return list(Section.objects.filter(
        institution_id=user.institution_id, teacher_assignments__teacher=user,
        offering__term__starts_on__lte=ends_on, offering__term__ends_on__gte=starts_on,
    ).select_related("offering__course", "offering__term").distinct())


def affected(user, starts_on: date, ends_on: date) -> list[tuple[Section, int]]:
    """Each of their classes that meets on those days, with how many times it would have."""
    result = []
    for section in _sections(user, starts_on, ends_on):
        term = section.offering.term
        weekdays = list(ClassMeeting.objects.filter(section=section)
                        .values_list("weekday", flat=True))
        first, last = max(starts_on, term.starts_on), min(ends_on, term.ends_on)
        n = sum(1 for i in range((last - first).days + 1)
                for wd in weekdays if (first + timedelta(days=i)).weekday() == wd)
        if n:
            result.append((section, n))
    return result


def _today(user) -> date:
    return datetime.now(ZoneInfo(user.institution.timezone)).date()


def mine(user) -> list[TeacherLeave]:
    """Their leave from a week ago on, soonest first."""
    since = _today(user) - timedelta(days=7)
    return list(TeacherLeave.objects.filter(teacher=user, ends_on__gte=since))


@transaction.atomic
def add(user, *, starts_on: date, ends_on: date, reason: str = "") -> tuple[TeacherLeave, int]:
    """Mark the leave and cancel the classes; returns it and how many classes were cancelled."""
    if not can_add(user):
        raise PermissionDenied("Only teachers can mark leave.")
    reason = (reason or "").strip()
    if len(reason) > 120:
        raise ValidationError("Keep the reason under 120 characters.")
    if ends_on < starts_on:
        raise ValidationError("The last day can't be before the first.")
    if (ends_on - starts_on).days > 60:
        raise ValidationError("Mark at most two months at a time.")
    if ends_on < _today(user):
        raise ValidationError("That leave is already over.")
    if TeacherLeave.objects.filter(teacher=user, starts_on__lte=ends_on,
                                   ends_on__gte=starts_on).exists():
        raise ValidationError("You're already on leave for some of those days. Remove that "
                              "leave first to change it.")

    classes = affected(user, starts_on, ends_on)
    leave = TeacherLeave.objects.create(institution_id=user.institution_id, teacher=user,
                                        starts_on=starts_on, ends_on=ends_on, reason=reason)
    if classes:
        leave.notice = _tell(user, leave, [s for s, _ in classes])
        leave.save(update_fields=["notice"])
    count = sum(n for _, n in classes)
    audit.record(actor=user, action="schedule.leave_added", target=leave,
                 changes={"from": str(starts_on), "to": str(ends_on), "reason": reason,
                          "classes": count})
    return leave, count


def _tell(user, leave: TeacherLeave, sections: list[Section]):
    from apps.notices.models import Notice
    from apps.notices.services import publish_notice

    name = user.get_full_name() or str(user)
    subjects = sorted({f"{s.offering.course.title} ({s.code})" for s in sections})
    why = f" ({leave.reason.rstrip('.')})" if leave.reason else ""
    return publish_notice(
        author=user,
        notice=Notice(
            title=f"{name} is on leave: classes cancelled {when(leave)}"[:200],
            body=(f"{name} is on leave{why}, so these classes won't take place on "
                  f"{when(leave)}: {', '.join(subjects)}. They're marked cancelled on your "
                  f"timetable."),
            priority=Notice.Priority.IMPORTANT),
        targets=[(AudienceScope.SECTION.value, s.pk) for s in sections],
    )


@transaction.atomic
def remove(user, leave: TeacherLeave) -> None:
    """Back after all: the classes are on again and the notice is withdrawn."""
    if leave.teacher_id != user.pk:
        raise PermissionDenied("You can only remove your own leave.")
    if leave.notice_id:
        leave.notice.delete()
    audit.record(actor=user, action="schedule.leave_removed", target=leave,
                 changes={"from": str(leave.starts_on), "to": str(leave.ends_on)})
    leave.delete()


def covering(leaves, day: date, teacher_ids) -> TeacherLeave | None:
    """The leave, among these, that takes a class with these teachers off that day."""
    return next((lv for lv in leaves if lv.teacher_id in teacher_ids
                 and lv.starts_on <= day <= lv.ends_on), None)


def leave_for(meeting: ClassMeeting, day: date) -> TeacherLeave | None:
    teachers = set(TeacherAssignment.objects.filter(section_id=meeting.section_id)
                   .values_list("teacher_id", flat=True))
    return TeacherLeave.objects.filter(teacher_id__in=teachers, starts_on__lte=day,
                                       ends_on__gte=day).first()
