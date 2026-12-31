import { StyleSheet, View } from "react-native";
import { formatDateTime, formatDay, formatTime, todayIn } from "@/lib/format";
import type { Occurrence } from "@/lib/types";
import { mix, useTheme } from "@/theme";
import { Icon } from "./Icon";
import { Button, Card, CourseTag, Pill, T } from "./ui";
import { router } from "expo-router";

export const KIND: Record<Occurrence["kind"], string> = { lecture: "Lecture", lab: "Lab", tutorial: "Tutorial" };

/** What changed about a class, in words, or null when nothing did. A "moved" class is the old
 *  slot (moved_to says where it went); a "rescheduled" one is the new slot (moved_from is the day
 *  it came from); a room change already carries the new room. */
export function changeOf(o: Occurrence, timeZone?: string): { label: string; tone: "warn" | "danger" } | null {
  const note = o.note ? `: ${o.note}` : "";
  if (o.day_off) return { label: o.note || "No classes", tone: "warn" };
  if (o.on_leave) return { label: o.note || "Teacher on leave", tone: "danger" };
  if (o.status === "cancelled") return { label: `Cancelled${note}`, tone: "danger" };
  if (o.status === "moved") {
    return { label: o.moved_to ? `Moved to ${formatDateTime(o.moved_to, timeZone)}` : `Moved${note}`, tone: "danger" };
  }
  if (o.status === "rescheduled") {
    return {
      label: o.moved_from ? `Moved here from ${formatDay(o.moved_from, { month: "short" })}` : `Rescheduled${note}`,
      tone: "warn",
    };
  }
  if (o.status === "room_changed") return { label: `Room changed${o.note ? ` · ${o.note}` : ""}`, tone: "warn" };
  if (o.late_minutes) return { label: `Starts ${o.late_minutes} min late`, tone: "warn" };
  return null;
}

/** Not happening in this slot. */
export function isOff(o: Occurrence) {
  return o.status === "cancelled" || o.status === "moved";
}

/** Called off outright (cancelled, or the teacher is on leave): drawn in red. A day off and a
 *  class moved elsewhere aren't "cancelled" in that sense. */
export function isCancelled(o: Occurrence) {
  return !o.day_off && (o.status === "cancelled" || !!o.on_leave);
}

/** Whether this person can take this class's register from its card: today's classes that are
 *  happening, which they teach (or are the CR/GR of), when the college takes attendance. */
export function canTakeAttendance(o: Occurrence, today: string, attendanceOn: boolean | undefined) {
  return !!attendanceOn && o.date === today && !isOff(o) && (o.can_manage || !!o.rep_role);
}

export function takeAttendance(o: Occurrence) {
  router.push({ pathname: "/attendance", params: { section: String(o.section_id), date: o.date, meeting: String(o.meeting_id) } });
}

export function place(o: Occurrence) {
  return o.mode === "online" ? "Online" : o.room || "Room to be confirmed";
}

/** One class in the timetable: times on the left, the card on the right. The card says when it is
 *  by its colour: today's classes still to come are tinted with the college's colour, other days'
 *  are plain raised cards, and a class that's over (or isn't happening) steps back: a flat
 *  outlined card on the page, softer text. It's never faded with opacity: Android draws a
 *  see-through card's shadow as a thick gray frame, which is what past classes used to look like. */
