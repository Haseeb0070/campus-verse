"""Days with no classes, set by a college's admins (Manage → Timetable): exams, holidays, events.
Classes those days show as off (apps.scheduling.services.expand), and everyone affected gets an
important notice, withdrawn again if the days are removed."""

from datetime import date, timedelta

from django.core.exceptions import ValidationError
from django.db import transaction

from apps.academic.models import Cohort, Section
from apps.administration.people import require_admin
from apps.core.models import AudienceScope
from apps.governance import audit

from .models import NoClassDay


def when(off: NoClassDay) -> str:
    if off.starts_on == off.ends_on:
        return f"{off.starts_on:%a %d %b}"
    return f"{off.starts_on:%a %d %b} to {off.ends_on:%a %d %b}"


def upcoming(admin) -> list[NoClassDay]:
    """From a month ago on, soonest first."""
    require_admin(admin)
    since = date.today() - timedelta(days=30)
    return list(NoClassDay.objects.filter(institution_id=admin.institution_id, ends_on__gte=since)
                .prefetch_related("cohorts").select_related("created_by"))


@transaction.atomic
def add(admin, *, starts_on: date, ends_on: date, reason: str, cohort_ids: list[int],
        notify: bool = True) -> NoClassDay:
    require_admin(admin)
    reason = reason.strip()
    if not reason:
        raise ValidationError("Say why there are no classes (e.g. Mid-term exams).")
    if len(reason) > 120:
        raise ValidationError("Keep the reason under 120 characters.")
    if ends_on < starts_on:
        raise ValidationError("The last day can't be before the first.")
    if (ends_on - starts_on).days > 92:
        raise ValidationError("Set at most three months at a time.")
    cohorts = list(Cohort.objects.filter(pk__in=cohort_ids, institution_id=admin.institution_id))
    if len(cohorts) != len(set(cohort_ids)):
        raise ValidationError("Choose classes from your college.")
    off = NoClassDay.objects.create(institution_id=admin.institution_id, starts_on=starts_on,
                                    ends_on=ends_on, reason=reason, created_by=admin)
    off.cohorts.set(cohorts)
    if notify:
        off.notice = _tell(admin, off, cohorts)
        off.save(update_fields=["notice"])
    audit.record(actor=admin, action="timetable.days_off_added", target=off,
                 changes={"from": str(starts_on), "to": str(ends_on), "reason": reason,
                          "classes": [c.code for c in cohorts] or "whole college"})
    return off


def _tell(admin, off: NoClassDay, cohorts):
    from apps.notices.models import Notice
    from apps.notices.services import publish_notice

    if cohorts:
        sections = Section.objects.filter(cohort__in=cohorts,
                                          offering__term__ends_on__gte=off.starts_on,
                                          offering__term__starts_on__lte=off.ends_on)
        targets = [(AudienceScope.SECTION.value, s.pk) for s in sections]
        if not targets:
            return None
    else:
        targets = [(AudienceScope.INSTITUTION.value, admin.institution_id)]
    title = f"No classes on {when(off)}"
    return publish_notice(
        author=admin,
        notice=Notice(title=title[:200], body=f"{off.reason}. Classes are off on your timetable "
                      "for these days.", priority=Notice.Priority.IMPORTANT),
        targets=targets,
    )


@transaction.atomic
def remove(admin, off: NoClassDay) -> None:
    """Classes are on again; the notice about the days off is withdrawn."""
    require_admin(admin)
    if off.notice_id:
        off.notice.delete()
    audit.record(actor=admin, action="timetable.days_off_removed", target=off,
                 changes={"from": str(off.starts_on), "to": str(off.ends_on),
                          "reason": off.reason})
    off.delete()
