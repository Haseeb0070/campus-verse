"""Set up Govt. Graduate College of Science, Wahdat Road, Lahore: BS CS 5th semester, the
section BSCS24 (BS Computer Science · 2024–2028 · Morning).

Source: the college's 5th Semester Morning Shift timetable, w.e.f. 05-10-2026. Only the BS CS row
is used; G1 and G2 sit together as one section. On the timetable "(1-3)" means the first three
days of the week (Monday to Wednesday) and "(4-6)" means Thursday to Saturday.

The first run adds the college; nothing else in the database is touched. A later REBUILD change
(or --reset) starts the college over once, remembered in the audit log, but only when everything
in the database belongs to this college: it never wipes another college or the platform owner.

Every run then makes sure the course titles match and that each student on the class list has an
account, in the section and enrolled in all seven subjects. The class list is a CSV file kept out
of the repository (real students' details): SEED_STUDENTS_FILE, with the columns college_roll,
university_roll and name. Students are matched by university roll number; someone an admin
deactivated, renamed or moved is left as the admin left them. Safe in a start script.

Accounts get no password (they sign in through an invite or password-reset link), except in local
development: with DEBUG on, SEED_PASSWORD (10 characters or more) is everyone's password.
"""

import csv
import os
from datetime import date, time
from pathlib import Path

from allauth.account.models import EmailAddress
from django.conf import settings
from django.core.management import call_command
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from apps.academic.models import (
    AcademicTerm,
    Cohort,
    CohortMember,
    Course,
    CourseOffering,
    Department,
    Institution,
    Program,
    Section,
)
from apps.enrollment.models import SectionEnrollment, TeacherAssignment
from apps.governance.models import AuditLog
from apps.identity.models import RoleAssignment, User
from apps.scheduling.models import ClassMeeting, Room

SLUG = "gcs-lahore"
SECTION = "BSCS24"
#: Each student signs in with <university roll number>@ this domain.
STUDENT_EMAIL_DOMAIN = "gcslahore.edu.pk"
#: Change this to start the college over once more on the next start (see the module docstring).
REBUILD = "2026-11-25: section BSCS24"
REBUILT = "seed.rebuilt"
MON_WED = [0, 1, 2]  # "(1-3)" on the timetable
THU_SAT = [3, 4, 5]  # "(4-6)"

# (local part of the email, first name, last name). Names are as printed on the timetable.
TEACHERS = {
    "nabeel": ("nabeel", "Nabeel", ""),
    "mati": ("mati.urrehman", "Mati ur", "Rehman"),
    "rawa": ("rawa", "Rawa", ""),
    "sadaf": ("sadaf", "Sadaf", ""),
}

C = Course.Color
# code: (title, colour, teacher). Titles expand the timetable's short names.
COURSES = {
    "EC-330": ("Web Development", C.SKY, "nabeel"),
    "HQ-005": ("Translation of the Holy Quran", C.GOLD, "mati"),
    "CC-310": ("Artificial Intelligence", C.ORCHID, "nabeel"),
    "DC-322": ("Computer Architecture", C.SLATE, "rawa"),
    "CC-320": ("Theory of Automata", C.LAGOON, "sadaf"),
    "CC-313": ("Design and Analysis of Algorithms", C.TANGERINE, "nabeel"),
    "DC-321": ("Human-Computer Interaction", C.ROSE, "rawa"),
}

# code, days, start, end, room: every BS CS (G1+G2) slot on the timetable.
TIMETABLE = [
    ("EC-330", THU_SAT, time(8, 30), time(9, 30), "R-127"),
    ("HQ-005", THU_SAT, time(9, 30), time(10, 30), "R-27"),
    ("CC-310", MON_WED, time(10, 45), time(11, 45), "R-127"),
    ("DC-322", THU_SAT, time(10, 45), time(11, 45), "R-127"),
    ("CC-320", MON_WED, time(11, 45), time(12, 45), "R-127"),
    ("CC-313", MON_WED, time(12, 45), time(13, 45), "R-127"),
    ("DC-321", THU_SAT, time(12, 45), time(13, 45), "R-127"),
]


def split_name(name):
    """'Hafiz Muhammad Abdullah' -> ('Hafiz Muhammad', 'Abdullah'); a single name has no surname."""
    *first, last = name.split()
    return (" ".join(first), last) if first else (last, "")


