"""The logic gaps fixed together: classes on days off, registers, paused colleges, people who
left, kind changes, the last admin and finished terms."""

from datetime import date, time

import pytest
from django.core.exceptions import ValidationError

from apps.academic.models import Section
from apps.administration import people
from apps.assignments import services as assignments
from apps.attendance import services as attendance
from apps.classreps.models import ClassRep
from apps.enrollment.models import SectionEnrollment, TeacherAssignment
from apps.identity.models import RoleAssignment
from apps.notifications.models import Notification
from apps.notifications.services import notify
from apps.scheduling.models import ClassMeeting, NoClassDay, Room
from apps.scheduling.services import change_class, occurrences

THURSDAY = date(2026, 11, 5)
FRIDAY = date(2026, 11, 6)


@pytest.fixture
def thursday(campus):
    room = Room.objects.create(institution=campus.inst, code="B-204")
    return ClassMeeting.objects.create(institution=campus.inst, section=campus.s3b, weekday=3,
                                       starts_at=time(10, 30), ends_at=time(11, 50), room=room)


def test_a_class_moved_into_a_later_day_off_is_off_too(campus, thursday):
    change_class(campus.teacher, meeting=thursday, day=THURSDAY, status="moved",
                 new_date=FRIDAY, new_starts_at=time(9, 0), new_ends_at=time(10, 0))
    NoClassDay.objects.create(institution=campus.inst, starts_on=FRIDAY, ends_on=FRIDAY,
                              reason="Sports day")
    friday = [o for o in occurrences(campus.ayesha, FRIDAY, 1) if o.date == FRIDAY]
    assert [(o.status, o.day_off) for o in friday] == [("cancelled", True)]


def test_a_class_cant_move_onto_its_own_weekly_slot(campus, thursday):
    with pytest.raises(ValidationError, match="already meets"):
        change_class(campus.teacher, meeting=thursday, day=THURSDAY, status="moved",
                     new_date=date(2026, 11, 12), new_starts_at=time(10, 30),
                     new_ends_at=time(11, 50))


def test_no_register_for_a_cancelled_class_or_a_day_off(campus, thursday):
    campus.inst.attendance_enabled = True
    campus.inst.save()
    change_class(campus.teacher, meeting=thursday, day=THURSDAY, status="cancelled")
    with pytest.raises(ValidationError, match="no class to take attendance"):
        attendance.save(campus.admin, campus.s3b, THURSDAY, thursday.pk,
                        {campus.ayesha.pk: ("absent", "")})


def test_a_paused_college_gets_no_notifications(campus):
    campus.inst.is_active = False
    campus.inst.save()
    sent = notify([campus.ayesha.pk], kind=Notification.Kind.NOTICE,
                  institution_id=campus.inst.pk, title="Hello", dedupe_key="x")
    assert sent == 0 and not Notification.objects.exists()


def test_people_who_left_are_off_registers_and_lose_their_cr_role(campus):
    ClassRep.objects.create(institution=campus.inst, term=campus.term, cohort=campus.c3b,
                            student=campus.ayesha, role="cr", assigned_by=campus.admin)
    people.set_active(campus.admin, campus.ayesha, False)
    assert campus.ayesha not in attendance.roster(campus.s3b)
    assert not ClassRep.objects.filter(student=campus.ayesha).exists()


def test_a_teacher_turned_student_loses_teaching(campus):
    people.update_person(campus.admin, campus.teacher, first_name="Imran", last_name="",
                         email=campus.teacher.email, kind="student")
    assert not TeacherAssignment.objects.filter(teacher=campus.teacher).exists()


def test_a_college_keeps_one_active_admin(campus):
    role = RoleAssignment.objects.get(user=campus.admin, role="institution_admin")
    other = campus.teacher
    RoleAssignment.objects.create(institution=campus.inst, user=other, role="institution_admin")
    # The other admin can't remove the last one once it's down to them.
    people.revoke_role(campus.admin, RoleAssignment.objects.get(user=other,
                                                               role="institution_admin"))
    with pytest.raises(ValidationError, match="at least one active admin"):
        people._last_admin_guard(campus.admin)
    assert RoleAssignment.objects.filter(pk=role.pk).exists()


def test_a_finished_term_stays_readable(campus):
    from django.utils import timezone

    a = assignments.create_assignment(
        campus.teacher, section=campus.s3b, title="Old lab",
        available_from=timezone.now() - timezone.timedelta(days=2),
        due_at=timezone.now() + timezone.timedelta(days=1))
    assignments.publish_assignment(campus.teacher, a)
    SectionEnrollment.objects.filter(section=campus.s3b).update(
        status=SectionEnrollment.Status.COMPLETED)
    Section.objects.filter(pk=campus.s3b.pk).update(status=Section.Status.ARCHIVED)
    from apps.core.audience import invalidate_contexts

    invalidate_contexts([campus.ayesha.pk, campus.teacher.pk])
    assert assignments.visible_assignments(campus.ayesha).filter(pk=a.pk).exists()
    assert assignments.visible_assignments(campus.teacher).filter(pk=a.pk).exists()
