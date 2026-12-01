from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from django.core.exceptions import PermissionDenied, ValidationError
from django.db import transaction
from django.db.models import Prefetch, Q
from django.utils import timezone

from apps.core.audience import can_target, context_keys
from apps.core.models import AudienceScope
from apps.enrollment.models import TeacherAssignment
from apps.governance import audit

from .models import ClassMeeting, NoClassDay, Room, ScheduleChange, TeacherLeave


@dataclass
class Occurrence:
    meeting_id: int
    section_id: int
    section_code: str
    course_code: str
    course_title: str
    color: str
    kind: str
    date: date
    starts_at: datetime
    ends_at: datetime
    room: str
    mode: str
    online_url: str
    teachers: list[str] = field(default_factory=list)
    teacher_ids: list[int] = field(default_factory=list)
    status: str = "scheduled"  # scheduled | cancelled | moved | room_changed | rescheduled
    note: str = ""
    moved_to: datetime | None = None  # on a "moved" occurrence: where it went
    moved_from: date | None = None  # on a "rescheduled" occurrence: its original day
    change_id: int | None = None
    can_manage: bool = False
    rep_role: str | None = None  # "cr" / "gr" when the viewer represents this class
    late_minutes: int = 0  # the teacher said they're running this late
    day_off: bool = False  # the college set no classes that day (note holds the reason)
    on_leave: bool = False  # cancelled because the teacher is on leave (note says so)
    # Where the class came from (FR-SCH-06): "Timetable import" or a sync source's name, and
    # when that import was applied. None for classes entered by hand.
    source: str | None = None
    synced_at: datetime | None = None

    @property
    def is_happening(self) -> bool:
        return self.status not in ("cancelled", "moved")


class ScheduleConflict(ValidationError):
    """The requested slot clashes with another class (room or teacher double-booked)."""


def member_section_ids(user) -> set[int]:
    return {pk for scope, pk in context_keys(user) if scope == AudienceScope.SECTION}


def institution_today(user) -> date:
    return datetime.now(ZoneInfo(user.institution.timezone)).date()


def load_meetings(qs):
    return list(
        qs.select_related("section__offering__course", "section__offering__term", "room",
                          "last_import__source")
        .prefetch_related(
            Prefetch(
                "section__teacher_assignments",
                queryset=TeacherAssignment.objects.select_related("teacher"),
            )
        )
    )


def expand(meetings, start: date, end: date, tz) -> list[Occurrence]:
    """Turn weekly meetings into dated occurrences between start and end, applying one-off
    changes. Moved classes appear twice: marked moved on the original day and as rescheduled
    on the new day."""
    by_id = {m.pk: m for m in meetings}
    changes = list(
        ScheduleChange.objects.filter(meeting_id__in=by_id)
        .filter(Q(date__range=(start, end)) | Q(new_date__range=(start, end)))
        .select_related("new_room")
    )
    change_on = {(c.meeting_id, c.date): c for c in changes}
    days_off = list(
        NoClassDay.objects.filter(institution_id__in={m.institution_id for m in meetings},
                                  starts_on__lte=end, ends_on__gte=start)
        .prefetch_related("cohorts")
    )
    from . import leave as teacher_leave

    leaves = list(TeacherLeave.objects.filter(
        teacher_id__in={a.teacher_id for m in meetings
                        for a in m.section.teacher_assignments.all()},
        starts_on__lte=end, ends_on__gte=start))

    def build(meeting, day, starts, ends, room, status="scheduled", note=""):
        section = meeting.section
        course = section.offering.course
        assignments = section.teacher_assignments.all()
        return Occurrence(
            meeting_id=meeting.pk,
            section_id=section.pk,
            section_code=section.code,
            course_code=course.code,
            course_title=course.title,
            color=course.color,
            kind=meeting.kind,
            date=day,
            starts_at=datetime.combine(day, starts, tzinfo=tz),
            ends_at=datetime.combine(day, ends, tzinfo=tz),
            room=room.code if room else "",
            mode=meeting.mode,
            online_url=meeting.online_url,
            teachers=[str(a.teacher) for a in assignments],
            teacher_ids=[a.teacher_id for a in assignments],
            status=status,
            note=note,
            source=(meeting.last_import.source.name if meeting.last_import.source
                    else "Timetable import") if meeting.last_import else None,
            synced_at=meeting.last_import.applied_at if meeting.last_import else None,
        )

    result = []
    day = start
    while day <= end:
        for meeting in meetings:
            term = meeting.section.offering.term
            if meeting.weekday != day.weekday() or not term.starts_on <= day <= term.ends_on:
                continue
            occ = build(meeting, day, meeting.starts_at, meeting.ends_at, meeting.room)
            change = change_on.get((meeting.pk, day))
            if change is not None:
                occ.status = change.status
                occ.note = change.note
                occ.change_id = change.pk
                if change.status == ScheduleChange.Status.ROOM_CHANGED and change.new_room:
                    occ.room = change.new_room.code
                if change.status == ScheduleChange.Status.MOVED and change.new_date:
                    occ.moved_to = datetime.combine(
                        change.new_date, change.new_starts_at or meeting.starts_at, tzinfo=tz
                    )
            off = next((d for d in days_off if d.institution_id == meeting.institution_id
                        and d.covers(day, meeting.section.cohort_id,
                                     meeting.section.offering.course.department_id)), None)
            if off is not None:
                occ.status, occ.note, occ.day_off, occ.change_id = (
                    "cancelled", f"No classes: {off.reason}", True, None)
            elif occ.status != "moved":
                away = teacher_leave.covering(leaves, day, occ.teacher_ids)
                if away is not None:
                    occ.status, occ.note, occ.on_leave, occ.change_id = (
                        "cancelled", teacher_leave.note(away), True, None)
            result.append(occ)
        day += timedelta(days=1)

    for change in changes:
        if change.status != ScheduleChange.Status.MOVED or change.new_date is None:
            continue
        if not start <= change.new_date <= end:
            continue
        meeting = by_id[change.meeting_id]
        occ = build(
            meeting,
            change.new_date,
            change.new_starts_at or meeting.starts_at,
            change.new_ends_at or meeting.ends_at,
            change.new_room or meeting.room,
            status="rescheduled",
            note=change.note,
        )
        occ.moved_from = change.date
        occ.change_id = change.pk
        away = teacher_leave.covering(leaves, change.new_date, occ.teacher_ids)
        if away is not None:
            occ.status, occ.note, occ.on_leave = "cancelled", teacher_leave.note(away), True
        result.append(occ)

    result.sort(key=lambda o: (o.starts_at, o.course_code))
    return result


