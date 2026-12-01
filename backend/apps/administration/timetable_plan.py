"""Timetable import: matching the file against the college, and filling what's missing.

Each class in the file is matched to a subject (a course taught to a section in the current
term). Anything the file names that CampusVerse doesn't have yet is listed in the preview as a
*missing item*, with a choice:

- a section (cohort): create it, use an existing one, or skip its classes;
- a course: create it (in a department, with a title), use an existing one, or skip;
- a teacher: use an existing person, invite them (with an email), or leave them out.

Subjects (course × section in the term) and rooms that don't exist are simply added. Defaults
are chosen so the usual case needs no clicks: new sections and courses are created (a course's
department is guessed from courses with the same prefix), and a teacher is matched when exactly
one person fits the name. Nothing is created until the import is applied; then everything is
created in one transaction, in order: sections, courses, teachers, subjects, classes, teacher
assignments.
"""

import re
from dataclasses import asdict, dataclass, field
from datetime import time

from django.core.exceptions import ValidationError
from django.core.validators import validate_email

from apps.academic.models import AcademicTerm, Cohort, Course, Department, Section
from apps.enrollment.models import TeacherAssignment
from apps.identity.models import User
from apps.scheduling.models import ClassMeeting, Room
from apps.scheduling.services import slot_changing, tell_new_slot

from .tables import finish_plan
from .timetable_file import DAY_LABEL, FileRow, norm, person_key

COHORT_CODE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 ._+/-]{0,15}$")
COURSE_CODE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 ._-]{0,31}$")
CHOICES = {"section": ("create", "match", "skip"), "course": ("create", "match", "skip"),
           "teacher": ("match", "invite", "skip")}
STAFF = (User.Kind.TEACHER, User.Kind.STAFF)


@dataclass
class PlanRow:
    line: int
    status: str  # new | update | unchanged | remove | error
    sheet: str = ""
    section: str = ""
    day: str = ""
    start: str = ""
    end: str = ""
    room: str = ""
    kind: str = ""
    mode: str = ""
    changes: dict = field(default_factory=dict)  # field -> [old, new]
    message: str = ""
    clash: str = ""
    meeting_id: int | None = None
    section_id: int | None = None  # the subject, when it exists already
    room_id: int | None = None
    new_room: str = ""  # a room to add on apply
    course_ref: str = ""  # "id:5", or the key of a course to create
    subject_ref: str = ""  # "id:12", or "new:<course ref>|<section ref>"
    teacher_refs: list = field(default_factory=list)
    teachers: list = field(default_factory=list)  # names, for the preview
    needs: list = field(default_factory=list)  # keys of missing items this row depends on


