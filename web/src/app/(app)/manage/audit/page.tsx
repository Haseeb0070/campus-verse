"use client";

import { ChipGroup } from "@/components/chip-group";
import { useState } from "react";
import { formatDateTime } from "@/lib/format";
import { useAudit } from "@/lib/manage";
import { useMe } from "@/lib/queries";
import { PageTitle } from "@/components/page-title";
import { ErrorState } from "@/components/error-state";
import { Loading } from "@/components/skeleton";
import { auditLabel, auditValue } from "@/components/manage/audit-labels";

const filters = [
  { value: "", label: "Everything" },
  { value: "person.", label: "People" },
  { value: "role.", label: "Roles" },
  { value: "grade", label: "Grades" },
  { value: "schedule.", label: "Timetable" },
  { value: "import.", label: "Imports" },
  { value: "notice.", label: "Notices" },
  { value: "chat.", label: "Moderation" },
];

function Details({ changes }: { changes: Record<string, unknown> }) {
  const rows = Object.entries(changes ?? {});
  if (rows.length === 0) return <span className="text-ink-3">—</span>;
  return (
    <dl className="flex flex-col gap-0.5">
      {rows.map(([k, v]) => (
        <div key={k} className="flex flex-wrap gap-x-1.5">
          <dt className="font-semibold text-ink-2">{k.replace(/_/g, " ")}:</dt>
          <dd className="min-w-0 break-words">{auditValue(v)}</dd>
        </div>
      ))}
    </dl>
  );
}

export default function AuditPage() {
  const tz = useMe().data?.institution?.timezone;
  const [action, setAction] = useState("");
  const entries = useAudit(action);

  return (
    <>
      <header>
        <p className="text-body font-semibold text-ink-2">Append-only: entries can&apos;t be edited or deleted</p>
        <PageTitle className="mt-1 text-large-title font-bold" text="Audit log" />
      </header>

      <ChipGroup label="Filter" className="self-start" value={action} onChange={setAction}
        options={filters} />

      {entries.isPending && <Loading rows={5} />}
      {entries.isError && <ErrorState error={entries.error} onRetry={() => entries.refetch()} what="the audit log" />}
      {entries.isSuccess && (
      <section aria-label="Entries" className="glass rounded-card p-4">
        {entries.data.length === 0 && <p className="p-2 text-body text-ink-2">No entries.</p>}
        {entries.data.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-footnote">
            <thead className="text-caption text-ink-2">
              <tr>
                {["When", "Who", "What", "Record", "Details"].map((h) => (
                  <th key={h} scope="col" className="px-2 py-2 font-semibold">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {entries.data?.map((e) => (
                <tr key={e.id} className="border-t border-divider align-top">
                  <td className="whitespace-nowrap px-2 py-2.5 text-ink-2 tabular-nums">{formatDateTime(e.created_at, tz)}</td>
                  <td className="px-2 py-2.5 font-semibold">{e.actor ?? "System"}</td>
                  <td className="px-2 py-2.5" title={e.action}>{auditLabel(e.action)}</td>
                  <td className="px-2 py-2.5 text-ink-2">{e.target_type.split(".").pop()} {e.target_id}</td>
                  <td className="px-2 py-2.5 text-ink-2"><Details changes={e.changes} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        )}
      </section>
      )}
    </>
  );
}
