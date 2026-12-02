/** Every Manage page, grouped the way admins think about the work. The mobile app keeps the
 *  same groups and order (mobile/src/app/manage/index.tsx). */
export interface ManageLink {
  href: string;
  label: string;
  detail: string;
  /** Department coordinators see it too. */
  coordinators?: boolean;
  /** Only department coordinators see it (admins have the campus-wide page instead). */
  coordinatorsOnly?: boolean;
}

export interface ManageGroup {
  title: string;
  links: ManageLink[];
}

export const manageGroups: ManageGroup[] = [
  {
    title: "People",
    links: [
      { href: "/manage/people", label: "People", detail: "Accounts, invites and roles" },
      { href: "/manage/requests", label: "Record fixes", detail: "People asking to fix a wrong name, email or class" },
      { href: "/manage/department/people", label: "Department people", detail: "Students and teachers in your departments", coordinators: true, coordinatorsOnly: true },
    ],
  },
  {
    title: "Classes",
    links: [
      { href: "/manage/academic", label: "Sections & subjects", detail: "Departments, courses, sections and teachers", coordinators: true },
      { href: "/manage/timetable", label: "Timetable", detail: "The regular week of classes and rooms", coordinators: true },
      { href: "/manage/days-off", label: "Days off", detail: "Exams and holidays: days with no classes", coordinators: true },
      { href: "/manage/import", label: "Imports & sync", detail: "Bring in timetable, people and class lists" },
    ],
  },
  {
    title: "Insights",
    links: [
      { href: "/manage/reports", label: "Reports", detail: "Attendance, marks and activity" },
      { href: "/manage/department/reports", label: "Department report", detail: "Attendance and marks in your departments", coordinators: true, coordinatorsOnly: true },
      { href: "/manage/audit", label: "Audit log", detail: "Every change, who made it and when" },
    ],
  },
  {
    title: "Campus",
    links: [{ href: "/manage/theme", label: "Look and theme", detail: "Colours, cards and the in-app guide" }],
  },
];

/** The groups this person can use, with empty groups left out. */
export function manageGroupsFor(admin: boolean): ManageGroup[] {
  return manageGroups
    .map((g) => ({ ...g, links: g.links.filter((l) => (admin ? !l.coordinatorsOnly : l.coordinators)) }))
    .filter((g) => g.links.length > 0);
}