def read_students(path) -> list[tuple[str, str, str]]:
    """(college roll, university roll, name) for each row of the class list CSV."""
    rows = []
    with Path(path).open(newline="", encoding="utf-8-sig") as f:
        reader = csv.DictReader(f)
        missing = {"college_roll", "university_roll", "name"} - set(reader.fieldnames or [])
        if missing:
            raise ValueError(f"the class list has no {', '.join(sorted(missing))} column")
        for line, row in enumerate(reader, start=2):
            college_roll = (row["college_roll"] or "").strip()
            uni_roll = (row["university_roll"] or "").strip()
            name = " ".join((row["name"] or "").split())
            if not (uni_roll and name):
                raise ValueError(f"row {line} needs a university roll number and a name")
            rows.append((college_roll, uni_roll, name))
    return rows


class Command(BaseCommand):
    help = "Set up Govt. Graduate College of Science (BS CS 5th semester)."

    def add_arguments(self, parser):
        parser.add_argument(
            "--domain", default=os.environ.get("SEED_EMAIL_DOMAIN", STUDENT_EMAIL_DOMAIN),
            help="Email domain for staff accounts (default gcslahore.edu.pk; SEED_EMAIL_DOMAIN).",
        )
        parser.add_argument(
            "--students", default=os.environ.get("SEED_STUDENTS_FILE", ""),
            help="CSV class list: college_roll, university_roll, name (SEED_STUDENTS_FILE).",
        )
        parser.add_argument(
            "--reset", action="store_true",
            help="Start the college over (only when nothing else is in the database).",
        )

    def handle(self, *args, domain, students="", reset=False, **options):
        if not (settings.DEBUG or settings.CAMPUSVERSE_DEMO_SEED):
            raise CommandError("seed_college only runs with DEBUG=true or DEMO_SEED=true.")
        password = self.password()

        inst = Institution.objects.filter(slug=SLUG).first()
        if inst is not None and (reset or not self.rebuilt()):
            if self.only_this_college(inst):
                self.stdout.write(self.style.WARNING(f"Starting the college over ({REBUILD})."))
                with transaction.atomic():  # a failure leaves the old college as it was
                    call_command("flush", interactive=False, verbosity=0)
                    self.set_up(domain, password)
                inst = Institution.objects.get(slug=SLUG)
            else:
                self.stdout.write(self.style.WARNING(
                    "Not starting the college over: other colleges or accounts are in this "
                    "database, and they are never wiped. Carrying on with the college as it is."
                ))
        elif inst is None:
            with transaction.atomic():
                self.set_up(domain, password)
            inst = Institution.objects.get(slug=SLUG)

        with transaction.atomic():
            for code, (title, _, _) in COURSES.items():
                Course.objects.filter(institution=inst, code=code).exclude(title=title).update(
                    title=title
                )
        self.seed_students(inst, students, password)

    def password(self) -> str | None:
        """Everyone's password in local development; otherwise none (invite or reset links)."""
        password = os.environ.get("SEED_PASSWORD", "")
        if password and not settings.DEBUG:
            self.stdout.write(self.style.WARNING(
                "SEED_PASSWORD only works with DEBUG on. Accounts get no password: send them "
                "invites or password-reset links."
            ))
            return None
        if password and len(password) < 10:
            self.stdout.write(self.style.WARNING(
                "SEED_PASSWORD needs 10 characters or more; accounts get no password."
            ))
            return None
        return password or None

    def rebuilt(self) -> bool:
        """Whether this database has had the current fresh start (see REBUILD)."""
        return AuditLog.objects.filter(action=REBUILT, changes__rebuild=REBUILD).exists()

    def only_this_college(self, inst) -> bool:
        """Whether starting over (emptying the database) would only lose this college's data."""
        return (
            not Institution.objects.exclude(pk=inst.pk).exists()
            and not User.objects.exclude(institution=inst).exists()
        )

    def set_up(self, domain, password):
        accounts = self.seed(domain, password)
        AuditLog.objects.create(institution=Institution.objects.get(slug=SLUG),
                                action=REBUILT, changes={"rebuild": REBUILD})
        self.stdout.write(self.style.SUCCESS("Govt. Graduate College of Science is set up."))
        for email, who in accounts:
            self.stdout.write(f"  {email}  {who}")
        if password is None:
            self.stdout.write("  No passwords: send these people invites or password-reset links.")

    def seed_students(self, inst, path, password):
        if not path:
            self.stdout.write("Students: SEED_STUDENTS_FILE isn't set, so no students were added.")
            return
        try:
            students = read_students(path)
        except (OSError, ValueError, UnicodeDecodeError) as err:
            self.stdout.write(self.style.ERROR(f"Students: can't read {path}: {err}. None added."))
            return
        created, enrolled, skipped = self.enroll_students(inst, students, password)
        self.stdout.write(
            f"Students: {len(students)} on the class list, {created} new accounts, "
            f"{enrolled} new enrolments, {skipped} skipped."
        )

    def enroll_students(self, inst, students, password):
        """Each student on the class list who has no account yet gets one, in the section and in
        all seven of its subjects. Existing students are left as the college's admins keep them
        (names, sections, deactivation)."""
        cohort = Cohort.objects.filter(institution=inst, code=SECTION).first()
        sections = list(
            Section.objects.filter(
                institution=inst, code=SECTION, offering__course__code__in=COURSES,
                offering__term__is_current=True,
            )
        )
        created = enrolled = skipped = 0
        for college_roll, uni_roll, name in students:
            if User.objects.filter(institution=inst, external_id=uni_roll).exists():
                continue  # already here: an admin may have edited, moved or deactivated them
            email = f"{uni_roll}@{STUDENT_EMAIL_DOMAIN}".lower()
            if User.objects.filter(email__iexact=email).exists():
                self.stdout.write(self.style.WARNING(
                    f"  {email} is already someone else's account; skipped."
                ))
                skipped += 1
                continue
            first, last = split_name(name)
            try:
                with transaction.atomic():
                    student = User.objects.create_user(
                        email=email, password=password, first_name=first, last_name=last,
                        kind=User.Kind.STUDENT, institution=inst, external_id=uni_roll,
                        college_roll=college_roll,
                    )
                    EmailAddress.objects.create(user=student, email=email, verified=True,
                                                primary=True)
                    if cohort is not None:
                        CohortMember.objects.get_or_create(institution=inst, cohort=cohort,
                                                           student=student)
                    for section in sections:
                        _, new = SectionEnrollment.objects.get_or_create(
                            institution=inst, section=section, student=student
                        )
                        enrolled += new
            except Exception as err:  # one bad row doesn't stop the rest
                self.stdout.write(self.style.ERROR(f"  {email}: {err}; skipped."))
                skipped += 1
                continue
            created += 1
        return created, enrolled, skipped

    def seed(self, domain, password):
        inst = Institution.objects.create(
            name="Govt. Graduate College of Science, Lahore", slug=SLUG, timezone="Asia/Karachi",
            attendance_enabled=True, attendance_visible_to_students=True,
        )

        def scoped(model, **kw):
            return model.objects.create(institution=inst, **kw)

        cs = scoped(Department, name="Computer Science", code="CS")
        bscs = scoped(Program, department=cs, name="BS Computer Science", code="BSCS")
        term = scoped(
            AcademicTerm, name="5th Semester, Fall 2026", code="F26-S5",
            starts_on=date(2026, 10, 5), ends_on=date(2027, 2, 27), is_current=True,
        )

        accounts = []

        def person(local, first, last, kind):
            email = f"{local}@{domain}"
            user = User.objects.create_user(
                email=email, password=password, first_name=first, last_name=last, kind=kind,
                institution=inst,
            )
            EmailAddress.objects.create(user=user, email=email, verified=True, primary=True)
            accounts.append((email, f"{first} {last}".strip() + f" ({kind})"))
            return user

        admin = person("admin", "College", "Admin", User.Kind.STAFF)
        scoped(RoleAssignment, user=admin, role=RoleAssignment.Role.INSTITUTION_ADMIN)
        teachers = {
            key: person(local, first, last, User.Kind.TEACHER)
            for key, (local, first, last) in TEACHERS.items()
        }

        cohort = scoped(Cohort, program=bscs, code=SECTION, start_year=2024, end_year=2028,
                        shift=Cohort.Shift.MORNING)
        sections = {}
        for code, (title, colour, teacher) in COURSES.items():
            course = scoped(Course, department=cs, code=code, title=title, color=colour)
            offering = scoped(CourseOffering, course=course, term=term)
            section = scoped(Section, offering=offering, cohort=cohort, code=SECTION, program=bscs)
            scoped(TeacherAssignment, section=section, teacher=teachers[teacher])
            sections[code] = section

        rooms = {code: scoped(Room, code=code, building="") for code in ("R-127", "R-27")}
        for code, days, start, end, room in TIMETABLE:
            for day in days:
                scoped(
                    ClassMeeting, section=sections[code], weekday=day, starts_at=start,
                    ends_at=end, kind=ClassMeeting.Kind.LECTURE, room=rooms[room],
                    mode=ClassMeeting.Mode.IN_PERSON,
                )
        return accounts