def occurrences(user, start: date, days: int) -> list[Occurrence]:
    """Class occurrences for the user's own sections, flagged with whether they may change them."""
    if user.institution_id is None or days < 1:
        return []
    tz = ZoneInfo(user.institution.timezone)
    sections = member_section_ids(user)
    result = expand(
        load_meetings(ClassMeeting.objects.filter(section_id__in=sections)),
        start,
        start + timedelta(days=days - 1),
        tz,
    )
    manageable = {sid for sid in sections if can_target(user, AudienceScope.SECTION, sid)}
    from apps.classreps.services import rep_sections

    reps = rep_sections(user)
    from .models import LateNotice

    late = {(m, d): n for m, d, n in LateNotice.objects.filter(
        meeting__section_id__in=sections, date__gte=start, date__lt=start + timedelta(days=days)
    ).values_list("meeting_id", "date", "minutes")}
    for occ in result:
        occ.can_manage = occ.section_id in manageable
        occ.rep_role = reps.get(occ.section_id)
        occ.late_minutes = late.get((occ.meeting_id, occ.date), 0)
    return result


def next_occurrence(user, now: datetime | None = None, horizon_days: int = 21):
    """The next class that hasn't ended and isn't cancelled or moved away. The horizon covers
    a weekly class whose next meeting is cancelled."""
    if user.institution_id is None:
        return None
    tz = ZoneInfo(user.institution.timezone)
    now = now or datetime.now(tz)
    for occ in occurrences(user, now.astimezone(tz).date(), horizon_days):
        if occ.ends_at > now and occ.is_happening:
            return occ
    return None


def conflicts(
    meeting: ClassMeeting, day: date, starts: time, ends: time, room: Room | None
) -> list[str]:
    """Other classes that would clash with `meeting` running on `day` from starts to ends:
    same room, or a shared teacher, at an overlapping time (SRS FR-SCH-05)."""
    tz = ZoneInfo(meeting.section.offering.term.institution.timezone)
    candidates = ClassMeeting.objects.filter(institution_id=meeting.institution_id).filter(
        Q(weekday=day.weekday())
        | Q(changes__status=ScheduleChange.Status.MOVED, changes__new_date=day)
    ).distinct()
    window_start = datetime.combine(day, starts, tzinfo=tz)
    window_end = datetime.combine(day, ends, tzinfo=tz)
    teachers = set(
        TeacherAssignment.objects.filter(section_id=meeting.section_id).values_list(
            "teacher_id", flat=True
        )
    )
    found = []
    for occ in expand(load_meetings(candidates), day, day, tz):
        if occ.meeting_id == meeting.pk or not occ.is_happening:
            continue
        if not (occ.starts_at < window_end and window_start < occ.ends_at):
            continue
        slot = f"{occ.course_code} · {occ.section_code} ({occ.starts_at:%H:%M}–{occ.ends_at:%H:%M})"
        if room is not None and occ.room == room.code:
            found.append(f"{room.code} is already booked for {slot}.")
        elif teachers & set(occ.teacher_ids):
            found.append(f"The teacher is already teaching {slot}.")
    return found


