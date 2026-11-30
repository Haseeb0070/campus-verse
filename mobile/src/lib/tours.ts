import type { Me } from "@/lib/types";

/*
 * The app's guided tours: short on purpose (a phone is held in one hand, between classes).
 * Each step is a line or two, points at a real tab or a row in More, and Verse reacts to it.
 * "Try it" steps wait for the person to tap the real thing (the ring pulses); Next still works.
 * The website has its own, longer tours (web/src/components/tour/steps.ts); the tour keys are
 * shared, so finishing either one counts for both.
 */

export type TourKey = "student" | "teacher" | "rep" | "admin";
export type Gesture = "bounce" | "nod" | "spin";

export interface Step {
  title: string;
  text: string;
  /** "tab:chat", "tab:manage", or a row in More: "more:/feed". None: Verse speaks from the middle. */
  target?: string;
  tryIt?: boolean;
  /** Verse's mood for the step (a state of its catalogue). */
  mood?: string;
  /** A little move as the step opens. */
  act?: Gesture;
}

export interface Tour {
  key: TourKey;
  steps: Step[];
}

const hello = (what: string): Step => ({
  title: "Hi! I'm your guide",
  text: `Let me show you around ${what}. It takes a minute; skip whenever you like.`,
  mood: "happy",
  act: "spin",
});

const done: Step = {
  title: "You're all set!",
  text: "Play this again any time from More → Guided tour.",
  mood: "celebrate",
  act: "bounce",
};

const student: Step[] = [
  hello("CampusVerse"),
  { target: "tab:index", title: "Today", text: "Your next class, its room and what's due, the moment you open the app.", act: "nod" },
  { target: "tab:timetable", tryIt: true, title: "Tap Timetable", text: "Your whole week. Room changes and cancellations show up live.", mood: "excited" },
  { target: "tab:chat", tryIt: true, title: "Now tap Chat", text: "Every subject has its own chat with your teacher and class.", mood: "excited" },
  { target: "tab:work", title: "Work", text: "Assignments and deadlines. Hand in files right from your phone.", act: "nod" },
  { target: "tab:more", tryIt: true, title: "Tap More", text: "Everything else lives here.", mood: "excited" },
  { target: "more:/feed", title: "The Feed", text: "Posts and questions from your whole college. Like, comment, ask.", act: "bounce" },
  { target: "more:/progress", title: "Marks and attendance", text: "Every subject at a glance. Below 75% attendance turns red.", act: "nod" },
];

const rep: Step[] = [
  { title: "You're a CR or GR", text: "You act for your whole class. Here's your extra power.", mood: "proud", act: "spin" },
  { target: "tab:timetable", title: "Shift or cancel", text: "Open a lecture to shift or cancel it, at least 15 minutes before it starts.", act: "nod" },
  { target: "more:/attendance", title: "Take attendance", text: "Mark by roll number or name, then share the day's Excel.", act: "bounce" },
];

const teacher: Step[] = [
  hello("your classes"),
  { target: "tab:index", title: "Today", text: "Your next class, its room and work waiting to be marked.", act: "nod" },
  { target: "tab:timetable", tryIt: true, title: "Tap Timetable", text: "Open any class to cancel, shift it or say you're running late.", mood: "excited" },
  { target: "tab:work", title: "Work", text: "Set assignments, see who handed in, mark and release.", act: "nod" },
  { target: "tab:more", tryIt: true, title: "Tap More", text: "Attendance, your subjects and class requests are in here.", mood: "excited" },
  { target: "more:/attendance", title: "Attendance", text: "Everyone starts present: tap who isn't, or type roll numbers. Share it as Excel.", act: "bounce" },
  { target: "more:/subjects", title: "Your subjects", text: "Class lists with the CR and GR on top, one tap to chat with them.", act: "nod" },
  { target: "more:/requests", title: "Class requests", text: "Approve or refuse the changes your CR and GR make.", act: "nod" },
];

const admin: Step[] = [
  { target: "tab:manage", title: "Manage your college", text: "People, classes, timetable, imports and reports, all in Manage.", mood: "proud", act: "spin" },
  { target: "more:/moderation", title: "Moderation", text: "Posts and comments people reported on the Feed land here.", act: "nod" },
];

/** The tours this person should see, in order: their main one, then extras for their roles. */
export function toursFor(me: Me | undefined, isRep: boolean): Tour[] {
  if (!me) return [];
  const isAdmin = me.roles.includes("institution_admin");
  const teaches = me.kind === "teacher" || me.sections.some((s) => s.teaching);
  const hasClasses = me.kind !== "staff" || me.sections.length > 0;
  const tours: Tour[] = [];
  if (teaches) tours.push({ key: "teacher", steps: teacher });
  else if (me.kind === "student") tours.push({ key: "student", steps: student });
  if (me.kind === "student" && isRep) tours.push({ key: "rep", steps: rep });
  if (isAdmin) {
    // An admin without classes has Manage as a tab; with classes, it's a row in More.
    const steps = admin.map((s) => (s.target === "tab:manage" && hasClasses ? { ...s, target: "more:/manage" } : s));
    tours.push({ key: "admin", steps: tours.length ? steps : [hello("your college"), ...steps] });
  }
  return tours;
}

/** One run through several tours, ending with a single "all set". */
export function stepsOf(tours: Tour[]): Step[] {
  return [...tours.flatMap((t) => t.steps), done];
}