class _Lookup:
    """Everything the file is matched against, loaded once."""

    def __init__(self, institution_id: int, term: AcademicTerm):
        self.institution_id = institution_id
        self.term = term
        courses = list(Course.objects.filter(institution_id=institution_id))
        self.courses = {c.pk: c for c in courses}
        self.course_by_norm: dict[str, Course] = {}
        for c in sorted(courses, key=lambda c: not c.is_active):  # active ones win a tie
            self.course_by_norm.setdefault(norm(c.code), c)
        self.departments = set(Department.objects.filter(institution_id=institution_id)
                               .values_list("pk", flat=True))
        prefixes: dict[str, set[int]] = {}
        for c in courses:
            prefix = re.match(r"[a-z]*", norm(c.code)).group()
            prefixes.setdefault(prefix, set()).add(c.department_id)
        self.prefix_departments = prefixes
        cohorts = list(Cohort.objects.filter(institution_id=institution_id))
        self.cohorts = {c.pk: c for c in cohorts}
        self.cohort_by_norm: dict[str, Cohort] = {}
        for c in sorted(cohorts, key=lambda c: c.status != Cohort.Status.ACTIVE):
            self.cohort_by_norm.setdefault(norm(c.code), c)
        self.subjects: dict[tuple[int, str], Section] = {
            (s.offering.course_id, norm(s.code)): s
            for s in Section.objects.filter(institution_id=institution_id, offering__term=term)
            .select_related("offering__course")
        }
        self.rooms = {r.code.lower(): r for r in Room.objects.filter(institution_id=institution_id)}
        people = list(User.objects.filter(institution_id=institution_id, is_active=True,
                                          kind__in=STAFF))
        self.teachers = {u.pk: u for u in people}
        self.teacher_by_email = {u.email.lower(): u for u in people}
        self.teacher_by_id = {u.external_id.lower(): u for u in people if u.external_id}
        self.teacher_by_name: dict[str, list[User]] = {}
        for u in people:
            self.teacher_by_name.setdefault(person_key(u.get_full_name()), []).append(u)
        self.assigned = set(TeacherAssignment.objects.filter(section__offering__term=term,
                                                             institution_id=institution_id)
                            .values_list("section_id", "teacher_id"))

    def guess_department(self, code: str) -> int | None:
        prefix = re.match(r"[a-z]*", norm(code)).group()
        found = self.prefix_departments.get(prefix, set()) if prefix else set()
        if len(found) == 1:
            return next(iter(found))
        return next(iter(self.departments)) if len(self.departments) == 1 else None

    def suggest_teachers(self, name: str) -> list[int]:
        """People whose name contains every word of the one in the file ("Sadaf" → Sadaf Safdar)."""
        words = person_key(name).split()
        if not words:
            return []
        found = []
        for key, users in self.teacher_by_name.items():
            have = key.split()
            if all(any(h == w or (len(w) > 2 and h.startswith(w)) for h in have) for w in words):
                found += [u.pk for u in users]
        return found[:8]


