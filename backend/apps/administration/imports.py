"""The Smart Sync pipeline (SRS 6.4, 11.4): a table comes in (an upload, or a scheduled fetch
from a SyncSource), each row is validated and matched by a stable key (never by names alone),
and the result is a preview. Nothing changes until it's applied, and the plan is re-checked at
apply time.

A timetable file is the whole weekly timetable of every subject it names: a class whose day or
time changed updates the class it replaces (keeping its attendance and history), and a named
subject's classes that aren't in the file are removed. Subjects the file doesn't name are left
as they are, and reported.

Anything a timetable names that CampusVerse doesn't have yet (a section, a course, a teacher)
is listed in the preview with a choice: create it, use an existing one, or skip it. The admin's
choices are kept on the run and the plan is rebuilt with them (`resolve`).

Kinds: timetable (timetable_file.py reads it, timetable_plan.py plans it), people and
enrollment (import_kinds.py).
"""

import hashlib
import json
from dataclasses import dataclass

from django.core.exceptions import ValidationError
from django.db import transaction
from django.utils import timezone

from apps.academic.models import AcademicTerm
from apps.core.files import store_upload
from apps.governance import audit

from . import timetable_file, timetable_plan
from .models import ImportRun
from .people import require_admin
from .tables import read_table
from .timetable_file import DAY_LABEL  # noqa: F401  (used by timetable.py)

MAX_UPLOAD_BYTES = 10 * 1024 * 1024
TOO_BIG = "The file is larger than 10 MB. Split it, or remove unused sheets and columns."


def current_term(institution_id: int) -> AcademicTerm:
    term = AcademicTerm.objects.filter(institution_id=institution_id, is_current=True).first()
    if term is None:
        raise ValidationError("Mark a term as current before importing.")
    return term


# The pipeline -------------------------------------------------------------------------------


@dataclass
class Kind:
    required: list[str]
    template: str  # header line and example rows
    needs_term: bool
    build: callable  # (institution_id, term, rows, resolutions) -> plan
    signature: callable
    apply: callable  # (run, plan, actor) -> result
    read: callable = None  # (raw, filename) -> rows; default: read_table with `required`


def kinds() -> dict[str, Kind]:
    from . import import_kinds as k

    return {
        ImportRun.Kind.TIMETABLE: Kind(
            [], timetable_file.template_csv(), True, timetable_plan.build,
            timetable_plan.signature, timetable_plan.apply, read=timetable_file.read,
        ),
        ImportRun.Kind.PEOPLE: Kind(
            k.PEOPLE_REQUIRED, k.PEOPLE_TEMPLATE, False,
            lambda i, t, rows, _res: k.build_people(i, t, rows),
            k.people_signature, k.apply_people,
        ),
        ImportRun.Kind.ENROLLMENT: Kind(
            k.ENROLLMENT_REQUIRED, k.ENROLLMENT_TEMPLATE, True,
            lambda i, t, rows, _res: k.build_enrollment(i, t, rows),
            k.enrollment_signature, k.apply_enrollment,
        ),
    }


def kind_of(name: str) -> Kind:
    found = kinds().get(name)
    if found is None:
        raise ValidationError("Unknown kind of import.")
    return found


def _plan_for(kind: str, institution_id: int, term, raw: bytes, filename: str,
              resolutions: dict | None = None) -> dict:
    k = kind_of(kind)
    rows = k.read(raw, filename) if k.read else read_table(raw, filename, k.required)
    return k.build(institution_id, term, rows, resolutions or {})


def _signature(kind: str, plan: dict) -> str:
    actions = kind_of(kind).signature(plan)
    return hashlib.sha256(json.dumps(actions, sort_keys=True, default=str).encode()).hexdigest()


