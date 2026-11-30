"""Manage → Timetable: the regular week, edited by hand (apps.administration.timetable)."""

from datetime import time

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


class TimetableOut(Schema):
    term: str
    classes: list[WeeklyClassOut]
    subjects: list[SubjectOut]
    rooms: list[str]


def _out(m: ClassMeeting) -> dict:
    course = m.section.offering.course
    return {
        "id": m.pk, "section_id": m.section_id, "course_code": course.code,
        "course_title": course.title, "section_code": m.section.code, "color": course.color,
        "cohort": m.section.cohort.label if m.section.cohort_id else None,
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
        subjects = (Section.objects.filter(institution_id=request.user.institution_id,
                                           offering__term=term)
                    .select_related("offering__course", "cohort")
                    .order_by("offering__course__code", "code"))
        return {
            "term": term.name,
            "classes": [_out(m) for m in classes],
            "subjects": [{"section_id": s.pk, "course_code": s.offering.course.code,
                          "course_title": s.offering.course.title, "section_code": s.code,
                          "cohort": s.cohort.label if s.cohort_id else None}
                         for s in subjects],
            "rooms": sorted((r.code for r in rooms), key=str.lower),
        }

    return _call(go)


@router.post("", response={201: WeeklyClassOut, 403: ErrorOut, 409: ClashOut, 422: ErrorOut})
def add(request, payload: WeeklyIn):
    return _call(lambda: _save(request, None, payload))


@router.put("/{meeting_id}",
            response={200: WeeklyClassOut, 403: ErrorOut, 404: ErrorOut, 409: ClashOut,
                      422: ErrorOut})
def change(request, meeting_id: int, payload: WeeklyIn):
    meeting = _meeting(request, meeting_id)
    if meeting is None:
        return Status(404, {"detail": "That class isn't on the timetable any more."})
    return _call(lambda: _save(request, meeting, payload))


@router.delete("/{meeting_id}", response={204: None, 403: ErrorOut, 404: ErrorOut})
def remove(request, meeting_id: int):
    meeting = _meeting(request, meeting_id)
    if meeting is None:
        return Status(404, {"detail": "That class isn't on the timetable any more."})
    return _call(lambda: (timetable.remove(request.user, meeting), Status(204, None))[1])
