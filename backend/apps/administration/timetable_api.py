"""Manage → Timetable: the regular week, edited by hand (apps.administration.timetable)."""

from datetime import date, time

from ninja import Router, Schema, Status

from apps.academic.models import Section
from apps.scheduling.models import ClassMeeting, Room

from . import timetable
from .imports import current_term
from .structure_api import ErrorOut, _call

router = Router(tags=["manage: timetable"])


class WeeklyClassOut(Schema):
    id: int
    section_id: int
    course_code: str
    course_title: str
    section_code: str
    color: str
    cohort: str | None
    cohort_id: int | None = None
    semester: int | None = None
    department_id: int | None = None
    department: str | None = None
    weekday: int
    starts_at: time
    ends_at: time
    room: str | None
    kind: str
    mode: str
    imported: bool


class WeeklyIn(Schema):
    section_id: int
    weekday: int
    starts_at: time
    ends_at: time
    room: str = ""
    kind: str = "lecture"
    mode: str = "in_person"
    # Save even though it clashes with another class (after seeing the clash).
    force: bool = False


class ClashOut(Schema):
    detail: str
    conflicts: list[str]


class SubjectOut(Schema):
    section_id: int
    course_code: str
    course_title: str
    section_code: str
    cohort: str | None
    cohort_id: int | None = None
    semester: int | None = None
    department_id: int | None = None
    department: str | None = None


class TimetableOut(Schema):
    term: str
    classes: list[WeeklyClassOut]
    subjects: list[SubjectOut]
    rooms: list[str]


def _where(section) -> dict:
    """Department, semester and section, for grouping the week."""
    dept = timetable.department_of(section)
    cohort = section.cohort
    return {"cohort": cohort.label if cohort else None, "cohort_id": cohort.pk if cohort else None,
            "semester": cohort.semester if cohort else None,
            "department_id": dept.pk if dept else None, "department": dept.name if dept else None}


def _out(m: ClassMeeting) -> dict:
    course = m.section.offering.course
    return {
        "id": m.pk, "section_id": m.section_id, "course_code": course.code,
        "course_title": course.title, "section_code": m.section.code, "color": course.color,
        **_where(m.section),
        "weekday": m.weekday, "starts_at": m.starts_at, "ends_at": m.ends_at,
        "room": m.room.code if m.room else None, "kind": m.kind, "mode": m.mode,
        "imported": m.last_import_id is not None,
    }


def _meeting(request, meeting_id: int) -> ClassMeeting | None:
    return ClassMeeting.objects.filter(pk=meeting_id,
                                       institution_id=request.user.institution_id).first()


def _save(request, meeting, payload: WeeklyIn):
    data = payload.dict()
    force = data.pop("force")
    try:
        saved = timetable.save(request.user, meeting, force=force, **data)
    except timetable.WeeklyClash as clash:
        return Status(409, {"detail": "This clashes with another class.",
                            "conflicts": clash.messages})
    saved = (ClassMeeting.objects.select_related("room", "section__offering__course",
                                                 "section__cohort").get(pk=saved.pk))
    return Status(201 if meeting is None else 200, _out(saved))


@router.get("", response={200: TimetableOut, 403: ErrorOut, 422: ErrorOut})
def week(request):
    def go():
        classes = timetable.week(request.user)
        term = current_term(request.user.institution_id)
        rooms = Room.objects.filter(institution_id=request.user.institution_id)
        subjects = (timetable.in_scope(
            Section.objects.filter(institution_id=request.user.institution_id,
                                   offering__term=term), timetable.scope(request.user))
                    .select_related("offering__course__department", "cohort__program__department")
                    .order_by("offering__course__code", "code"))
        return {
            "term": term.name,
            "classes": [_out(m) for m in classes],
            "subjects": [{"section_id": s.pk, "course_code": s.offering.course.code,
                          "course_title": s.offering.course.title, "section_code": s.code,
                          **_where(s)}
                         for s in subjects],
            "rooms": sorted((r.code for r in rooms), key=str.lower),
        }

    return _call(go)


