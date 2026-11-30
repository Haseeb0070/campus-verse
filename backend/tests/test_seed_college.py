"""seed_college: the BS CS (G1+G2) timetable from the college's sheet, with the class list read
from a CSV kept out of the repository."""

from datetime import time
from io import StringIO

import pytest
from django.core.management import call_command

from apps.academic.models import Cohort, CohortMember, Course, Institution, Section
from apps.enrollment.models import SectionEnrollment, TeacherAssignment
from apps.identity.models import User
from apps.scheduling.models import ClassMeeting

pytestmark = pytest.mark.django_db(transaction=True)  # a rebuild empties the database

MON, TUE, WED, THU, FRI, SAT = range(6)
# Made-up students (never real people's details in the repository).
CLASS_LIST = """college_roll,university_roll,name
501,900001,Test Student
502,900002,Hafiz Example Person
503,900003,Mononym
"""


@pytest.fixture(autouse=True)
def seed_env(settings, monkeypatch, tmp_path):
    settings.DEBUG = True
    monkeypatch.delenv("SEED_PASSWORD", raising=False)
    students = tmp_path / "gcs.students.csv"
    students.write_text(CLASS_LIST, encoding="utf-8")
    monkeypatch.setenv("SEED_STUDENTS_FILE", str(students))
    return students


def seed(**kwargs):
    out = StringIO()
    call_command("seed_college", domain="gcslahore.edu.pk", stdout=out, **kwargs)
    return out.getvalue()


def gcs_sections():
    return Section.objects.filter(institution__slug="gcs-lahore")


def meetings(code):
    rows = ClassMeeting.objects.filter(section__offering__course__code=code).select_related("room")
    return sorted((m.weekday, m.starts_at, m.ends_at, m.room.code) for m in rows)


def teacher_of(code):
    a = TeacherAssignment.objects.select_related("teacher").get(
        section__offering__course__code=code
    )
    return a.teacher.get_full_name()


def test_adds_the_college_and_leaves_other_colleges_alone(campus):
    seed()

    # Nothing else in the database is wiped.
    assert set(Institution.objects.values_list("slug", flat=True)) == {
        "test-u", "other-u", "gcs-lahore",
    }
    assert User.objects.filter(pk=campus.ayesha.pk).exists()

    assert set(gcs_sections().values_list("code", flat=True)) == {"BSCS24"}
    assert gcs_sections().count() == 7
    section = Cohort.objects.get(code="BSCS24")
    assert section.label == "BS Computer Science · 2024–2028 · Morning"
    assert set(section.subjects.all()) == set(gcs_sections())

    # (1-3) is Monday to Wednesday, (4-6) Thursday to Saturday, rooms as printed.
    assert meetings("CC-310") == [(d, time(10, 45), time(11, 45), "R-127") for d in (MON, TUE, WED)]
    assert meetings("HQ-005") == [(d, time(9, 30), time(10, 30), "R-27") for d in (THU, FRI, SAT)]
    assert meetings("EC-330") == [(d, time(8, 30), time(9, 30), "R-127") for d in (THU, FRI, SAT)]
    assert meetings("DC-321") == [(d, time(12, 45), time(13, 45), "R-127") for d in (THU, FRI, SAT)]
    assert ClassMeeting.objects.filter(section__in=gcs_sections()).count() == 21

    assert teacher_of("CC-313") == "Nabeel"
    assert teacher_of("HQ-005") == "Mati ur Rehman"
    assert teacher_of("DC-322") == "Rawa"
    assert teacher_of("CC-320") == "Sadaf"
    staff = User.objects.filter(institution__slug="gcs-lahore").exclude(kind="student")
    assert set(staff.values_list("email", flat=True)) == {
        "admin@gcslahore.edu.pk", "nabeel@gcslahore.edu.pk", "mati.urrehman@gcslahore.edu.pk",
        "rawa@gcslahore.edu.pk", "sadaf@gcslahore.edu.pk",
    }


def test_every_student_on_the_class_list_is_enrolled_in_all_seven_subjects():
    seed()
    students = User.objects.filter(kind="student")
    assert students.count() == 3
    assert SectionEnrollment.objects.count() == 3 * 7
    assert CohortMember.objects.filter(cohort__code="BSCS24", status="active").count() == 3

    person = User.objects.get(email="900002@gcslahore.edu.pk")
    assert (person.first_name, person.last_name) == ("Hafiz Example", "Person")
    assert (person.external_id, person.college_roll) == ("900002", "502")
    assert User.objects.get(email="900003@gcslahore.edu.pk").get_full_name() == "Mononym"
    assert Course.objects.get(code="EC-330").title == "Web Development"


def test_seeded_accounts_get_no_password_by_default():
    seed()
    for user in User.objects.all():
        assert not user.has_usable_password(), user.email


def test_seed_password_is_only_for_local_development(settings, monkeypatch):
    monkeypatch.setenv("SEED_PASSWORD", "test-seed-password")
    seed()
    assert User.objects.get(email="sadaf@gcslahore.edu.pk").check_password("test-seed-password")
    assert User.objects.get(email="900001@gcslahore.edu.pk").check_password("test-seed-password")


