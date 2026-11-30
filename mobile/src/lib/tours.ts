import type { Me } from "@/lib/types";

/*
 * The guided tours, in chapters. A step opens a page (`go`), points at something on it (`target`,
 * a `data-tour` key; "nav:/feed" is that page's menu item), or speaks from the middle of the screen
 * when there's nothing to point at. A "try it" step moves on when the person taps the thing; Next
 * always works too, so nobody gets stuck. A copy of web/src/components/tour/steps.ts: keep the two
 * the same. mobileTarget() below turns a step's web target into the app's tab or More row.
 */

export type TourKey = "student" | "teacher" | "rep" | "admin";

export interface Step {
  chapter: string;
  title: string;
  text: string;
  go?: string;
  target?: string;
  tryIt?: boolean;
}

export interface Tour {
  key: TourKey;
  steps: Step[];
}

const welcome = (who: string): Step => ({
  chapter: "Welcome",
  title: "Hi, I'm your guide",
  text: `I'll show you around CampusVerse ${who}, one thing at a time. It takes about two minutes. Skip any part you already know, or the whole tour.`,
});

const account: Step[] = [
  { chapter: "Your account", go: "/notifications", target: "nav:/notifications", title: "Notifications",
    text: "Everything that happened while you were away: class changes, new work, notices, marks and messages." },
  { chapter: "Your account", go: "/profile", target: "nav:/profile", title: "Profile and settings",
    text: "Light or dark, your name, and which notifications and lecture reminders you get. Change your password and turn on two-step sign-in here too." },
  { chapter: "Your account", target: "verse", title: "Ask me anything",
    text: "I'll be waiting in the corner. Tap me any time to ask about your day, your work or how something works." },
];

const studentSteps: Step[] = [
  welcome("as a student"),
  { chapter: "Your day", go: "/today", target: "nav:/today", title: "Today",
    text: "Your next class and its room, work that's due soon, new notices and recent chats, all on the first screen." },
  { chapter: "Your day", title: "Lecture reminders",
    text: "About 10 minutes before each class you get a reminder with the room. You can turn reminders off in Profile." },
  { chapter: "Your week", target: "nav:/timetable", tryIt: true, title: "Try it: open your timetable",
    text: "Tap Timetable. Every class of the week is there in order, with room changes and cancellations as they happen." },
  { chapter: "Your week", go: "/timetable", target: "nav:/timetable", title: "When something changes",
    text: "If a class is moved, cancelled or the teacher is running late, it shows here straight away and you get a notification." },
  { chapter: "Your week", go: "/calendar", target: "nav:/calendar", title: "Calendar",
    text: "Events, exams and holidays for your college and your classes." },
  { chapter: "Talking", target: "nav:/chat", tryIt: true, title: "Try it: open Chat",
    text: "Tap Chat. Every subject has its own chat with your teacher and classmates in it." },
  { chapter: "Talking", go: "/chat", target: "nav:/chat", title: "Private messages",
    text: "You can also message someone one to one. Your first message is a request: once they accept, you can both write freely. Mute any chat you don't want notifications from." },
  { chapter: "Talking", go: "/search", target: "nav:/search", title: "Search",
    text: "Find people, messages, notices and work from one box." },
  { chapter: "Your college", go: "/notices", target: "nav:/notices", title: "Notices",
    text: "Announcements from your teachers, department and college. Important ones are pinned at the top." },
  { chapter: "Your college", target: "nav:/feed", tryIt: true, title: "Try it: open the Feed",
    text: "Tap Feed. It's your college's own space for posts and questions." },
  { chapter: "Your college", go: "/feed", target: "nav:/feed", title: "The Feed",
    text: "Post, ask a question, like and comment. If something isn't right, report it and the moderators take a look." },
  { chapter: "Your college", go: "/resources", target: "nav:/resources", title: "Resources",
    text: "Slides, notes and readings your teachers share, by subject." },
  { chapter: "Your studies", go: "/assignments", target: "nav:/assignments", title: "Assignments",
    text: "Work that's set for you, with deadlines. Open one to hand in your files before it's due, and see your mark once it's released." },
  { chapter: "Your studies", go: "/progress", target: "nav:/progress", title: "Marks and attendance",
    text: "Your marks and attendance in every subject. Below 75% attendance is shown in red, so you know in time." },
  ...account,
  { chapter: "Done", title: "You're all set",
    text: "That's everything. You can take this tour again from Profile whenever you like." },
];

