"use client";

import dynamic from "next/dynamic";
import Image from "next/image";
import Link from "next/link";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { LogoGlyph } from "@/components/icons";
import { pinLight, useTheme } from "@/components/theme-provider";
import BlurText from "@/components/reactbits/BlurText";
import { SignInDialog } from "@/components/sign-in-dialog";
import s from "./landing.module.css";

// The guide draws with window-only APIs, so it loads in the browser only.
const Guide = dynamic(() => import("./guide"), { ssr: false });

/*
 * The landing page is built as the college's own printed timetable sheet: a paper card on the
 * evergreen ground, the week as paper slips (one per day, a sample class's subjects), the features
 * as a printed menu, sign-in as a reply card and the footer as the back of the card.
 */

/** Opens the sign-in popup, optionally with an email filled in. */
const OpenSignIn = createContext<(email?: string) => void>(() => {});

function SignInButton({ className, children }: { className: string; children: React.ReactNode }) {
  const open = useContext(OpenSignIn);
  return (
    <button type="button" className={className} onClick={() => open()}>
      {children}
    </button>
  );
}

/** Adds `.in` to children marked `data-rise` the first time the section scrolls into view. */
function useRise<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.classList.add(s.armed);
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          el.classList.add(s.in);
          io.disconnect();
        }
      },
      { threshold: 0.15 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return ref;
}

export function Landing({
  signIn,
  onSignInClose,
  next,
}: {
  signIn?: { email?: string; next?: string | null };
  onSignInClose?: () => void;
  /** Where signing in goes afterwards: the page a signed-out visitor first tried to open. */
  next?: string | null;
} = {}) {
  const [dialog, setDialog] = useState<{ open: boolean; email?: string }>({
    open: Boolean(signIn),
    email: signIn?.email,
  });
  const [guide, setGuide] = useGuideSwitch();
  // The landing page is always light; the app keeps each person's own light or dark.
  useEffect(() => pinLight(), []);
  return (
    <OpenSignIn.Provider value={(email) => setDialog({ open: true, email })}>
      <div className={s.page}>
        <NavBar guide={guide} onGuide={() => setGuide(!guide)} />
        <main>
          <Hero />
          <Week />
          <Menu />
          <Questions />
          <Reply />
        </main>
        <Footer />
        <Guide on={guide} />
        <SignInDialog
          open={dialog.open}
          email={dialog.email}
          next={signIn?.next ?? next}
          onClose={() => {
            setDialog({ open: false });
            onSignInClose?.();
          }}
        />
      </div>
    </OpenSignIn.Provider>
  );
}

/* ---------- Navigation bar ---------- */

/** Whether Verse, the guide, is out. On by default; the choice is remembered on this device. */
function useGuideSwitch(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(true);
  useEffect(() => {
    try {
      if (localStorage.getItem("cv-guide") === "off") setOn(false);
    } catch {
      // Storage blocked: the guide just starts out.
    }
  }, []);
  const set = (next: boolean) => {
    setOn(next);
    try {
      localStorage.setItem("cv-guide", next ? "on" : "off");
    } catch {
      // Storage blocked: the choice lasts for this visit only.
    }
  };
  return [on, set];
}

const SECTIONS = [
  ["week", "Your week"],
  ["menu", "What it does"],
  ["questions", "Questions"],
] as const;

