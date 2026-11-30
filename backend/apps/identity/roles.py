from django.conf import settings

from .models import RoleAssignment

Role = RoleAssignment.Role


def is_platform_owner(user) -> bool:
    """Who runs CampusVerse itself, above every college: Django superusers, and the emails in
    the PLATFORM_OWNERS setting (so no one's address is written into the code)."""
    if not getattr(user, "is_authenticated", False) or not user.is_active:
        return False
    owners = {e.strip().lower() for e in settings.CAMPUSVERSE_PLATFORM_OWNERS if e.strip()}
    return user.is_superuser or user.email.lower() in owners


def is_institution_admin(user) -> bool:
    if not user.is_authenticated or user.institution_id is None:
        return False
    return RoleAssignment.objects.filter(
        user=user, role=Role.INSTITUTION_ADMIN, institution_id=user.institution_id
    ).exists()


def coordinated_department_ids(user) -> set[int]:
    if not user.is_authenticated or user.institution_id is None:
        return set()
    return set(
        RoleAssignment.objects.filter(
            user=user,
            role=Role.DEPARTMENT_COORDINATOR,
            institution_id=user.institution_id,
            department__isnull=False,
        ).values_list("department_id", flat=True)
    )