def day_off_for(meeting: ClassMeeting, day: date) -> NoClassDay | None:
    """The no-class days covering this class on that date, if any."""
    for off in (NoClassDay.objects.filter(institution_id=meeting.institution_id,
                                          starts_on__lte=day, ends_on__gte=day)
                .prefetch_related("cohorts")):
        section = meeting.section
        if off.covers(day, section.cohort_id, section.offering.course.department_id):
            return off
    return None


def change_text(meeting, change) -> tuple[str, str]:
    course = meeting.section.offering.course
    when = f"{change.date:%a %d %b}"
    note = f"\n\n{change.note}" if change.note else ""
    if change.status == ScheduleChange.Status.CANCELLED:
        return (f"{course.title} on {when} is cancelled", f"The {meeting.starts_at:%H:%M} "
                f"{meeting.get_kind_display().lower()} on {change.date:%A %d %B} won't take place."
                f"{note}")
    if change.status == ScheduleChange.Status.ROOM_CHANGED:
        return (f"{course.title} on {when} is in {change.new_room.code}",
                f"Same time ({meeting.starts_at:%H:%M}), new room: {change.new_room.code}.{note}")
    starts = change.new_starts_at or meeting.starts_at
    room = change.new_room or meeting.room
    where = f" in {room.code}" if room else ""
    return (f"{course.title} moved to {change.new_date:%a %d %b}, {starts:%H:%M}",
            f"The {change.date:%A} class moves to {change.new_date:%A %d %B} at "
            f"{starts:%H:%M}{where}.{note}")


@transaction.atomic
def change_class(
    user,
    *,
    meeting: ClassMeeting,
    day: date,
    status: str,
    new_date: date | None = None,
    new_starts_at: time | None = None,
    new_ends_at: time | None = None,
    new_room: Room | None = None,
    note: str = "",
    notify: bool = False,
    check: bool = True,
) -> ScheduleChange:
    """Cancel, move or re-room one occurrence of a class. Replaces any earlier change to the
    same occurrence. Raises ScheduleConflict if the new slot clashes. check=False: the caller has
    already decided the person may (a CR/GR's request, apps.classreps)."""
    if check and not can_target(user, AudienceScope.SECTION, meeting.section_id):
        raise PermissionDenied("You can only change classes you teach.")
    term = meeting.section.offering.term
    if day.weekday() != meeting.weekday or not term.starts_on <= day <= term.ends_on:
        raise ValidationError("This class doesn't meet on that date.")

    off = day_off_for(meeting, day)
    if off is not None:
        raise ValidationError(f"There are no classes that day ({off.reason}).")
    from .leave import leave_for

    if leave_for(meeting, day) is not None:
        raise ValidationError("The class is already cancelled: its teacher is on leave that day.")
    Status = ScheduleChange.Status
    if status == Status.CANCELLED:
        new_date = new_starts_at = new_ends_at = new_room = None
    elif status == Status.ROOM_CHANGED:
        if new_room is None:
            raise ValidationError("Choose the new room.")
        if new_room.pk == meeting.room_id:
            raise ValidationError("The class is already in that room.")
        clashes = conflicts(meeting, day, meeting.starts_at, meeting.ends_at, new_room)
        if clashes:
            raise ScheduleConflict(clashes)
        new_date = new_starts_at = new_ends_at = None
    elif status == Status.MOVED:
        if new_date is None:
            raise ValidationError("Choose the new date.")
        if not term.starts_on <= new_date <= term.ends_on:
            raise ValidationError("The new date has to be within the term.")
        starts = new_starts_at or meeting.starts_at
        ends = new_ends_at or meeting.ends_at
        if ends <= starts:
            raise ValidationError("The class has to end after it starts.")
        if new_date == day and starts == meeting.starts_at:
            raise ValidationError("Pick a different date or time.")
        off = day_off_for(meeting, new_date)
        if off is not None:
            raise ValidationError(f"There are no classes on {new_date:%a %d %b} ({off.reason}).")
        if leave_for(meeting, new_date) is not None:
            raise ValidationError(f"Its teacher is on leave on {new_date:%a %d %b}.")
        clashes = conflicts(meeting, new_date, starts, ends, new_room or meeting.room)
        if clashes:
            raise ScheduleConflict(clashes)
    else:
        raise ValidationError("Unknown change.")

    change, _ = ScheduleChange.objects.update_or_create(
        meeting=meeting,
        date=day,
        defaults={
            "institution_id": meeting.institution_id,
            "status": status,
            "new_date": new_date,
            "new_starts_at": new_starts_at,
            "new_ends_at": new_ends_at,
            "new_room": new_room,
            "note": note.strip()[:200],
            "created_by": user,
        },
    )
    audit.record(
        actor=user,
        action="schedule.changed",
        target=change,
        changes={"meeting": meeting.pk, "date": day.isoformat(), "status": status},
    )
    if notify:
        from apps.notices.models import Notice
        from apps.notices.services import publish_notice

        title, body = change_text(meeting, change)
        publish_notice(
            author=user,
            notice=Notice(title=title, body=body, priority=Notice.Priority.IMPORTANT),
            targets=[(AudienceScope.SECTION.value, meeting.section_id)],
            notify=False,  # the class-change notification below already tells everyone
        )
    from apps.notifications.tasks import after_commit

    after_commit("class_change", change.pk)
    return change


