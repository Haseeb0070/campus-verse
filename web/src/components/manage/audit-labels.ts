/**
 * Plain words for the audit log's action codes (see `audit.record(action=...)` across
 * backend/apps). Codes not listed here fall back to a readable version of the code itself.
 */
const LABELS: Record<string, string> = {
  "assignment.created": "Created an assignment",
  "assignment.deleted": "Deleted an assignment",
  "assignment.published": "Published an assignment",
  "assignment.updated": "Edited an assignment",
  "attendance.corrected": "Corrected attendance",
  "attendance.settings": "Changed attendance settings",
  "attendance.taken": "Took attendance",
  "chat.message_removed": "Removed a chat message",
  "classrep.assigned": "Chose a CR/GR",
  "classrep.attendance_changed": "Changed CR/GR attendance access",
  "classrep.carried": "Carried CR/GR into a new term",
  "classrep.removed": "Removed a CR/GR",
  "classrep.replaced": "Replaced a CR/GR",
  "classrep.requested": "CR/GR asked for a change",
  "classrep.setting": "Changed CR/GR settings",
  "classrep.undone": "Undid a CR/GR change",
  "cohort.created": "Added a section",
  "cohort.student_removed": "Removed a student from a section",
  "cohort.students_added": "Added students to a section",
  "correction.resolved": "Fixed a record",
  "correction.declined": "Declined a record fix",
  "course.saved": "Saved a course",
  "department.saved": "Saved a department",
  "event.cancelled": "Cancelled an event",
  "event.created": "Added an event",
  "event.moved": "Moved an event",
  "event.updated": "Edited an event",
  "grade.recorded": "Recorded a grade",
  "grades.released": "Released grades",
  "import.applied": "Applied an import",
  "import.discarded": "Discarded an import",
  "import.previewed": "Previewed an import",
  "import.resolved": "Resolved an import problem",
  "institution.roll_numbers": "Changed roll number settings",
  "institution.theme_changed": "Changed the theme",
  "moderation.dismiss": "Dismissed a report",
  "moderation.hide": "Hid a post",
  "moderation.remove": "Removed a post",
  "moderation.restore": "Restored a post",
  "notice.archived": "Archived a notice",
  "notice.edited": "Edited a notice",
  "notice.published": "Published a notice",
  "notice.schedule_skipped": "Skipped a scheduled notice",
  "notice.scheduled": "Scheduled a notice",
  "notice.unscheduled": "Cancelled a scheduled notice",
  "person.activated": "Reactivated a person",
  "person.deactivated": "Deactivated a person",
  "person.invite_resent": "Resent an invite",
  "person.invited": "Invited a person",
  "person.kind_changed": "Changed a person's type",
  "person.password_reset_sent": "Sent a password reset",
  "person.two_step_reset": "Reset two-step sign-in",
  "person.updated": "Edited a person",
  "profile.updated": "Updated their profile",
  "program.saved": "Saved a program",
  "resource.archived": "Archived a resource",
  "resource.edited": "Edited a resource",
  "resource.replaced": "Replaced a resource file",
  "resource.shared": "Shared a resource",
  "role.granted": "Granted a role",
  "role.revoked": "Removed a role",
  "schedule.change_undone": "Undid a class change",
  "schedule.changed": "Changed a class",
  "schedule.late": "Marked a class as late",
  "schedule.leave_added": "Added leave",
  "schedule.leave_removed": "Removed leave",
  "section.created": "Added a subject",
  "section.enrollment_changed": "Changed an enrollment",
  "section.students_enrolled": "Enrolled students",
  "section.teacher_assigned": "Added a teacher",
  "section.teacher_removed": "Removed a teacher",
  "section.updated": "Edited a subject",
  "sync_source.failed": "A sync failed",
  "sync_source.saved": "Saved a sync source",
  "term.made_current": "Made a term current",
  "term.saved": "Saved a term",
  "term.started": "Started a term",
  "term.students_carried": "Carried students into a term",
  "timetable.class_added": "Added a class",
  "timetable.class_removed": "Removed a class",
  "timetable.days_off_added": "Set days with no classes",
  "timetable.days_off_removed": "Removed days off",
};

/** "person.kind_changed" → "Person kind changed" when there's no label for it. */
export function auditLabel(action: string) {
  const known = LABELS[action];
  if (known) return known;
  const words = action.replace(/[._]+/g, " ").trim();
  return words ? words[0].toUpperCase() + words.slice(1) : action;
}

/** A changed value, readably: lists as "old → new", objects as "key: value" pairs. */
export function auditValue(v: unknown): string {
  if (v === null || v === undefined || v === "") return "none";
  if (Array.isArray(v)) return v.map(auditValue).join(" → ");
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (typeof v === "object") {
    return Object.entries(v as Record<string, unknown>)
      .map(([k, x]) => `${k.replace(/_/g, " ")}: ${auditValue(x)}`)
      .join(", ");
  }
  return String(v);
}