export function ClassCard({
  o,
  timeZone,
  now,
  attendanceOn,
  section,
}: {
  o: Occurrence;
  timeZone?: string;
  now: number;
  attendanceOn?: boolean;
  /** Opened from a subject's page (an admin managing classes they don't teach). */
  section?: number;
}) {
  const p = useTheme();
  const called = isCancelled(o);
  const done = new Date(o.ends_at).getTime() < now;
  const live = !done && new Date(o.starts_at).getTime() <= now;
  const change = changeOf(o, timeZone);
  const cancelled = isOff(o);
  const quiet = done || cancelled;
  const today = todayIn(timeZone, new Date(now));
  const isToday = o.date === today;
  const attend = canTakeAttendance(o, today, attendanceOn);
  // Changing a class (or asking to) only makes sense before it's over.
  const canChange = (o.can_manage || !!o.rep_role) && !done;
  const start = formatTime(o.starts_at, timeZone);
  const end = formatTime(o.ends_at, timeZone);
  const manage = () =>
    router.push({
      pathname: "/class",
      params: { meeting: String(o.meeting_id), date: o.date, ...(section ? { section: String(section) } : {}) },
    });

  return (
    <View
      // A class you teach keeps its Manage button reachable, so it isn't one merged element.
      accessible={!canChange && !attend}
      accessibilityLabel={`${o.course_title}, ${o.course_code} ${o.section_code}, ${start} to ${end}, ${place(o)}${
        change ? `. ${change.label}` : ""
      }${done ? ". Done" : live ? ". On now" : ""}`}
      style={{ flexDirection: "row", gap: 12 }}
    >
      <View style={{ width: 50, paddingTop: 14 }}>
        <T variant="bodyStrong" tone={quiet ? "ink3" : "ink"} style={{ fontVariant: ["tabular-nums"], fontWeight: quiet ? "500" : "700" }}>
          {start}
        </T>
        <T variant="caption" tone="ink3" style={{ fontWeight: "400", fontVariant: ["tabular-nums"] }}>
          {end}
        </T>
      </View>
      <Card
        style={[
          // Another day, still to come: a bright raised card.
          {
            flex: 1,
            gap: 6,
            backgroundColor: mix("#ffffff", p.surface, p.mode === "dark" ? 5 : 75),
            borderColor: p.line,
          },
          // Today, still to come: tinted with the college's colour and a bar of it down the side, so
          // today's classes stand out from every other day; the one on now is outlined in it too.
          isToday && !quiet && {
            backgroundColor: mix(p.accent, p.bg, p.mode === "dark" ? 24 : 15),
            borderColor: live ? p.accent : mix(p.accent, p.bg, p.mode === "dark" ? 50 : 38),
            borderWidth: live ? 2 : StyleSheet.hairlineWidth * 3,
            borderLeftWidth: 5,
            borderLeftColor: p.accent,
          },
          // Over (or not happening): sunk into the page, gray, no shadow.
          quiet && {
            backgroundColor: mix(p.ink, p.bg, p.mode === "dark" ? 6 : 5),
            borderWidth: 0,
            shadowOpacity: 0,
            elevation: 0,
            paddingVertical: 12,
          },
          // Cancelled (or the teacher's on leave): red, so it can't be mistaken for a class on.
          called && {
            backgroundColor: done ? mix(p.danger, p.bg, p.mode === "dark" ? 10 : 6) : p.dangerSoft,
            borderWidth: StyleSheet.hairlineWidth * 3,
            borderColor: mix(p.danger, p.bg, done ? 25 : 40),
            borderLeftWidth: done ? StyleSheet.hairlineWidth * 3 : 5,
            borderLeftColor: done ? mix(p.danger, p.bg, 25) : p.danger,
          },
        ]}
      >
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <CourseTag color={o.color} label={`${o.course_code} · ${o.section_code}`} />
          {called ? (
            <T variant="caption" tone="danger" style={{ fontWeight: "700" }}>
              {o.on_leave ? "Teacher on leave" : "Cancelled"}
            </T>
          ) : done ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
              <Icon name="check" size={13} color={p.ink3} weight="bold" />
              <T variant="caption" tone="ink3">
                Done
              </T>
            </View>
          ) : live ? (
            <T variant="caption" tone="accentInk">
              On now
            </T>
          ) : (
            <T variant="caption" tone="ink3">
              {KIND[o.kind]}
            </T>
          )}
        </View>
        <T
          variant="headline"
          tone={called ? "danger" : quiet ? "ink2" : "ink"}
          style={{ fontSize: 16, textDecorationLine: cancelled ? "line-through" : "none" }}
        >
          {o.course_title}
        </T>
        <View style={{ flexDirection: "row", gap: 14, flexWrap: "wrap" }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
            <Icon name={o.mode === "online" ? "online" : "location"} size={14} color={quiet ? p.ink3 : p.ink2} />
            <T variant="callout" tone={quiet ? "ink3" : "ink2"}>
              {place(o)}
            </T>
          </View>
          {o.teachers.length ? (
            <T variant="callout" tone={quiet ? "ink3" : "ink2"} numberOfLines={1}>
              {o.teachers.join(", ")}
            </T>
          ) : null}
        </View>
        {change && done ? (
          // Over now: the reason is a footnote, not news.
          <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
            <Icon name={cancelled || o.day_off || o.on_leave ? "close" : "swap"} size={13} color={called ? p.danger : p.ink3} />
            <T variant="caption" tone={called ? "danger" : "ink3"} numberOfLines={1} style={{ flex: 1 }}>
              {change.label}
            </T>
          </View>
        ) : change ? (
          <Pill label={change.label} tone={change.tone} icon={cancelled ? "close" : "swap"} />
        ) : null}
        {canChange || attend ? (
          <View style={{ flexDirection: "row", gap: 8, marginTop: 4 }}>
            {attend ? (
              <Button
                label="Take attendance"
                icon="check"
                variant={done || live ? "primary" : "secondary"}
                style={{ minHeight: 40, flex: 1 }}
                onPress={() => takeAttendance(o)}
              />
            ) : null}
            {canChange ? (
              <Button
                label={o.can_manage ? (attend ? "Manage" : "Manage class") : "Cancel or shift"}
                icon="pencil"
                variant="secondary"
                style={attend ? { minHeight: 44 } : { minHeight: 44, flex: 1 }}
                onPress={manage}
              />
            ) : null}
          </View>
        ) : null}
      </Card>
    </View>
  );
}

export function dayHeading(date: string) {
  return formatDay(date);
}