const repSteps: Step[] = [
  { chapter: "Being CR or GR", title: "You're a class representative",
    text: "As CR or GR you act for your whole class in every subject. Here's what that lets you do." },
  { chapter: "Being CR or GR", go: "/timetable", target: "nav:/timetable", title: "Shift or cancel a lecture",
    text: "Open a class on the timetable to shift or cancel it for everyone. Do it at least 15 minutes before it starts; your teacher is told, or approves first. Once a lecture has started, only the teacher can change it." },
  { chapter: "Being CR or GR", go: "/attendance", target: "nav:/attendance", title: "Take attendance",
    text: "Mark the class by college roll, university roll or name, then download the day's register as an Excel file to share." },
  { chapter: "Being CR or GR", go: "/requests", target: "nav:/requests", title: "Class requests",
    text: "Changes waiting for your teacher's approval, and what they decided, are listed here." },
];

const teacherSteps: Step[] = [
  welcome("as a teacher"),
  { chapter: "Your day", go: "/today", target: "nav:/today", title: "Today",
    text: "Your next class and its room, work waiting to be marked, and what changed. Reminders come about 10 minutes before each class." },
  { chapter: "Your classes", target: "nav:/timetable", tryIt: true, title: "Try it: open your timetable",
    text: "Tap Timetable to see your week." },
  { chapter: "Your classes", go: "/timetable", target: "nav:/timetable", title: "Change a class",
    text: "Open any class to cancel it, shift it to another time or room, or tell the class you're running late. Students are told at once, and the room and time slot are freed." },
  { chapter: "Your classes", go: "/calendar", target: "nav:/calendar", title: "Exams and events",
    text: "Add exams and events to the calendar, and move an exam to another date when you need to." },
  { chapter: "Teaching", go: "/notices", target: "nav:/notices", title: "Notices",
    text: "Post to one subject or several, pin what matters and schedule the rest." },
  { chapter: "Teaching", go: "/assignments", target: "nav:/assignments", title: "Assignments and marks",
    text: "Set work with a deadline, see who has handed in, mark it and release the marks when you're ready." },
  { chapter: "Teaching", go: "/resources", target: "nav:/resources", title: "Resources",
    text: "Upload slides, notes and readings for your subjects." },
  { chapter: "Teaching", go: "/attendance", target: "nav:/attendance", title: "Attendance",
    text: "Everyone starts present: tap who isn't, or type college rolls, university rolls or names. Download the register as Excel for the day or the whole term." },
  { chapter: "Your subjects", go: "/sections", target: "nav:/sections", title: "Your subjects",
    text: "Each subject's class list, with the CR and GR at the top and a Chat button for each. Download the class list and marks to Excel." },
  { chapter: "Your subjects", go: "/requests", target: "nav:/requests", title: "Class requests",
    text: "When a CR or GR shifts or cancels one of your lectures, it shows here. Approve or refuse it, and choose whether they need your approval first." },
  { chapter: "Talking", go: "/chat", target: "nav:/chat", title: "Chat",
    text: "Every subject has its own chat with your students. You can message anyone you teach one to one too." },
  { chapter: "Talking", go: "/feed", target: "nav:/feed", title: "The Feed",
    text: "Your college's posts and questions. Answer students' questions and share what's useful." },
  ...account,
  { chapter: "Done", title: "You're all set",
    text: "That's the tour. You can take it again from Profile whenever you like." },
];

