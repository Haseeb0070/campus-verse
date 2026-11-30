from django.db.models.signals import post_delete, post_save
from django.dispatch import receiver

from apps.core.audience import invalidate_context

from .models import SectionEnrollment, TeacherAssignment


def _cut_live_access(user_id: int, section_id: int) -> None:
    from apps.chat.services import section_access_removed  # chat imports this app's models

    section_access_removed([user_id], [section_id])


@receiver([post_save, post_delete], sender=SectionEnrollment)
def enrollment_changed(sender, instance, **kwargs):
    invalidate_context(instance.student_id)
    if kwargs.get("signal") is post_delete or instance.status != SectionEnrollment.Status.ACTIVE:
        _cut_live_access(instance.student_id, instance.section_id)


@receiver([post_save, post_delete], sender=TeacherAssignment)
def assignment_changed(sender, instance, **kwargs):
    invalidate_context(instance.teacher_id)
    if kwargs.get("signal") is post_delete:
        _cut_live_access(instance.teacher_id, instance.section_id)
