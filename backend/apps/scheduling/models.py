from django.conf import settings
from django.db import models
from simple_history.models import HistoricalRecords

from apps.core.models import InstitutionScopedModel


class Room(InstitutionScopedModel):
    code = models.CharField(max_length=32)  # "B-204"
    building = models.CharField(max_length=100, blank=True)
    capacity = models.PositiveIntegerField(null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["institution", "code"], name="uniq_room_code")
        ]

    def __str__(self):
        return self.code


class ClassMeeting(InstitutionScopedModel):
    """A weekly slot for a section, e.g. CS-301 · 3B every Thursday 10:30–11:50 in B-204.

    Times are local to the institution's timezone. A meeting runs for the section's term.
    """

    class Weekday(models.IntegerChoices):
        MONDAY = 0
        TUESDAY = 1
        WEDNESDAY = 2
        THURSDAY = 3
        FRIDAY = 4
        SATURDAY = 5
        SUNDAY = 6

    class Mode(models.TextChoices):
        IN_PERSON = "in_person"
        ONLINE = "online"

    class Kind(models.TextChoices):
        LECTURE = "lecture"
        LAB = "lab"
        TUTORIAL = "tutorial"

    section = models.ForeignKey(
        "academic.Section", on_delete=models.CASCADE, related_name="meetings"
    )
    weekday = models.PositiveSmallIntegerField(choices=Weekday.choices)
    starts_at = models.TimeField()
    ends_at = models.TimeField()
    kind = models.CharField(max_length=16, choices=Kind.choices, default=Kind.LECTURE)
    mode = models.CharField(max_length=16, choices=Mode.choices, default=Mode.IN_PERSON)
    room = models.ForeignKey(Room, null=True, blank=True, on_delete=models.SET_NULL)
    online_url = models.URLField(blank=True)
    # The import that last confirmed this class, so timetables can say where it came from and
    # when it was last synchronized (FR-SCH-06). Blank: entered by hand.
    last_import = models.ForeignKey(
        "administration.ImportRun", null=True, blank=True, on_delete=models.SET_NULL,
        related_name="+",
    )
    history = HistoricalRecords()

    class Meta:
        indexes = [models.Index(fields=["section", "weekday"])]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(ends_at__gt=models.F("starts_at")),
                name="meeting_ends_after_start",
            )
        ]

    def __str__(self):
        return f"{self.section} · {self.get_weekday_display()} {self.starts_at:%H:%M}"


class ScheduleChange(InstitutionScopedModel):
    """A one-off change to one occurrence of a meeting: cancelled, moved, or a new room."""

    class Status(models.TextChoices):
        CANCELLED = "cancelled"
        MOVED = "moved"
        ROOM_CHANGED = "room_changed"

    meeting = models.ForeignKey(ClassMeeting, on_delete=models.CASCADE, related_name="changes")
    date = models.DateField(help_text="Date of the occurrence being changed")
    status = models.CharField(max_length=16, choices=Status.choices)
    new_date = models.DateField(null=True, blank=True)
    new_starts_at = models.TimeField(null=True, blank=True)
    new_ends_at = models.TimeField(null=True, blank=True)
    new_room = models.ForeignKey(
        Room, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    note = models.CharField(max_length=200, blank=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    # The notice that told the class, withdrawn when the change is undone or replaced.
    notice = models.ForeignKey("notices.Notice", null=True, blank=True,
                               on_delete=models.SET_NULL, related_name="+")
    history = HistoricalRecords()

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["meeting", "date"], name="uniq_change_per_occurrence")
        ]

    def __str__(self):
        return f"{self.meeting} on {self.date}: {self.get_status_display()}"


class LateNotice(InstitutionScopedModel):
    """The teacher is running late for one occurrence of a class; students are told."""

    meeting = models.ForeignKey(ClassMeeting, on_delete=models.CASCADE, related_name="+")
    date = models.DateField()
    minutes = models.PositiveSmallIntegerField()
    note = models.CharField(max_length=200, blank=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+"
    )

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["meeting", "date"], name="one_late_notice_per_class")
        ]

    def __str__(self):
        return f"{self.meeting} on {self.date}: {self.minutes} min late"


class NoClassDay(InstitutionScopedModel):
    """Days with no classes (exams, a holiday, an event): a single date or a range, for the whole
    college (admins), one department (its coordinators, or admins) or only some classes. Classes
    on those days show as off with the reason, reminders aren't sent, and nothing about them can
    be changed, nor a class moved into them."""

    starts_on = models.DateField()
    ends_on = models.DateField()
    reason = models.CharField(max_length=120)
    # Neither: the whole college. A department: its subjects' classes. Classes (cohorts): only
    # those (a coordinator's are inside their department, which is set too).
    department = models.ForeignKey("academic.Department", null=True, blank=True,
                                   on_delete=models.CASCADE, related_name="+")
    cohorts = models.ManyToManyField("academic.Cohort", blank=True, related_name="+")
    # The notice that told everyone, withdrawn if the days are removed.
    notice = models.ForeignKey("notices.Notice", null=True, blank=True,
                               on_delete=models.SET_NULL, related_name="+")
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )

    class Meta:
        ordering = ["starts_on"]
        constraints = [
            models.CheckConstraint(condition=models.Q(ends_on__gte=models.F("starts_on")),
                                   name="no_class_days_in_order")
        ]

    def __str__(self):
        return f"{self.starts_on}–{self.ends_on}: {self.reason}"

    def applies_to(self, cohort_id, department_id) -> bool:
        """Whether a class of this cohort, in a subject of this department, falls under it."""
        ids = {c.pk for c in self.cohorts.all()}
        if ids:
            return cohort_id in ids
        return self.department_id is None or self.department_id == department_id

    def covers(self, day, cohort_id, department_id) -> bool:
        """Whether a class of this cohort, in a subject of this department, is off that day."""
        if not self.starts_on <= day <= self.ends_on:
            return False
        ids = {c.pk for c in self.cohorts.all()}
        if ids:
            return cohort_id in ids
        return self.department_id is None or self.department_id == department_id


class TeacherLeave(InstitutionScopedModel):
    """A teacher is on leave for a day or a few: every class they teach those days is cancelled,
    and their students get an important notice, withdrawn again if the leave is taken back."""

    teacher = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE,
                                related_name="leaves")
    starts_on = models.DateField()
    ends_on = models.DateField()
    reason = models.CharField(max_length=120, blank=True)
    # The notice that told the classes, withdrawn if the leave is removed.
    notice = models.ForeignKey("notices.Notice", null=True, blank=True,
                               on_delete=models.SET_NULL, related_name="+")

    class Meta:
        ordering = ["starts_on"]
        indexes = [models.Index(fields=["teacher", "ends_on"])]
        constraints = [
            models.CheckConstraint(condition=models.Q(ends_on__gte=models.F("starts_on")),
                                   name="teacher_leave_in_order")
        ]

    def __str__(self):
        return f"{self.teacher} on leave {self.starts_on}–{self.ends_on}"