def preview(admin, upload, kind: str = ImportRun.Kind.TIMETABLE, *, source=None) -> ImportRun:
    require_admin(admin)
    k = kind_of(kind)
    name = (upload.name or "").lower()
    if not name.endswith((".csv", ".xlsx")):
        raise ValidationError("Upload a .csv or .xlsx file.")
    if (getattr(upload, "size", None) or 0) > MAX_UPLOAD_BYTES:
        raise ValidationError(TOO_BIG)  # before reading any of it
    term = current_term(admin.institution_id) if k.needs_term else None
    upload.seek(0)
    raw = upload.read(MAX_UPLOAD_BYTES + 1)
    if len(raw) > MAX_UPLOAD_BYTES:
        raise ValidationError(TOO_BIG)
    upload.seek(0)
    plan = _plan_for(kind, admin.institution_id, term, raw, name)  # check before storing
    stored = store_upload(admin, upload)
    run = ImportRun.objects.create(
        institution_id=admin.institution_id, kind=kind, source_file=stored, source=source,
        term=term, plan=plan, plan_signature=_signature(kind, plan), created_by=admin,
    )
    audit.record(actor=admin, action="import.previewed", target=run,
                 changes=plan["summary"] | ({"source": source.name} if source else {}))
    return run


@transaction.atomic
def apply(admin, run: ImportRun) -> ImportRun:
    require_admin(admin)
    run = ImportRun.objects.select_for_update().get(pk=run.pk)
    if run.status != ImportRun.Status.PREVIEW:
        raise ValidationError("This import was already applied or discarded.")
    if kind_of(run.kind).needs_term:
        current = AcademicTerm.objects.filter(institution_id=run.institution_id,
                                              is_current=True).values_list("pk", flat=True)
        if run.term_id is None or run.term_id not in set(current):
            raise ValidationError(
                "The current term changed since this preview. Upload the file again to import "
                "into the current term."
            )
    fresh = _replan(run)
    if _signature(run.kind, fresh) != run.plan_signature:
        raise ValidationError(
            "The data changed since this preview. Upload the file again to review the new "
            "differences."
        )
    run.result = kind_of(run.kind).apply(run, fresh, admin)
    run.status = ImportRun.Status.APPLIED
    run.applied_at = timezone.now()
    run.applied_by = admin
    run.save()
    audit.record(actor=admin, action="import.applied", target=run, changes=run.result)
    return run


def _replan(run: ImportRun) -> dict:
    with run.source_file.file.open("rb") as f:
        return _plan_for(run.kind, run.institution_id, run.term, f.read(),
                         run.source_file.original_name, run.resolutions)


@transaction.atomic
def resolve(admin, run: ImportRun, choices: dict) -> ImportRun:
    """Saves the admin's choices for missing items (create, match or skip) and rebuilds the
    preview with them. Nothing is created until the import is applied."""
    require_admin(admin)
    run = ImportRun.objects.select_for_update().get(pk=run.pk)
    if run.status != ImportRun.Status.PREVIEW:
        raise ValidationError("This import was already applied or discarded.")
    if run.kind != ImportRun.Kind.TIMETABLE:
        raise ValidationError("Only timetable imports have missing items to choose for.")
    cleaned = timetable_plan.clean_resolutions(run.plan, choices)
    run.resolutions = run.resolutions | cleaned
    run.plan = _replan(run)
    run.plan_signature = _signature(run.kind, run.plan)
    run.save(update_fields=["resolutions", "plan", "plan_signature", "updated_at"])
    audit.record(actor=admin, action="import.resolved", target=run,
                 changes={"choices": cleaned, "summary": run.plan["summary"]})
    return run


@transaction.atomic
def discard(admin, run: ImportRun) -> ImportRun:
    require_admin(admin)
    run = ImportRun.objects.select_for_update().get(pk=run.pk)
    if run.status != ImportRun.Status.PREVIEW:
        raise ValidationError("Only an import waiting for review can be discarded.")
    run.status = ImportRun.Status.DISCARDED
    run.save(update_fields=["status", "updated_at"])
    audit.record(actor=admin, action="import.discarded", target=run)
    return run