class _Missing:
    """The missing items, each with its current choice (default, then the admin's)."""

    def __init__(self, lookup: _Lookup, resolutions: dict):
        self.lookup = lookup
        self.resolutions = resolutions or {}
        self.items: dict[str, dict] = {}

    def _item(self, key: str, defaults: dict) -> dict:
        item = self.items.get(key)
        if item is None:
            item = {"key": key, "rows": 0, "choice": "", "match_id": None, "problem": "",
                    "guessed": False} | defaults
            chosen = self.resolutions.get(key) or {}
            if chosen.get("choice") in CHOICES[item["type"]]:
                item["guessed"] = False
                for name in ("choice", "match_id", "department_id", "title", "email",
                             "first_name", "last_name", "code"):
                    if name in chosen and chosen[name] is not None:
                        item[name] = chosen[name]
            self.items[key] = item
        item["rows"] += 1
        return item

    # Each returns a reference ("id:N", or the item's key when it's to be created) or "" to skip.

    def course(self, code: str, title: str) -> tuple[str, str]:
        n = norm(code)
        found = self.lookup.course_by_norm.get(n)
        if found:
            return f"id:{found.pk}", ""
        key = f"course:{n}"
        item = self._item(key, {"type": "course", "code": " ".join(code.split()).upper(),
                                "title": title, "choice": "create",
                                "department_id": self.lookup.guess_department(code)})
        if not item.get("title") and title:
            item["title"] = title
        return self._ref(item), key

    def section(self, code: str) -> tuple[str, str]:
        n = norm(code)
        found = self.lookup.cohort_by_norm.get(n)
        if found:
            return f"id:{found.pk}", ""
        key = f"section:{n}"
        item = self._item(key, {"type": "section", "code": " ".join(code.split()).upper(),
                                "choice": "create"})
        return self._ref(item), key

    def teacher(self, text: str) -> tuple[str, str]:
        text = text.strip()
        lower = text.lower()
        lk = self.lookup
        found = (lk.teacher_by_email.get(lower) if "@" in text else None) \
            or lk.teacher_by_id.get(lower)
        if found is None:
            same = lk.teacher_by_name.get(person_key(text), [])
            found = same[0] if len(same) == 1 else None
        if found:
            return f"id:{found.pk}", ""
        key = f"teacher:{lower if '@' in text else person_key(text) or lower}"
        is_email = "@" in text
        words = [] if is_email else [w for w in re.sub(r"[.]", " ", text).split()
                                     if w.lower().rstrip(".") not in ("dr", "prof", "mr", "ms",
                                                                      "mrs", "miss", "sir")]
        suggest = lk.suggest_teachers(text) if not is_email else []
        defaults = {"type": "teacher", "name": text, "suggest": suggest,
                    "email": lower if is_email else "",
                    "first_name": words[0] if words else "",
                    "last_name": " ".join(words[1:]), "choice": "skip"}
        if is_email:
            defaults["choice"] = "invite"
        elif len(suggest) == 1:
            defaults |= {"choice": "match", "match_id": suggest[0], "guessed": True}
        item = self._item(key, defaults)
        return self._ref(item), key

    def _ref(self, item: dict) -> str:
        """Checks the item's choice; returns what rows should point at."""
        lk = self.lookup
        item["problem"] = ""
        choice = item["choice"]
        if choice == "skip":
            return ""
        if choice == "match":
            pool = {"course": lk.courses, "section": lk.cohorts, "teacher": lk.teachers}
            match_id = item.get("match_id")
            if not isinstance(match_id, int) or match_id not in pool[item["type"]]:
                item["problem"] = f"Choose the {item['type']} to use."
                return item["key"]  # held until it's chosen
            return f"id:{match_id}"
        if item["type"] == "section":
            if not COHORT_CODE.match(item["code"]):
                item["problem"] = ("A section code is up to 16 letters, numbers or - . + /. "
                                   "Use an existing section, or shorten it in the file.")
        elif item["type"] == "course":
            item["title"] = " ".join((item.get("title") or "").split())[:200] or item["code"]
            if not COURSE_CODE.match(item["code"]):
                item["problem"] = ("A course code is up to 32 letters, numbers, dashes or dots. "
                                   "Use an existing course, or fix it in the file.")
            elif item.get("department_id") not in lk.departments:
                item["problem"] = "Choose the department for this course."
        else:
            email = (item.get("email") or "").strip().lower()
            item["email"] = email
            try:
                validate_email(email)
            except ValidationError:
                item["problem"] = "Enter their email to send an invite."
            else:
                if User.objects.filter(email__iexact=email).exists():
                    item["problem"] = "Someone already has that email. Use Match instead."
                elif not (item.get("first_name") or "").strip():
                    item["problem"] = "Enter their first name."
        return item["key"]

    def output(self) -> list[dict]:
        order = {"section": 0, "course": 1, "teacher": 2}
        items = sorted(self.items.values(), key=lambda i: (order[i["type"]], i["key"]))
        for item in items:
            item["resolved"] = not item["problem"]
        return items