const adminSteps: Step[] = [
  { chapter: "Running your college", title: "Running your college",
    text: "As an admin you set up and look after your college's CampusVerse. Here's where everything is." },
  { chapter: "Running your college", go: "/manage", target: "nav:/manage", title: "Manage",
    text: "The overview: people, classes, subjects and anything waiting for you." },
  { chapter: "Running your college", go: "/manage/people", target: "nav:/manage/people", title: "People",
    text: "Add students, teachers and staff with their college and university roll numbers. Reset someone's password or two-step sign-in, or deactivate an account." },
  { chapter: "Running your college", go: "/manage/academic", target: "nav:/manage/academic", title: "Sections and subjects",
    text: "Terms, departments, programs, classes and subjects. Choose each class's CR and GR here." },
  { chapter: "Timetable and data", go: "/manage/timetable", target: "nav:/manage/timetable", title: "Timetable",
    text: "The regular week: add, change or remove a class. Room and teacher clashes are flagged before you save." },
  { chapter: "Timetable and data", go: "/manage/import", target: "nav:/manage/import", title: "Imports",
    text: "Bring in people, enrollments or a whole timetable from Excel. You see every change before anything is applied." },
  { chapter: "Timetable and data", go: "/manage/reports", target: "nav:/manage/reports", title: "Reports",
    text: "Activity, attendance and marks across your college, ready to download." },
  { chapter: "Keeping it right", go: "/manage/theme", target: "nav:/manage/theme", title: "Theme",
    text: "Your college's colours, how cards look, and whether I appear for everyone." },
  { chapter: "Keeping it right", go: "/moderation", target: "nav:/moderation", title: "Moderation",
    text: "Posts and comments people reported on the Feed. Hide or remove what breaks the rules." },
  { chapter: "Keeping it right", go: "/manage/audit", target: "nav:/manage/audit", title: "Audit log",
    text: "Who changed what, and when, for everything important." },
  { chapter: "Done", title: "You're all set",
    text: "That's the admin tour. You can take it again from Profile whenever you like." },
];

const TOURS: Record<TourKey, Step[]> = {
  student: studentSteps, teacher: teacherSteps, rep: repSteps, admin: adminSteps,
};

/** The tours this person should see, in order: their main one, then extras for their roles. */
export function toursFor(me: Me | undefined, isRep: boolean): Tour[] {
  if (!me) return [];
  const isAdmin = me.roles.includes("institution_admin");
  const teaches = me.kind === "teacher" || me.sections.some((s) => s.teaching);
  const keys: TourKey[] = [];
  if (teaches) keys.push("teacher");
  else if (me.kind === "student") keys.push("student");
  if (me.kind === "student" && isRep) keys.push("rep");
  if (isAdmin) keys.push("admin");
  return keys.map((key) => ({
    key,
    // An admin with no classes of their own gets the welcome and account steps around theirs.
    steps: key === "admin" && keys.length === 1
      ? [welcome("as your college's admin"), ...adminSteps.filter((s) => s.chapter !== "Done"), ...account,
        adminSteps[adminSteps.length - 1]]
      : TOURS[key],
  }));
}

/** One run through several tours: the extras' "Done" steps fold into the last one. */
export function stepsOf(tours: Tour[]): Step[] {
  const all = tours.flatMap((t) => t.steps);
  const last = all.filter((s) => s.chapter === "Done").at(-1);
  return [...all.filter((s) => s.chapter !== "Done"), ...(last ? [last] : [])];
}

/** Where a step points in the app: a bottom tab ("tab:chat"), a row in More ("more:/feed"), or
 *  nothing (the guide speaks from the middle). */
export function mobileTarget(target: string | undefined, me: Me | undefined): string | undefined {
  if (!target?.startsWith("nav:")) return undefined;
  const path = target.slice(4);
  const hasClasses = !me || me.kind !== "staff" || me.sections.length > 0;
  const manageTab = !hasClasses && !!me?.roles.includes("institution_admin");
  if (path === "/today") return "tab:index";
  if (path === "/timetable") return "tab:timetable";
  if (path === "/chat") return "tab:chat";
  if (path === "/assignments") return "tab:work";
  if (path === "/notices") return hasClasses ? "more:/notices" : "tab:notices";
  if (path === "/sections") return "more:/subjects";
  if (path.startsWith("/manage")) return manageTab ? "tab:manage" : "more:/manage";
  return `more:${path}`;
}