@transaction.atomic
def undo_change(user, change: ScheduleChange) -> None:
    if not can_target(user, AudienceScope.SECTION, change.meeting.section_id):
        raise PermissionDenied("You can only change classes you teach.")
    audit.record(
        actor=user,
        action="schedule.change_undone",
        target=change,
        changes={"meeting": change.meeting_id, "date": change.date.isoformat()},
    )
    change.delete()


#: How late a teacher can say they'll be.
LATE_CHOICES = (5, 10, 15, 20, 30, 45)


@transaction.atomic
def mark_late(user, *, meeting: ClassMeeting, day: date, minutes: int, note: str = ""):
    """The teacher will start this class `minutes` late; tells the students (minutes 0 takes it
    back: "starting on time after all")."""
    from apps.notifications.models import Notification
    from apps.notifications.services import _students, notify

    from .models import LateNotice

    if not can_target(user, AudienceScope.SECTION, meeting.section_id):
        raise PermissionDenied("Only the class's teachers can say they're running late.")
    tz = ZoneInfo(meeting.institution.timezone)
    start = datetime.combine(day, meeting.starts_at, tzinfo=tz)
    end = datetime.combine(day, meeting.ends_at, tzinfo=tz)
    now = datetime.now(tz)
    if day.weekday() != meeting.weekday or now > end or start - now > timedelta(hours=3):
        raise ValidationError("You can say you're running late on the day, up to the class's end.")
    if minutes and minutes not in LATE_CHOICES:
        raise ValidationError("Choose 5, 10, 15, 20, 30 or 45 minutes.")
    course = meeting.section.offering.course
    if not minutes:
        LateNotice.objects.filter(meeting=meeting, date=day).delete()
        title = f"{course.title} starts on time"
        body = f"At {meeting.starts_at:%H:%M} after all."
    else:
        LateNotice.objects.update_or_create(
            meeting=meeting, date=day,
            defaults={"institution_id": meeting.institution_id, "minutes": minutes,
                      "note": (note or "").strip()[:200], "created_by": user},
        )
        new_start = start + timedelta(minutes=minutes)
        title = f"{course.title} starts {minutes} min late"
        body = (f"{user.get_full_name()} is running late: the class starts at {new_start:%H:%M} "
                f"instead of {meeting.starts_at:%H:%M}.")
        if note.strip():
            body += f" {note.strip().rstrip('.')}."
    audit.record(actor=user, action="schedule.late", target=meeting,
                 changes={"date": day.isoformat(), "minutes": minutes})
    notify(_students(meeting.section_id), kind=Notification.Kind.CLASS_CHANGED,
           institution_id=meeting.institution_id, title=title, body=body[:300],
           link="/today", actor_id=user.pk,
           # Each change is news: "late", then "on time", then "late" again must all arrive.
           dedupe_key=f"late:{meeting.pk}:{day.isoformat()}:{minutes}:{timezone.now():%d%H%M%S%f}")