def build(institution_id: int, term: AcademicTerm, rows: list[FileRow],
          resolutions: dict | None = None) -> dict:
    lk = _Lookup(institution_id, term)
    missing = _Missing(lk, resolutions or {})
    existing = {
        (m.section_id, m.weekday, m.starts_at): m
        for m in ClassMeeting.objects.filter(section__in=[s.pk for s in lk.subjects.values()])
        .select_related("room", "section__offering__course")
    }
    plan: list[PlanRow] = []
    seen: dict[tuple, str] = {}
    new_subjects: set[str] = set()
    assignments: set[tuple[str, str]] = set()

    for fr in rows:
        label = f"{' '.join(fr.course_code.split()).upper()} · {' '.join(fr.section.split())}"
        if fr.error:
            row = PlanRow(line=fr.line, sheet=fr.sheet, status="error", section=label,
                          message=fr.error, day=fr.raw_day)
            course = lk.course_by_norm.get(norm(fr.course_code))
            subject = course and lk.subjects.get((course.pk, norm(fr.section)))
            row.section_id = subject.pk if subject else None  # keeps its old classes, to be safe
            plan.append(row)
            continue

        base = PlanRow(line=fr.line, sheet=fr.sheet, status="new", section=label,
                       kind=fr.kind, mode=fr.mode, room=fr.room,
                       start=f"{fr.start:%H:%M}", end=f"{fr.end:%H:%M}")
        course_ref, course_key = missing.course(fr.course_code, fr.course_title)
        if course_key:
            base.needs.append(course_key)
        message = ""
        if not course_ref:
            message = f"Skipped: the course {fr.course_code} isn't in CampusVerse."
        elif course_ref.startswith("id:") and not lk.courses[int(course_ref[3:])].is_active:
            message = f"The course {fr.course_code} is archived. Restore it first."
        base.course_ref = course_ref

        subject = None
        if course_ref.startswith("id:"):
            subject = lk.subjects.get((int(course_ref[3:]), norm(fr.section)))
        if subject is not None:
            base.section_id, base.subject_ref = subject.pk, f"id:{subject.pk}"
            base.section = f"{subject.offering.course.code} · {subject.code}"
        elif not message:
            section_ref, section_key = missing.section(fr.section)
            if section_key:
                base.needs.append(section_key)
            if not section_ref:
                message = f"Skipped: the section {fr.section} isn't in CampusVerse."
            elif section_ref.startswith("id:"):
                cohort = lk.cohorts[int(section_ref[3:])]
                if cohort.status != Cohort.Status.ACTIVE:
                    message = f"The section {cohort.code} is archived. Restore it first."
                elif course_ref.startswith("id:"):
                    subject = lk.subjects.get((int(course_ref[3:]), norm(cohort.code)))
                    if subject is not None:
                        base.section_id, base.subject_ref = subject.pk, f"id:{subject.pk}"
            if not message and not base.subject_ref:
                base.subject_ref = f"new:{course_ref}|{section_ref}"

        # Teachers: added to the subject; nobody is removed from it.
        for name in fr.teachers:
            ref, key = missing.teacher(name)
            if key:
                base.needs.append(key)
            if ref:
                base.teacher_refs.append(ref)
                who = lk.teachers.get(int(ref[3:])) if ref.startswith("id:") else None
                base.teachers.append(who.get_full_name() or who.email if who else name)

        if message:
            for day in fr.days:
                plan.append(PlanRow(**{**asdict(base), "day": DAY_LABEL[day],
                                       "status": "error", "message": message}))
            continue

        if base.mode == "in_person" and base.room:
            room = lk.rooms.get(base.room.lower())
            if room is None:
                base.new_room = base.room
            else:
                base.room_id, base.room = room.pk, room.code
        if base.subject_ref.startswith("new:"):
            new_subjects.add(base.subject_ref)
        for t in base.teacher_refs:
            if not (base.section_id and t.startswith("id:")
                    and (base.section_id, int(t[3:])) in lk.assigned):
                assignments.add((base.subject_ref, t))

        for day in fr.days:
            row = PlanRow(**{**asdict(base), "day": DAY_LABEL[day]})
            plan.append(row)
            key = (row.subject_ref, day, fr.start)
            if key in seen:
                row.status, row.message = "error", f"Same class as {seen[key]}."
                continue
            seen[key] = fr.where
            if row.section_id is None:
                continue
            current = existing.get((row.section_id, day, fr.start))
            if current is None:
                continue
            row.meeting_id = current.pk
            diffs = {
                "end": [f"{current.ends_at:%H:%M}", row.end],
                "room": [current.room.code if current.room else _no_room(current.mode),
                         row.room or _no_room(row.mode)],
                "kind": [current.kind, row.kind],
                "mode": [current.mode, row.mode],
            }
            row.changes = {k: v for k, v in diffs.items() if v[0] != v[1]}
            row.status = "update" if row.changes else "unchanged"

    _pair_and_remove(plan, existing)
    _mark_clashes(plan)

    named = {r.section_id for r in plan if r.section_id}
    not_in_file = [
        f"{m.section.offering.course.code} · {m.section.code} {DAY_LABEL[m.weekday]} "
        f"{m.starts_at:%H:%M}"
        for key, m in existing.items() if key[0] not in named
    ]
    items = missing.output()
    live = {r.subject_ref for r in plan if r.status in ("new", "update", "unchanged")}

    def where(r: PlanRow) -> str:
        if r.mode == "online":
            return "Online"
        if r.room:
            return r.room + (" (new room)" if r.new_room else "")
        return "No room"

    waiting = {i["key"] for i in items if i["problem"]}
    out_rows = []
    for r in plan:
        if r.status != "error" and waiting & set(r.needs):
            r.message = r.message or "Waits for a choice under Missing from CampusVerse."
        detail = " ".join(filter(None, [r.day, r.start and f"{r.start}–{r.end}",
                                        where(r) if r.status != "error" or r.start else ""]))
        if r.teachers:
            detail += " · " + ", ".join(r.teachers)
        out_rows.append(asdict(r) | {"label": r.section, "detail": detail})
    return finish_plan(out_rows, not_in_file, extra={
        "clash": sum(1 for r in plan if r.clash),
        "subjects_added": len(new_subjects & live),
        "teachers_assigned": len({a for a in assignments if a[0] in live}),
        "missing": len(items),
        "unresolved": sum(1 for i in items if not i["resolved"] and i["rows"]),
        "to_create": sum(1 for i in items if i["choice"] in ("create", "invite")),
    }) | {"missing": items}


