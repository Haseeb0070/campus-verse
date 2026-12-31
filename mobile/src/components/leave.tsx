import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Alert, KeyboardAvoidingView, ScrollView, View } from "react-native";
import { apiFetch, errorDetail } from "@/lib/api";
import { formatDay } from "@/lib/format";
import { DateTimeField, FormError, Sheet } from "./form";
import { Button, Chip, Field, T } from "./ui";

/*
 * A teacher's leave: mark a day or a few off, and every class they teach those days is cancelled
 * and its students get an important notice. Removing it brings the classes back.
 */

export interface Leave {
  id: number;
  starts_on: string;
  ends_on: string;
  reason: string;
}

const KEY = ["timetable", "leave"];
const REASONS = [
  "Sick leave",
  "Personal leave",
  "Family emergency",
  "Official duty",
];

export function useMyLeave(enabled = true) {
  return useQuery({
    enabled,
    queryKey: KEY,
    queryFn: () =>
      apiFetch<{ can_add: boolean; leave: Leave[] }>("/api/timetable/leave"),
  });
}

export function leaveSpan(l: { starts_on: string; ends_on: string }) {
  const from = formatDay(l.starts_on, { weekday: "short", month: "short" });
  return l.starts_on === l.ends_on
    ? from
    : `${from} – ${formatDay(l.ends_on, { weekday: "short", month: "short" })}`;
}

/** A Date on the phone's calendar as YYYY-MM-DD. */
function iso(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function useRefresh() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: KEY }),
      qc.invalidateQueries({ queryKey: ["timetable"] }),
      qc.invalidateQueries({ queryKey: ["notices"] }),
    ]);
}

/** Ask before taking leave back: the classes come back and the notice is withdrawn. */
export function useRemoveLeave() {
  const refresh = useRefresh();
  const remove = useMutation({
    mutationFn: (l: Leave) =>
      apiFetch(`/api/timetable/leave/${l.id}`, { method: "DELETE" }),
    onSuccess: refresh,
    onError: (err) =>
      Alert.alert("Couldn't remove it", errorDetail(err, "Try again.")),
  });
  return (l: Leave) =>
    Alert.alert(
      `Remove your leave on ${leaveSpan(l)}?`,
      "Your classes are back on and the notice to your students is withdrawn.",
      [
        { text: "Keep", style: "cancel" },
        {
          text: "Remove",
          style: "destructive",
          onPress: () => remove.mutate(l),
        },
      ],
    );
}

export function MarkLeaveSheet({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
}) {
  const refresh = useRefresh();
  const [from, setFrom] = useState(() => new Date());
  const [to, setTo] = useState(() => new Date());
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () =>
      apiFetch<{ classes: number }>("/api/timetable/leave", {
        method: "POST",
        body: JSON.stringify({
          starts_on: iso(from),
          ends_on: iso(to),
          reason,
        }),
      }),
    onSuccess: async (r) => {
      await refresh();
      onClose();
      setReason("");
      Alert.alert(
        "You're on leave",
        r.classes === 0
          ? "You have no classes on those days, so nobody needed telling."
          : `${r.classes} ${r.classes === 1 ? "class is" : "classes are"} cancelled and your students have a notice.`,
      );
    },
    onError: (err) => setError(errorDetail(err, "Couldn't mark your leave.")),
  });

  function submit() {
    if (iso(to) < iso(from))
      return setError("The last day can't be before the first.");
    setError(null);
    save.mutate();
  }

  return (
    <Sheet visible={visible} onClose={onClose} title="Mark leave">
      {/* The keyboard would otherwise cover the reason and the button. */}
      <KeyboardAvoidingView behavior="padding">
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ gap: 14 }}
        >
          <View style={{ flexDirection: "row", gap: 10 }}>
            <DateTimeField
              label="From"
              value={from}
              withTime={false}
              minDate={new Date()}
              onChange={(d) => {
                setFrom(d);
                if (iso(to) < iso(d)) setTo(d);
              }}
            />
            <DateTimeField
              label="To"
              value={to}
              withTime={false}
              minDate={from}
              onChange={setTo}
            />
          </View>
          <Field
            label="Reason (optional, your students see it)"
            value={reason}
            onChangeText={setReason}
            maxLength={120}
            placeholder="Sick leave"
          />
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {REASONS.map((r) => (
              <Chip
                key={r}
                label={r}
                on={reason === r}
                onPress={() => setReason(r)}
              />
            ))}
          </View>
          <T variant="callout" tone="ink2">
            Every class you teach on these days will be cancelled, and its
            students get an important notice.
          </T>
          <FormError text={error} />
          <Button
            label="Mark leave and cancel classes"
            variant="danger"
            busy={save.isPending}
            onPress={submit}
          />
        </ScrollView>
      </KeyboardAvoidingView>
    </Sheet>
  );
}