/** The section in the middle of the screen, for the bar to mark. */
function useCurrentSection() {
  const [current, setCurrent] = useState<string | null>(null);
  useEffect(() => {
    // The last section whose top has passed the upper third of the screen; none at the very top.
    // Three measurements per scroll event, so it runs directly.
    const update = () => {
      const line = window.innerHeight * 0.35;
      let found: string | null = null;
      for (const [id] of SECTIONS) {
        const el = document.getElementById(id);
        if (el && el.getBoundingClientRect().top <= line) found = id;
      }
      setCurrent(found);
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);
  return current;
}

/** A plain bar on the evergreen ground: the name, the page's sections and sign in. It stays at the
 *  top while the page scrolls. */
function NavBar({ guide, onGuide }: { guide: boolean; onGuide: () => void }) {
  const current = useCurrentSection();
  const { site } = useTheme();
  return (
    <header className={s.nav} data-solid>
      <Link href="/" className={s.wordmark} aria-label="CampusVerse home">
        <span className={s.wordmarkTile}>
          <LogoGlyph className="size-[74%]" />
        </span>
        CampusVerse
      </Link>
      <nav aria-label="On this page" className={s.navLinks}>
        {SECTIONS.map(([id, label]) => (
          <a key={id} href={`#${id}`} aria-current={current === id ? "location" : undefined}>
            {label}
          </a>
        ))}
      </nav>
      {site.guide_enabled && (
        <button
          type="button"
          className={s.guideSwitch}
          aria-label="Guide"
          aria-pressed={guide}
          onClick={onGuide}
          title={guide ? `Put ${site.guide_name}, the guide, away` : `Bring ${site.guide_name}, the guide, back`}
        >
          <span className={s.guideDot} aria-hidden="true" />
          <span className={s.guideLabel}>Guide</span>
        </button>
      )}
      <SignInButton className={`${s.button} ${s.navButton}`}>Sign in</SignInButton>
    </header>
  );
}

/* ---------- Hero: the card on its own ---------- */

const TITLE = ["Your campus,", "on one screen."];

/** The headline drifts in word by word, like the app's page titles: the second line follows the
 *  first, and holds its space until then so nothing below it moves. */
function HeroTitle() {
  const [second, setSecond] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSecond(true), 260);
    return () => clearTimeout(t);
  }, []);
  const line = (text: string) => (
    <BlurText
      text={text}
      trigger="load"
      effect="drift"
      blur={10}
      distance={18}
      delay={110}
      stepDuration={0.55}
      className="justify-center"
    />
  );
  return (
    <h1 id="hero-title" className={s.display}>
      <span className={s.titleLine}>{line(TITLE[0])}</span>
      <span className={s.titleLine}>
        {second ? (
          line(TITLE[1])
        ) : (
          <span className={s.titleHold} aria-hidden="true">
            {TITLE[1]}
          </span>
        )}
      </span>
    </h1>
  );
}

