"""Editing the weekly timetable by hand (Manage → Timetable): add, change or remove a subject's
weekly class without an import file. Changes are checked for room and teacher clashes against the
rest of the week; the admin can save anyway (the timetable team decides), and every change is
audited and kept in the class's history.

One-off changes to a single day (cancel, move, re-room) stay with the teacher's class changes in
apps.scheduling; this is the regular week.
"""

from datetime import time

from django.core.exceptions import ValidationError
from django.db import transaction

from apps.academic.models import Section
from apps.enrollment.models import TeacherAssignment
from apps.governance import audit
from apps.scheduling.models import ClassMeeting, Room
from apps.scheduling.services import slot_changing, tell_new_slot

from .imports import DAY_LABEL, current_term


class WeeklyClash(Exception):
    def __init__(self, messages: list[str]):
        super().__init__("; ".join(messages))
        self.messages = messages


def scope(user) -> set[int] | None:
    """None: an admin (every department). Else the departments a coordinator runs; anyone else
    may not edit the timetable."""
    from django.core.exceptions import PermissionDenied

    from .structure import department_ids_for

    mine = department_ids_for(user)
    if mine is not None and not mine:
        raise PermissionDenied("Only admins and department coordinators edit the timetable.")
    return mine


def department_of(section: Section):
    """A subject's department, for grouping: its section's program's, else its course's."""
    cohort = section.cohort
    if cohort is not None and cohort.program_id:
        return cohort.program.department
    return section.offering.course.department


def in_scope(sections, mine: set[int] | None):
    """Narrows a Section queryset (or a ClassMeeting one via section__) to a coordinator's."""
    if mine is None:
        return sections
    from django.db.models import Q

    return sections.filter(Q(cohort__program__department_id__in=mine)
                           | Q(cohort__program__isnull=True,
                               offering__course__department_id__in=mine))


def week(user) -> list[ClassMeeting]:
    """Every weekly class of the current term in the person's departments, by day and time."""
    mine = scope(user)
    term = current_term(user.institution_id)
    sections = in_scope(Section.objects.filter(institution_id=user.institution_id,
                                               offering__term=term), mine)
    return list(
        ClassMeeting.objects.filter(section__in=sections)
        .select_related("room", "section__offering__course__department",
                        "section__cohort__program__department", "last_import")
        .order_by("weekday", "starts_at", "section__offering__course__code")
    )


def _room(institution_id: int, mode: str, room: str) -> Room | None:
    if mode == ClassMeeting.Mode.ONLINE:
        return None
    code = (room or "").strip()
    if not code:
        raise ValidationError("Choose the room, or make the class online.")
    if len(code) > 32:
        raise ValidationError("A room name is at most 32 characters.")
    found = Room.objects.filter(institution_id=institution_id, code__iexact=code).first()
    # A room the college doesn't have yet is added, the same as a timetable import does.
    return found or Room.objects.create(institution_id=institution_id, code=code)


def clashes(section: Section, weekday: int, starts: time, ends: time, room: Room | None,
            exclude: int | None = None) -> list[str]:
    """Other weekly classes in the same room, or taught by the same teacher, at an overlapping
    time on that day."""
    teachers = set(TeacherAssignment.objects.filter(section=section)
                   .values_list("teacher_id", flat=True))
    others = (ClassMeeting.objects.filter(
        institution_id=section.institution_id, weekday=weekday,
        section__offering__term_id=section.offering.term_id,
        starts_at__lt=ends, ends_at__gt=starts,
    ).exclude(pk=exclude).select_related("room", "section__offering__course"))
    found = []
    for m in others:
        slot = (f"{m.section.offering.course.code} · {m.section.code} "
                f"({m.starts_at:%H:%M}–{m.ends_at:%H:%M})")
        if room is not None and m.room_id == room.pk:
            found.append(f"{room.code} is already booked on {DAY_LABEL[weekday]} for {slot}.")
        elif teachers and teachers & set(TeacherAssignment.objects.filter(section_id=m.section_id)
                                         .values_list("teacher_id", flat=True)):
            found.append(f"The teacher already teaches {slot} on {DAY_LABEL[weekday]}.")
    return found


def _clean(admin, *, section_id: int, weekday: int, starts_at: time, ends_at: time,
           room: str, kind: str, mode: str) -> dict:
    term = current_term(admin.institution_id)
    section = (in_scope(Section.objects.filter(pk=section_id, institution_id=admin.institution_id,
                                               offering__term=term), scope(admin))
               .select_related("offering__course").first())
    if section is None:
        raise ValidationError("Choose a subject from the current term in your department.")
    if weekday not in range(7):
        raise ValidationError("Choose a day.")
    if ends_at <= starts_at:
        raise ValidationError("The class has to end after it starts.")
    if kind not in ClassMeeting.Kind.values:
        raise ValidationError("Choose lecture, lab or tutorial.")
    if mode not in ClassMeeting.Mode.values:
        raise ValidationError("Choose in person or online.")
    return {"section": section, "weekday": weekday, "starts_at": starts_at, "ends_at": ends_at,
            "kind": kind, "mode": mode,
            "room": _room(admin.institution_id, mode, room)}


def _describe(m: ClassMeeting) -> dict:
    return {"subject": f"{m.section.offering.course.code} · {m.section.code}",
            "day": DAY_LABEL[m.weekday], "start": f"{m.starts_at:%H:%M}",
            "end": f"{m.ends_at:%H:%M}", "room": m.room.code if m.room else "Online",
            "kind": m.kind}


@transaction.atomic
def save(admin, meeting: ClassMeeting | None, *, force: bool = False, **fields) -> ClassMeeting:
    """Adds a weekly class (meeting None) or changes one. Raises WeeklyClash unless force."""
    scope(admin)
    values = _clean(admin, **fields)
    found = clashes(values["section"], values["weekday"], values["starts_at"],
                    values["ends_at"], values["room"], exclude=meeting.pk if meeting else None)
    if found and not force:
        raise WeeklyClash(found)
    before = _describe(meeting) if meeting else None
    moved = False
    if meeting is not None:
        if values["section"].pk != meeting.section_id:
            raise ValidationError("A class can't move to another subject: remove it and add the "
                                  "new subject's class instead.")
        moved = (values["weekday"], values["starts_at"], values["ends_at"]) != (
            meeting.weekday, meeting.starts_at, meeting.ends_at)
        if moved:
            slot_changing(meeting, removed=False, actor=admin)
    if meeting is None:
        meeting = ClassMeeting(institution_id=admin.institution_id)
    for k, v in values.items():
        setattr(meeting, k, v)
    meeting.full_clean(exclude=["online_url", "last_import"])
    meeting.save()  # simple-history keeps the earlier version
    if moved:
        tell_new_slot(meeting, actor=admin)
    after = _describe(meeting)
    audit.record(actor=admin, action="timetable.class_added" if before is None
                 else "timetable.class_changed", target=meeting,
                 changes=after if before is None
                 else {k: [before[k], v] for k, v in after.items() if before[k] != v})
    return meeting


@transaction.atomic
def remove(admin, meeting: ClassMeeting) -> None:
    """Takes a class off the weekly timetable. Attendance already taken for it is kept."""
    mine = scope(admin)
    if not in_scope(Section.objects.filter(pk=meeting.section_id), mine).exists():
        from django.core.exceptions import PermissionDenied

        raise PermissionDenied("That class isn't in your department.")
    audit.record(actor=admin, action="timetable.class_removed", target=meeting,
                 changes=_describe(meeting))
    slot_changing(meeting, removed=True, actor=admin)
    meeting.delete()