@router.post("", response={201: WeeklyClassOut, 403: ErrorOut, 409: ClashOut, 422: ErrorOut})
def add(request, payload: WeeklyIn):
    return _call(lambda: _save(request, None, payload))


@router.put("/{int:meeting_id}",
            response={200: WeeklyClassOut, 403: ErrorOut, 404: ErrorOut, 409: ClashOut,
                      422: ErrorOut})
def change(request, meeting_id: int, payload: WeeklyIn):
    meeting = _meeting(request, meeting_id)
    if meeting is None:
        return Status(404, {"detail": "That class isn't on the timetable any more."})
    return _call(lambda: _save(request, meeting, payload))


@router.delete("/{int:meeting_id}", response={204: None, 403: ErrorOut, 404: ErrorOut})
def remove(request, meeting_id: int):
    meeting = _meeting(request, meeting_id)
    if meeting is None:
        return Status(404, {"detail": "That class isn't on the timetable any more."})
    return _call(lambda: (timetable.remove(request.user, meeting), Status(204, None))[1])


# Days with no classes ---------------------------------------------------------------------------


class DayOffIn(Schema):
    starts_on: date
    ends_on: date
    reason: str
    department_id: int | None = None
    cohort_ids: list[int] = []
    notify: bool = True


class DayOffOut(Schema):
    id: int
    starts_on: date
    ends_on: date
    reason: str
    classes: list[str]
    cohort_ids: list[int]
    department: str | None
    created_by: str | None
    can_remove: bool


class ClassOptionOut(Schema):
    id: int
    label: str
    department_id: int | None


class DepartmentOptionOut(Schema):
    id: int
    name: str


class DayOffOptionsOut(Schema):
    whole_college: bool
    departments: list[DepartmentOptionOut]
    classes: list[ClassOptionOut]


def _day_off_out(off, user) -> dict:
    from apps.scheduling import days_off as service

    cohorts = list(off.cohorts.all())
    return {"id": off.pk, "starts_on": off.starts_on, "ends_on": off.ends_on, "reason": off.reason,
            "classes": [c.label for c in cohorts], "cohort_ids": [c.pk for c in cohorts],
            "department": off.department.name if off.department_id else None,
            "created_by": (off.created_by.get_full_name() or off.created_by.email)
            if off.created_by else None,
            "can_remove": service.can_remove(user, off)}


@router.get("/days-off", response={200: list[DayOffOut], 403: ErrorOut})
def days_off(request):
    from apps.scheduling import days_off as service

    return _call(lambda: [_day_off_out(o, request.user) for o in service.upcoming(request.user)])


@router.get("/days-off/options", response={200: DayOffOptionsOut, 403: ErrorOut})
def day_off_options(request):
    """What this person may set days off for: the whole college (admins), departments, classes."""
    from apps.scheduling import days_off as service

    return _call(lambda: service.options(request.user))


@router.post("/days-off", response={201: DayOffOut, 403: ErrorOut, 422: ErrorOut})
def add_days_off(request, payload: DayOffIn):
    from apps.scheduling import days_off as service

    return _call(lambda: Status(201, _day_off_out(service.add(request.user, **payload.dict()),
                                                  request.user)))


@router.delete("/days-off/{int:day_off_id}", response={204: None, 403: ErrorOut, 404: ErrorOut})
def remove_days_off(request, day_off_id: int):
    from apps.scheduling import days_off as service
    from apps.scheduling.models import NoClassDay

    off = NoClassDay.objects.filter(pk=day_off_id,
                                    institution_id=request.user.institution_id).first()
    if off is None:
        return Status(404, {"detail": "Those days aren't set any more."})
    return _call(lambda: (service.remove(request.user, off), Status(204, None))[1])