function Hero() {
  return (
    <section className={s.hero} aria-labelledby="hero-title">
      <div className={s.heroCard} data-solid>
        <div className={s.heroCardBody}>
          <HeroTitle />
          <p className={s.heroLead}>
            The class app for your campus: your timetable, room changes, notices, coursework and
            section chat, all in one place.
          </p>
          <div className={s.heroActions}>
            <SignInButton className={s.button}>Sign in</SignInButton>
            <a href="#week" className={s.textLink}>
              See this week
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ---------- The week: one paper slip per day ---------- */

type Lecture = { title: string; time: string; room: string; colour: string };

// A sample week, not any one class's: every class sees its own timetable once signed in.
const MON_WED: Lecture[] = [
  { title: "Mathematics", time: "8:30", room: "Room 12", colour: "#8e5fb0" },
  { title: "English", time: "9:30", room: "Room 12", colour: "#2a8c88" },
  { title: "Computer Science", time: "10:30", room: "Lab 2", colour: "#d9782d" },
];
const THU_SAT: Lecture[] = [
  { title: "Physics", time: "8:30", room: "Room 12", colour: "#4a7fb5" },
  { title: "Islamic Studies", time: "9:30", room: "Room 4", colour: "#b8902f" },
  { title: "Statistics", time: "10:30", room: "Room 12", colour: "#6e685e" },
  { title: "Physics practical", time: "11:30", room: "Physics lab", colour: "#c9506d" },
];
const WEEK = [
  { day: "Monday", short: "Mon", classes: MON_WED },
  { day: "Tuesday", short: "Tue", classes: MON_WED },
  { day: "Wednesday", short: "Wed", classes: MON_WED },
  { day: "Thursday", short: "Thu", classes: THU_SAT },
  { day: "Friday", short: "Fri", classes: THU_SAT },
  { day: "Saturday", short: "Sat", classes: THU_SAT },
];

function daySummary(i: number) {
  const { day, classes } = WEEK[i];
  const rooms = [...new Set(classes.map((c) => c.room))];
  return `${day}: ${classes.length} classes, in ${rooms.join(" and ")}.`;
}

function Week() {
  const ref = useRise<HTMLElement>();
  // Opens on today (Sunday shows Monday). Set after mount so the server and browser agree.
  const [picked, setPicked] = useState(0);
  useEffect(() => {
    const d = new Date().getDay();
    setPicked(d === 0 ? 0 : d - 1);
  }, []);

  return (
    <section ref={ref} id="week" className={s.week} aria-labelledby="week-title">
      <div className={s.weekText}>
        <h2 id="week-title" className={s.title} data-rise>
          Your week, day by day
        </h2>
        <p className={s.weekLead} data-rise>
          Every class with its time and room, for your own class and section. When a class moves,
          is cancelled or changes room, your timetable updates straight away. Here&apos;s a sample week.
        </p>
        <div className={s.dayPicker} role="group" aria-label="Pick a day" data-rise>
          {WEEK.map((d, i) => (
            <button
              key={d.day}
              type="button"
              aria-pressed={i === picked}
              onClick={() => setPicked(i)}
              className={s.dayButton}
            >
              {d.short}
            </button>
          ))}
        </div>
        <p className={s.srOnly} aria-live="polite">
          {daySummary(picked)}
        </p>
      </div>
      <ol className={s.slips} aria-label="The week, day by day">
        {WEEK.map((d, i) => (
          <li key={d.day} className={`${s.slipItem} ${i === picked ? s.slipItemPicked : ""}`}>
            <button
              type="button"
              className={`${s.slip} ${i === picked ? s.slipPicked : ""}`}
              onClick={() => setPicked(i)}
              aria-label={daySummary(i)}
            >
              <span className={s.slipDay}>{d.day}</span>
              <span className={s.slipCut} aria-hidden="true">
                - - - - - - - - - - - - - - -
              </span>
              {d.classes.map((c) => (
                <span key={c.title} className={s.slipClass}>
                  <span className={s.slipDot} style={{ background: c.colour }} aria-hidden="true" />
                  <span>
                    <b>{c.title}</b>
                    <span className={s.slipMeta}>
                      {c.time} · {c.room}
                    </span>
                  </span>
                </span>
              ))}
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}

/* ---------- What it does: a printed menu ---------- */

const MENU: { group: string; items: [string, string, string][] }[] = [
  {
    group: "For students",
    items: [
      ["Today", "first screen", "Your next class with its room, recent chats, due work and notices."],
      ["Timetable", "whole week", "Every class in order, with room changes as they happen."],
      ["Section chat", "live", "One chat per subject, with the teacher in it."],
      ["Assignments", "hand in online", "Upload files before the deadline and see what is marked."],
      ["Progress", "marks and attendance", "Released marks and attendance for every subject."],
    ],
  },
  {
    group: "For teachers",
    items: [
      ["Notices", "pinned", "Post to a section, pin what matters, schedule the rest."],
      ["Class changes", "one step", "Move, cancel or re-room a class; students are told."],
      ["Attendance", "per class", "Mark the class list from a phone in the room."],
    ],
  },
  {
    group: "For the campus office",
    items: [
      ["Accounts", "by roll number", "Every student signs in with their roll number email."],
      ["Timetable import", "CSV or Excel", "Check every change before it goes out to everyone."],
    ],
  },
];

function Menu() {
  const ref = useRise<HTMLElement>();
  return (
    <section ref={ref} id="menu" className={s.menu} aria-labelledby="menu-title">
      <div className={s.sheet} data-rise data-solid>
        <h2 id="menu-title" className={s.title}>
          What it does
        </h2>
        {MENU.map(({ group, items }) => (
          <div key={group} className={s.menuGroup}>
            <h3 className={s.menuGroupName}>{group}</h3>
            <dl>
              {items.map(([name, value, text]) => (
                <div key={name} className={s.menuItem}>
                  <dt>
                    <span className={s.menuName}>{name}</span>
                    <span className={s.menuLeader} aria-hidden="true" />
                    <span className={s.menuValue}>{value}</span>
                  </dt>
                  <dd>{text}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>
      <div className={s.menuScreens}>
        <figure data-rise>
          <Image
            src="/landing/campus-notices.jpg"
            width={2880}
            height={1800}
            sizes="(max-width: 860px) 92vw, 48vw"
            alt="The notices board: Project groups due Friday pinned at the top, then Lab notes uploaded and Quiz moved to Thursday."
          />
          <figcaption>Notices from your teachers, the important one pinned.</figcaption>
        </figure>
        <figure data-rise>
          <Image
            src="/landing/campus-chat.jpg"
            width={2880}
            height={1800}
            sizes="(max-width: 860px) 92vw, 48vw"
            alt="A subject's class chat: a student asks a question and the teacher answers."
          />
          <figcaption>A chat for every subject, with the teacher in it.</figcaption>
        </figure>
      </div>
    </section>
  );
}

/* ---------- Questions, beside the phone ---------- */

const FACTS = [
  ["Students", "the email your campus added you with"],
  ["Teachers and staff", "the email your campus added you with"],
  ["On a phone", "any browser, no app to install"],
];

const FAQ: [string, string][] = [
  [
    "How do I sign in?",
    "Use the email your campus added you with (your campus email, or a personal one if you don't have one) and the password from your campus office. Change the password after your first sign-in.",
  ],
  [
    "My campus isn't on CampusVerse. Can it join?",
    "Yes. Anyone at the campus (the principal, the IT office or a teacher) can ask from the “Bring CampusVerse to your campus” page. Each campus gets its own CampusVerse: its own people, subjects, timetable, chats and colours, and nobody from another campus can see any of it.",
  ],
  [
    "Can I message a teacher or a classmate privately?",
    "Yes: the students and teachers in your sections, your department's staff, and the college admins. Your first message goes as a request; once they accept, you can both write freely. If they decline, you can't message them again.",
  ],
  [
    "Who can read the section chat and notices?",
    "Only the students and teachers of that section. Private chats are between the two of you; not even the campus office can read them.",
  ],
  [
    "What happens when a class moves?",
    "The change is made once and everyone's timetable updates straight away. Anything that moved today also arrives as a notification.",
  ],
  [
    "Do I need to install anything?",
    "No. CampusVerse works in any phone or computer browser, with its own phone layout and the main tabs at the bottom.",
  ],
  [
    "I forgot my password.",
    "Press “Forgot password?” in the sign-in box and we’ll email you a link to choose a new one. No email? The campus office can give you a reset link, and can reset two-step sign-in if you lose your phone.",
  ],
];

function Questions() {
  const ref = useRise<HTMLElement>();
  return (
    <section ref={ref} id="questions" className={s.faq} aria-labelledby="faq-title">
      <div className={s.faqText}>
        <h2 id="faq-title" className={s.title} data-rise>
          Questions
        </h2>
        <dl className={s.facts} data-rise>
          {FACTS.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
        <div className={s.faqList} data-rise>
          {FAQ.map(([q, a]) => (
            <details key={q}>
              <summary>
                {q}
                <span className={s.chevron} aria-hidden="true" />
              </summary>
              <p>{a}</p>
            </details>
          ))}
        </div>
        <SignInButton className={s.button}>Sign in</SignInButton>
      </div>
      <div className={s.faqPictures} data-rise>
        <Image
          src="/landing/campus-phone.jpg"
          width={780}
          height={1688}
          sizes="(max-width: 860px) 70vw, 30vw"
          className={s.faqPhone}
          alt="CampusVerse on a phone: the Today screen with the next class and its room."
        />
      </div>
    </section>
  );
}

/* ---------- Sign in: the reply card ---------- */

function Reply() {
  const ref = useRise<HTMLElement>();
  return (
    <section ref={ref} id="signin" className={s.reply} aria-labelledby="reply-title">
      <p className={s.replyNote} data-rise>
        Your classes, notices and section chats are already in it. Sign in once and keep it open on
        your phone.
      </p>
      <div className={s.replyCard} data-rise data-solid>
        <h2 id="reply-title" className={s.title}>
          Sign in
        </h2>
        <p>
          Students, teachers and staff: the email your campus added you with.
        </p>
        <SignInButton className={`${s.button} ${s.buttonBar}`}>Sign in to CampusVerse</SignInButton>
        <p>
          Another campus? <Link href="/join">Bring CampusVerse to yours</Link>.
        </p>
      </div>
    </section>
  );
}

/* ---------- Footer: the back of the card ---------- */

/** The colleges on CampusVerse now (only their names; nothing else is public). */
function UsedAt() {
  const [names, setNames] = useState<string[]>([]);
  useEffect(() => {
    fetch("/api/platform/public")
      .then((r) => (r.ok ? r.json() : { colleges: [] }))
      .then((d: { colleges?: { name: string }[] }) => setNames((d.colleges ?? []).map((c) => c.name)))
      .catch(() => undefined); // the page reads fine without it
  }, []);
  if (names.length === 0) return null;
  return <p>Used at {names.join(", ")}.</p>;
}

function Footer() {
  return (
    <footer id="end" className={s.footer}>
      <div className={s.back} data-solid>
        <div className={s.scallops} aria-hidden="true">
          {Array.from({ length: 12 }, (_, i) => (
            <span key={i} />
          ))}
        </div>
        <div className={s.backMessage}>
          <p className={s.title}>See you in class.</p>
          <p>
            CampusVerse is the class app for campuses, built for their students, teachers and offices.
            Each campus has its own, with its own people, timetable and colours.
          </p>
          <UsedAt />
        </div>
        <div className={s.backAddress}>
          <Image
            src="/landing/campus-phone.jpg"
            width={780}
            height={1688}
            sizes="88px"
            className={s.stamp}
            alt=""
          />
          <address>
            <span>CampusVerse</span>
            <SignInButton className={s.linkButton}>Sign in</SignInButton>
            <a href="#questions">Questions</a>
            <Link href="/join">Bring it to your campus</Link>
          </address>
        </div>
        <p className={s.imprint}>© {new Date().getFullYear()} CampusVerse</p>
      </div>
    </footer>
  );
}