def _no_room(mode: str) -> str:
    return "Online" if mode == "online" else "No room"


def _pair_and_remove(plan: list[PlanRow], existing: dict) -> None:
    """For each existing subject in the file: a new row and a class of the subject the file no
    longer lists are the same class at a new day or time (paired on the same day first, then by
    the nearest time), so it's updated in place. What's left of the subject's old classes is
    removed, unless one of the subject's rows has an error (it could be that class: kept, to be
    safe)."""
    day_of = {label: i for i, label in enumerate(DAY_LABEL)}
    matched = {r.meeting_id for r in plan if r.meeting_id}
    errored = {r.section_id for r in plan if r.status == "error" and r.section_id}
    named = {r.section_id for r in plan if r.section_id}

    def minutes(t: time) -> int:
        return t.hour * 60 + t.minute

    for section_id in named:
        left = sorted((m for m in existing.values()
                       if m.section_id == section_id and m.pk not in matched),
                      key=lambda m: (m.weekday, m.starts_at))
        fresh = sorted((r for r in plan if r.section_id == section_id and r.status == "new"),
                       key=lambda r: (day_of[r.day], r.start))
        pairs: list[tuple[PlanRow, ClassMeeting]] = []
        for row in list(fresh):  # same day first, the nearest time
            same_day = [m for m in left if m.weekday == day_of[row.day]]
            if same_day:
                want = minutes(time.fromisoformat(row.start))
                m = min(same_day, key=lambda m: abs(minutes(m.starts_at) - want))
                pairs.append((row, m))
                left.remove(m)
                fresh.remove(row)
        for row in fresh:  # then another day: the nearest time, then the nearest day
            if not left:
                break
            want, day = minutes(time.fromisoformat(row.start)), day_of[row.day]
            m = min(left, key=lambda m: (abs(minutes(m.starts_at) - want), abs(m.weekday - day)))
            pairs.append((row, m))
            left.remove(m)
        for row, m in pairs:
            row.meeting_id = m.pk
            diffs = {
                "day": [DAY_LABEL[m.weekday], row.day],
                "start": [f"{m.starts_at:%H:%M}", row.start],
                "end": [f"{m.ends_at:%H:%M}", row.end],
                "room": [m.room.code if m.room else _no_room(m.mode),
                         row.room if row.mode == "in_person" and row.room else _no_room(row.mode)],
                "kind": [m.kind, row.kind],
                "mode": [m.mode, row.mode],
            }
            row.changes = {k: v for k, v in diffs.items() if v[0] != v[1]}
            row.status = "update"
        if section_id in errored:
            continue
        for m in left:
            plan.append(PlanRow(
                line=0, status="remove",
                section=f"{m.section.offering.course.code} · {m.section.code}",
                day=DAY_LABEL[m.weekday], start=f"{m.starts_at:%H:%M}",
                end=f"{m.ends_at:%H:%M}", room=m.room.code if m.room else "", kind=m.kind,
                mode=m.mode, meeting_id=m.pk, section_id=section_id,
                subject_ref=f"id:{section_id}",
                message="Not in the file any more: this class is removed from the timetable.",
            ))