def test_seed_password_is_ignored_online(settings, monkeypatch):
    settings.DEBUG = False
    settings.CAMPUSVERSE_DEMO_SEED = True
    monkeypatch.setenv("SEED_PASSWORD", "test-seed-password")
    out = seed()
    assert "only works with DEBUG on" in out
    assert not User.objects.get(email="sadaf@gcslahore.edu.pk").has_usable_password()
    assert not User.objects.get(email="900001@gcslahore.edu.pk").has_usable_password()


def test_without_a_class_list_no_students_are_added(monkeypatch):
    monkeypatch.delenv("SEED_STUDENTS_FILE")
    out = seed()
    assert "SEED_STUDENTS_FILE isn't set" in out
    assert Institution.objects.filter(slug="gcs-lahore").exists()
    assert not User.objects.filter(kind="student").exists()


def test_a_broken_class_list_is_reported_and_the_rest_still_runs(seed_env):
    seed_env.write_text("roll,who\n1,x\n", encoding="utf-8")
    out = seed()
    assert "can't read" in out
    assert Institution.objects.filter(slug="gcs-lahore").exists()
    assert not User.objects.filter(kind="student").exists()


def test_a_rerun_adds_missing_students_and_keeps_admins_changes():
    seed()
    User.objects.filter(email="900001@gcslahore.edu.pk").delete()
    Course.objects.filter(code="EC-330").update(title="Web Engineering")
    # An admin fixed a name, deactivated someone, and took someone out of a subject.
    renamed = User.objects.get(external_id="900002")
    renamed.last_name = "Persson"
    renamed.save()
    gone = User.objects.get(external_id="900003")
    gone.is_active = False
    gone.save()
    SectionEnrollment.objects.filter(student=gone).delete()
    SectionEnrollment.objects.filter(student=renamed, section__offering__course__code="EC-330"
                                     ).delete()

    seed()
    assert User.objects.filter(email="900001@gcslahore.edu.pk").exists()
    assert SectionEnrollment.objects.filter(student__external_id="900001").count() == 7
    assert Course.objects.get(code="EC-330").title == "Web Development"
    assert User.objects.get(external_id="900002").last_name == "Persson"
    assert SectionEnrollment.objects.filter(student=renamed).count() == 6  # not re-enrolled
    assert not User.objects.get(external_id="900003").is_active
    assert not SectionEnrollment.objects.filter(student=gone).exists()


def test_students_are_matched_by_university_roll_not_email():
    seed()
    # An admin changed a student's sign-in email: still the same student, no second account.
    User.objects.filter(external_id="900001").update(email="new.address@example.com")
    seed()
    assert User.objects.filter(external_id="900001").count() == 1
    assert not User.objects.filter(email="900001@gcslahore.edu.pk").exists()


def test_a_second_run_changes_nothing():
    seed()
    User.objects.filter(email="nabeel@gcslahore.edu.pk").update(first_name="Nabeel A.")
    seed()
    assert User.objects.get(email="nabeel@gcslahore.edu.pk").first_name == "Nabeel A."


def test_a_new_rebuild_starts_over_once(monkeypatch):
    """With only this college in the database, a new REBUILD starts it over on the next run."""
    from apps.core.management.commands import seed_college
    from apps.governance.models import AuditLog

    seed()
    User.objects.filter(email="nabeel@gcslahore.edu.pk").update(first_name="Changed")
    assert AuditLog.objects.filter(action="seed.rebuilt").count() == 1

    monkeypatch.setattr(seed_college, "REBUILD", "a later fresh start")
    seed()
    assert User.objects.get(email="nabeel@gcslahore.edu.pk").first_name == "Nabeel"  # rebuilt

    User.objects.filter(email="nabeel@gcslahore.edu.pk").update(first_name="Changed again")
    seed()  # remembered: no second wipe
    assert User.objects.get(email="nabeel@gcslahore.edu.pk").first_name == "Changed again"


def test_never_wipes_the_database_when_other_colleges_are_in_it(campus, monkeypatch):
    from apps.core.management.commands import seed_college

    seed()
    User.objects.filter(email="nabeel@gcslahore.edu.pk").update(first_name="Changed")
    monkeypatch.setattr(seed_college, "REBUILD", "a later fresh start")
    out = seed()
    assert "Not starting the college over" in out
    out = seed(reset=True)
    assert "Not starting the college over" in out
    assert User.objects.get(email="nabeel@gcslahore.edu.pk").first_name == "Changed"
    assert Institution.objects.filter(slug="test-u").exists()
    assert User.objects.filter(pk=campus.ayesha.pk).exists()


def test_never_wipes_the_platform_owner(monkeypatch):
    from apps.core.management.commands import seed_college

    seed()
    User.objects.create_superuser(email="owner@example.com", password="owner-pass-123")
    monkeypatch.setattr(seed_college, "REBUILD", "a later fresh start")
    seed()
    assert User.objects.filter(email="owner@example.com").exists()