def _mark_clashes(plan: list[PlanRow]) -> None:
    """Room clashes in the resulting timetable (warnings: the timetable team decides). The same
    course at the same time in the same room for several sections is one shared class, not a
    clash."""
    by_slot: dict[tuple, list[PlanRow]] = {}
    for row in plan:
        room_key = row.room_id or (row.new_room and f"new:{row.new_room.lower()}")
        if row.status in ("new", "update", "unchanged") and room_key:
            by_slot.setdefault((room_key, row.day), []).append(row)
    for group in by_slot.values():
        group.sort(key=lambda x: x.start)
        for i, a in enumerate(group):
            for b in group[i + 1:]:
                if b.start >= a.end:
                    continue
                if (a.course_ref and a.course_ref == b.course_ref
                        and (a.start, a.end) == (b.start, b.end)):
                    continue  # one class taught to several sections together
                a.clash = a.clash or f"Same room as {b.section} at {b.start}."
                b.clash = b.clash or f"Same room as {a.section} at {a.start}."


def signature(plan: dict) -> list:
    rows = [
        (r["status"], r["section_id"], r["subject_ref"], r["day"], r["start"], r["end"],
         r["room_id"], r["kind"], r["mode"], r["meeting_id"], r.get("new_room", ""),
         r["teacher_refs"])
        for r in plan["rows"] if r["status"] in ("new", "update", "remove", "unchanged")
    ]
    items = [
        (i["key"], i["choice"], i.get("match_id"), i.get("department_id"), i.get("title"),
         i.get("email"), i.get("first_name"), i.get("last_name"), i.get("code"))
        for i in plan.get("missing", [])
    ]
    return [rows, items]


def clean_resolutions(plan: dict, choices: dict) -> dict:
    """What an admin may set for each missing item: only known keys and fields, in range."""
    known = {i["key"]: i["type"] for i in plan.get("missing", [])}
    cleaned = {}
    for key, value in (choices or {}).items():
        if key not in known or not isinstance(value, dict):
            continue
        kind = known[key]
        choice = value.get("choice")
        if choice not in CHOICES[kind]:
            raise ValidationError("Choose what to do with each missing item.")
        entry: dict = {"choice": choice}
        if choice == "match":
            try:
                entry["match_id"] = int(value.get("match_id"))
            except (TypeError, ValueError):
                entry["match_id"] = None
        if kind == "course" and choice == "create":
            dept = value.get("department_id")
            entry["department_id"] = int(dept) if str(dept or "").isdigit() else None
            entry["title"] = " ".join(str(value.get("title") or "").split())[:200]
        if kind == "teacher" and choice == "invite":
            for name in ("email", "first_name", "last_name"):
                entry[name] = " ".join(str(value.get(name) or "").split())[:150]
        cleaned[key] = entry
    return cleaned


def apply(run, plan: dict, actor) -> dict:
    from . import people, structure

    if plan["summary"].get("unresolved"):
        raise ValidationError("Some missing items still need a choice. Finish them first.")
    created: dict[str, int] = {}
    counts = {"sections_created": 0, "courses_created": 0, "teachers_invited": 0}
    colors = Course.Color.values
    live = {r["subject_ref"] for r in plan["rows"] if r["status"] in ("new", "update",
                                                                       "unchanged")}
    used = {k for r in plan["rows"] if r["subject_ref"] in live for k in r.get("needs", [])}
    for item in plan.get("missing", []):
        if item["key"] not in used or item["choice"] not in ("create", "invite"):
            continue
        if item["type"] == "section":
            from .cohorts import save_cohort

            cohort = save_cohort(actor, None, program_id=None, code=item["code"])
            created[item["key"]] = cohort.pk
            counts["sections_created"] += 1
        elif item["type"] == "course":
            course = structure.save_course(
                actor, None, department_id=item["department_id"], code=item["code"],
                title=item["title"], color=colors[sum(map(ord, item["code"])) % len(colors)],
                credit_hours=3, is_active=True,
            )
            created[item["key"]] = course.pk
            counts["courses_created"] += 1
        else:
            person = people.invite(actor, email=item["email"], first_name=item["first_name"],
                                   last_name=item.get("last_name") or "", kind=User.Kind.TEACHER)
            created[item["key"]] = person.pk
            counts["teachers_invited"] += 1

    def resolve(ref: str) -> int:
        return int(ref[3:]) if ref.startswith("id:") else created[ref]

    subjects: dict[str, int] = {}
    for ref in sorted(live):
        if ref.startswith("id:"):
            subjects[ref] = int(ref[3:])
        elif ref.startswith("new:"):
            course_ref, section_ref = ref[4:].split("|")
            section = structure.create_section(actor, course_id=resolve(course_ref),
                                               term_id=run.term_id,
                                               cohort_id=resolve(section_ref))
            subjects[ref] = section.pk

    created_n = updated = removed = 0
    rooms_added: dict[str, int] = {}
    for r in plan["rows"]:
        if r["status"] == "remove":
            # Its attendance stays (as a class no longer on the timetable); its coming changes
            # and waiting requests are closed first, and their requesters told.
            gone = ClassMeeting.objects.filter(pk=r["meeting_id"]).first()
            if gone is not None:
                slot_changing(gone, removed=True, actor=actor)
                gone.delete()
            removed += 1
            continue
        if r["status"] not in ("new", "update"):
            continue
        if r.get("new_room") and not r["room_id"]:
            code = r["new_room"].strip()
            if code.lower() not in rooms_added:
                room = Room.objects.filter(institution_id=run.institution_id,
                                           code__iexact=code).first()
                if room is None:
                    room = Room.objects.create(institution_id=run.institution_id, code=code)
                rooms_added[code.lower()] = room.pk
            r["room_id"] = rooms_added[code.lower()]
        values = {"weekday": DAY_LABEL.index(r["day"]),
                  "starts_at": time.fromisoformat(r["start"]),
                  "ends_at": time.fromisoformat(r["end"]), "room_id": r["room_id"],
                  "kind": r["kind"], "mode": r["mode"], "last_import": run}
        if r["status"] == "new":
            ClassMeeting.objects.create(institution_id=run.institution_id,
                                        section_id=subjects[r["subject_ref"]], **values)
            created_n += 1
        else:
            meeting = ClassMeeting.objects.get(pk=r["meeting_id"])
            moved = (values["weekday"], values["starts_at"], values["ends_at"]) != (
                meeting.weekday, meeting.starts_at, meeting.ends_at)
            if moved:
                slot_changing(meeting, removed=False, actor=actor)
            for k, v in values.items():
                setattr(meeting, k, v)
            meeting.save()  # keeps simple-history records of every changed class
            if moved:
                tell_new_slot(meeting, actor=actor)
            updated += 1

    assigned = 0
    pairs = {(r["subject_ref"], t) for r in plan["rows"] if r["subject_ref"] in live
             for t in r["teacher_refs"]}
    for subject_ref, teacher_ref in sorted(pairs):
        section = Section.objects.select_related("offering__course").get(
            pk=subjects[subject_ref])
        teacher_id = resolve(teacher_ref)
        if not TeacherAssignment.objects.filter(section=section, teacher_id=teacher_id).exists():
            structure.assign_teacher(actor, section, teacher_id)
            assigned += 1

    # Classes the file confirmed as they are count as synchronized too (FR-SCH-06).
    confirmed = [r["meeting_id"] for r in plan["rows"] if r["status"] == "unchanged"]
    ClassMeeting.objects.filter(pk__in=confirmed).update(last_import=run)
    return {"created": created_n, "updated": updated, "removed": removed,
            "confirmed": len(confirmed), "skipped": plan["summary"]["error"],
            "rooms_added": len(rooms_added),
            "subjects_added": sum(1 for k in subjects if k.startswith("new:")),
            "teachers_assigned": assigned, **counts}
