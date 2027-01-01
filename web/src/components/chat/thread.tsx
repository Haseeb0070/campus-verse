"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  BellIcon,
  BlockIcon,
  CheckIcon,
  ChecksIcon,
  ChevronLeftIcon,
  CloseIcon,
  MoreIcon,
  PaperclipIcon,
  ReplyIcon,
  SendIcon,
  TrashIcon,
} from "@/components/icons";
import { useAnchoredPopover } from "@/components/use-anchored-popover";
import { ApiError, apiFetch, errorDetail } from "@/lib/api";
import { Loading } from "@/components/skeleton";
import { quoteOf, REACTIONS, useChat, useConversations } from "@/lib/chat";
import { courseBg, fileSize, formatDay, formatTime, tileLabel } from "@/lib/format";
import { useMe } from "@/lib/queries";
import type { ChatMessage, Conversation, ReplyQuote } from "@/lib/types";

const GROUP_GAP_MS = 5 * 60_000;

function dayLabel(iso: string) {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return formatDay(d.toISOString().slice(0, 10), { month: "short" });
}

function typingText(names: string[]) {
  if (names.length === 1) return `${names[0]} is typing…`;
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing…`;
  return "Several people are typing…";
}

export function Thread({ conversationId }: { conversationId: number }) {
  const me = useMe().data;
  const conversation = useConversations().data?.find((c) => c.id === conversationId);
  const chat = useChat(conversationId, me);
  const [draft, setDraft] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [fileError, setFileError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();
  const [confirmingDelete, setConfirmingDelete] = useState<number | null>(null);
  const [picking, setPicking] = useState<number | null>(null);
  // The message whose "who reacted" panel is open (tapping a reaction opens it; it never removes).
  const [details, setDetails] = useState<number | null>(null);
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [flash, setFlash] = useState<number | null>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (picking === null && details === null) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !(e.target as Element).closest?.("[data-reacting]")) {
        setPicking(null);
        setDetails(null);
      }
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [picking, details]);
  // Only messages that arrive while the chat is open animate in; history just appears.
  const [openedAt] = useState(() => Date.now());
  const lastMarked = useRef(0);
  const notFound = chat.messages.error instanceof ApiError && chat.messages.error.status === 404;
  const router = useRouter();
  const [answering, setAnswering] = useState<"accept" | "decline" | null>(null);
  const [answerError, setAnswerError] = useState<string | null>(null);
  const [confirmDecline, setConfirmDecline] = useState(false);
  const [muteError, setMuteError] = useState<string | null>(null);

  // Private chats start as a message request (see apps/chat/services.py).
  const request = conversation?.kind === "direct" ? conversation.request_status : "accepted";
  const otherName = conversation?.other?.name ?? "They";
  const askedMe = request === "pending" && !conversation?.requested_by_me;
  const sentOpener = chat.list.some((m) => m.sender.id === me?.id && !m.failed && !m.deleted);
  const asking = request === "pending" && Boolean(conversation?.requested_by_me);
  const waitingOnThem = asking && sentOpener;

  async function answer(choice: "accept" | "decline") {
    setAnswering(choice);
    setAnswerError(null);
    try {
      await apiFetch(`/api/chat/conversations/${conversationId}/request/${choice}`, { method: "POST" });
      await queryClient.invalidateQueries({ queryKey: ["chat", "conversations"] });
      if (choice === "decline") router.replace("/chat");
    } catch {
      setAnswerError("Couldn't save that. Try again.");
    } finally {
      setAnswering(null);
    }
  }

  const newest = [...chat.list].reverse().find((m) => m.id > 0);
  useEffect(() => {
    if (newest && newest.id > lastMarked.current && document.visibilityState === "visible") {
      lastMarked.current = newest.id;
      chat.markRead(newest.id);
    }
  }, [newest, chat]);

  function submit() {
    const body = draft.trim();
    if (!body && files.length === 0) return;
    setDraft("");
    setFiles([]);
    chat.send(body, undefined, files, replyTo);
    setReplyTo(null);
  }

  function startReply(m: ChatMessage) {
    setReplyTo(m);
    composer.current?.focus();
  }

  /** Jump to a quoted message and flash it, as WhatsApp does when you tap a quote. */
  function jumpTo(id: number) {
    const el = document.getElementById(`msg-${id}`);
    if (!el) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ block: "center", behavior: still ? "auto" : "smooth" });
    setFlash(id);
    setTimeout(() => setFlash((f) => (f === id ? null : f)), 1400);
  }

  function pickFiles(list: FileList | null) {
    const picked = Array.from(list ?? []);
    const all = [...files, ...picked].slice(0, 4);
    setFileError(
      files.length + picked.length > 4
        ? "Attach up to 4 files at a time."
        : all.some((f) => f.size > 20 * 1024 * 1024)
          ? "Each file can be up to 20 MB."
          : null,
    );
    setFiles(all.filter((f) => f.size <= 20 * 1024 * 1024));
    if (fileInput.current) fileInput.current.value = "";
  }

  /** Flips the bell at once; puts it back if the server says no. */
  async function toggleMute() {
    if (!conversation) return;
    const muted = !conversation.muted;
    const key = ["chat", "conversations"];
    type Row = { id: number; muted: boolean };
    const flip = (to: boolean) =>
      queryClient.setQueriesData<Row[]>({ queryKey: key }, (list) =>
        Array.isArray(list) ? list.map((c) => (c.id === conversationId ? { ...c, muted: to } : c)) : list,
      );
    flip(muted);
    setMuteError(null);
    try {
      await apiFetch(`/api/chat/conversations/${conversationId}/mute`, {
        method: "POST",
        body: JSON.stringify({ muted }),
      });
    } catch (err) {
      flip(!muted);
      setMuteError(errorDetail(err, "Couldn't change notifications. Try again."));
    }
  }

  if (notFound) {
    return (
      <div className="glass grid h-full place-items-center rounded-card p-6 text-center">
        <div>
          <p className="text-headline font-semibold">This chat isn&apos;t available</p>
          <p className="mt-1 text-body text-ink-2">It may belong to a subject you&apos;re not in.</p>
          <Link href="/chat" className="mt-3 inline-block text-body font-semibold text-accent-ink">
            Back to your chats
          </Link>
        </div>
      </div>
    );
  }

  const typing = chat.typists.map((t) => t.name.split(" ")[0]);

  return (
    <section
      aria-label={conversation?.title ?? "Conversation"}
      className="glass flex h-full min-h-0 flex-col overflow-hidden rounded-card"
    >
      <header className="flex items-center gap-3 border-b border-divider px-4 py-3">
        <Link
          href="/chat"
          aria-label="Back to chats"
          className="press grid size-9 place-items-center rounded-full hover:bg-fill lg:hidden max-sm:size-11"
        >
          <ChevronLeftIcon className="size-5" />
        </Link>
        {conversation?.other ? (
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-fill-strong text-footnote font-semibold"
            aria-hidden="true">
            {conversation.other.initials}
          </span>
        ) : (
          <span
            className={`grid size-10 shrink-0 place-items-center rounded-[12px] text-footnote font-bold text-white ${
              conversation?.color ? courseBg[conversation.color] : "bg-course-slate"
            }`}
            aria-hidden="true"
          >
            {conversation ? tileLabel(conversation.title) : ""}
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-headline font-semibold">
            {conversation?.title ?? <Loading kind="line" className="w-40" />}
          </span>
          <span className="flex items-center gap-1.5 text-footnote text-ink-2">
            {conversation?.other ? `${conversation.other.detail} · private` : conversation?.course_title}
            {chat.live && chat.online !== null && (
              <>
                <span aria-hidden="true">·</span>
                <span className="size-1.5 rounded-full bg-success" aria-hidden="true" />
                {chat.online} online
              </>
            )}
            {chat.live === false && <span className="text-ink-3"> · reconnecting…</span>}
          </span>
        </span>
        {conversation && (
          <button
            onClick={toggleMute}
            aria-pressed={conversation.muted}
            title={conversation.muted ? "Unmute notifications" : "Mute notifications"}
            className={`press relative grid size-9 shrink-0 place-items-center rounded-full hover:bg-fill ${
              conversation.muted ? "text-ink-3" : "text-ink-2"}`}
          >
            <BellIcon className="size-5" />
            {conversation.muted && (
              <span aria-hidden="true" className="absolute h-0.5 w-6 rotate-45 rounded-full bg-current" />
            )}
            <span className="sr-only">{conversation.muted ? "Unmute" : "Mute"} notifications</span>
          </button>
        )}
        {conversation?.is_moderator && (
          <span className="rounded-full bg-fill-strong px-2.5 py-1 text-caption font-semibold">
            You moderate
          </span>
        )}
        {conversation?.kind === "direct" && <ChatMenu conversation={conversation} />}
      </header>
      {muteError && (
        <p role="alert" className="flex items-center justify-between gap-3 border-b border-divider px-4 py-2 text-footnote text-danger-ink">
          {muteError}
          <button type="button" onClick={() => setMuteError(null)} aria-label="Dismiss"
            className="press grid size-7 shrink-0 place-items-center rounded-full hover:bg-fill max-sm:size-11">
            <span aria-hidden="true">×</span>
          </button>
        </p>
      )}

      <div className="flex min-h-0 flex-1 flex-col-reverse overflow-y-auto px-4 py-3" aria-live="polite">
        <div className="flex flex-col gap-1">
          {chat.messages.hasNextPage && (
            <button
              onClick={() => chat.messages.fetchNextPage()}
              disabled={chat.messages.isFetchingNextPage}
              className="press mx-auto mb-2 rounded-full bg-fill px-4 py-1.5 text-footnote font-semibold inline-flex items-center justify-center max-sm:min-h-11"
            >
              {chat.messages.isFetchingNextPage ? "Loading…" : "Load earlier messages"}
            </button>
          )}
          {chat.messages.isPending && <p className="py-6 text-center text-body text-ink-2">Loading messages…</p>}
          {chat.messages.isSuccess && chat.list.length === 0 && (
            <div className="py-10 text-center">
              <p className="text-headline font-semibold">
                {conversation?.other ? "Say hello" : "Start the conversation"}
              </p>
              <p className="mt-1 text-body text-ink-2">
                {conversation?.other
                  ? asking
                    ? `Your first message goes to ${otherName} as a request. You can write more once they accept.`
                    : `Only you and ${otherName} can read this chat.`
                  : "Everyone in this subject and its teachers can read it."}
              </p>
            </div>
          )}

          {chat.list.map((m, i, list) => {
            const prev = chat.list[i - 1];
            const newDay = !prev || dayLabel(prev.created_at) !== dayLabel(m.created_at);
            const grouped =
              !newDay &&
              prev?.sender.id === m.sender.id &&
              new Date(m.created_at).getTime() - new Date(prev.created_at).getTime() < GROUP_GAP_MS;
            const mine = m.sender.id === me?.id;
            const seenUpTo = conversation?.seen_up_to;
            // Blue ticks on every message of mine the other person has read (one-to-one chats
            // where both share "Seen").
            const seen = mine && m.id > 0 && !m.deleted && seenUpTo != null && seenUpTo >= m.id;
            const next = list[i + 1];
            const lastOfRun =
              !next || next.sender.id !== m.sender.id || dayLabel(next.created_at) !== dayLabel(m.created_at);
            const canDelete = !m.deleted && m.id > 0 && (mine || conversation?.is_moderator);
            // A message request opens to reactions once it's accepted.
            const canReact =
              !m.deleted && m.id > 0 && (conversation?.request_status ?? "accepted") === "accepted" && !conversation?.blocked_by_me;

            return (
              <div
                key={m.client_id}
                id={m.id > 0 ? `msg-${m.id}` : undefined}
                className={`${grouped ? "" : "mt-2"} -mx-2 rounded-[14px] px-2 transition-colors duration-700 ${
                  flash === m.id ? "bg-accent/15" : ""
                }`}
              >
                {newDay && (
                  <p className="my-3 text-center">
                    <span className="rounded-full bg-fill px-3 py-1 text-caption font-semibold text-ink-2">
                      {dayLabel(m.created_at)}
                    </span>
                  </p>
                )}
                <MessageRow
                  message={m}
                  mine={mine}
                  seen={seen}
                  first={!grouped}
                  last={lastOfRun}
                  tickable={conversation?.kind === "direct"}
                  // Frequency: your own messages (sent many times a day) appear at once; only new
                  // messages from others arrive with a settle, so they get noticed.
                  animate={!mine && new Date(m.created_at).getTime() > openedAt}
                  showSender={!grouped && !mine && conversation?.kind !== "direct"}
                  canDelete={Boolean(canDelete)}
                  confirming={confirmingDelete === m.id}
                  onAskDelete={() => setConfirmingDelete(m.id)}
                  onCancelDelete={() => setConfirmingDelete(null)}
                  onDelete={async () => {
                    setConfirmingDelete(null);
                    await chat.remove(m);
                  }}
                  onRetry={() => chat.send(m.body, m)}
                  myId={me?.id}
                  canReact={canReact}
                  picking={picking === m.id}
                  onPick={() => setPicking(picking === m.id ? null : m.id)}
                  onReact={(emoji) => {
                    setPicking(null);
                    chat.react(m, emoji);
                  }}
                  showingDetails={details === m.id}
                  onDetails={() => setDetails(details === m.id ? null : m.id)}
                  onRemoveReaction={(emoji) => {
                    setDetails(null);
                    chat.react(m, emoji); // the same emoji again takes yours off
                  }}
                  canReply={canReact && !conversation?.blocked_by_me}
                  onReply={() => startReply(m)}
                  onJump={jumpTo}
                />
              </div>
            );
          })}

          <p className="h-5 pt-1 text-footnote text-ink-2" aria-live="polite">
            {typing.length > 0 && (
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-flex gap-0.5" aria-hidden="true">
                  <span className="pulse-dot size-1.5 rounded-full bg-ink-3" />
                  <span className="pulse-dot size-1.5 rounded-full bg-ink-3 [animation-delay:150ms]" />
                  <span className="pulse-dot size-1.5 rounded-full bg-ink-3 [animation-delay:300ms]" />
                </span>
                {typingText(typing)}
              </span>
            )}
          </p>
        </div>
      </div>

      {askedMe ? (
        <div className="border-t border-divider p-4">
          <p className="text-headline font-semibold">{otherName} wants to message you</p>
          <p className="mt-0.5 text-footnote text-ink-2">
            They can&apos;t send anything else until you accept. If you decline, they won&apos;t be
            able to message you here.
          </p>
          {answerError && <p role="alert" className="mt-2 text-footnote text-danger-ink">{answerError}</p>}
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={() => answer("accept")}
              disabled={answering !== null}
              className="press h-10 flex-1 rounded-full bg-accent px-5 text-body font-semibold text-on-accent disabled:opacity-60 sm:flex-none max-sm:h-11"
            >
              {answering === "accept" ? "Accepting…" : "Accept"}
            </button>
            <button
              type="button"
              onClick={() => setConfirmDecline(true)}
              disabled={answering !== null || confirmDecline}
              aria-expanded={confirmDecline}
              className="press h-10 flex-1 rounded-full bg-fill-strong px-5 text-body font-semibold disabled:opacity-60 sm:flex-none max-sm:h-11"
            >
              Decline
            </button>
          </div>
          {confirmDecline && (
            <div className="arrive mt-3 flex flex-wrap items-center gap-2 rounded-row bg-fill p-3">
              <span className="min-w-0 flex-1 text-footnote text-ink-2">
                Decline {otherName}&apos;s request? This chat will be removed and they won&apos;t be able to message you here.
              </span>
              <button
                type="button"
                onClick={() => setConfirmDecline(false)}
                disabled={answering !== null}
                className="press h-9 rounded-full bg-fill-strong px-4 text-footnote font-semibold disabled:opacity-60 max-sm:min-h-11"
              >
                Keep
              </button>
              <button
                type="button"
                onClick={() => answer("decline")}
                disabled={answering !== null}
                className="press h-9 rounded-full bg-danger px-4 text-footnote font-semibold text-white disabled:opacity-60 max-sm:min-h-11"
              >
                {answering === "decline" ? "Declining…" : "Decline"}
              </button>
            </div>
          )}
        </div>
      ) : conversation?.blocked_by_me ? (
        <BlockedBar conversation={conversation} />
      ) : waitingOnThem || request === "declined" ? (
        <p className="border-t border-divider px-4 py-4 text-footnote text-ink-2">
          {request === "declined"
            ? `${otherName} didn't accept your message request.`
            : `Request sent. You can send more once ${otherName} accepts.`}
        </p>
      ) : (
      <form
        className="border-t border-divider p-3"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {files.length > 0 && (
          <ul aria-label="Files to send" className="mb-2 flex flex-wrap gap-2">
            {files.map((f, i) => (
              <li key={`${f.name}-${i}`} className="flex items-center gap-1.5 rounded-full bg-fill-strong py-1 pr-1 pl-3 text-footnote">
                <span className="max-w-48 truncate font-semibold">{f.name}</span>
                <span className="text-ink-2">{fileSize(f.size)}</span>
                <button type="button" aria-label={`Remove ${f.name}`} onClick={() => setFiles(files.filter((_, j) => j !== i))}
                  className="grid size-6 place-items-center rounded-full hover:bg-fill">
                  <span aria-hidden="true">×</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {fileError && <p role="alert" className="mb-2 px-2 text-footnote text-danger-ink">{fileError}</p>}
        {replyTo && (
          <div className="arrive mb-2 flex items-center gap-2 rounded-[16px] bg-fill p-1.5">
            <Quote quote={quoteOf(replyTo)} mine={false} myId={me?.id} />
            <button
              type="button"
              aria-label="Cancel reply"
              onClick={() => setReplyTo(null)}
              className="press grid size-8 shrink-0 place-items-center rounded-full text-ink-2 hover:bg-fill-strong max-sm:size-11"
            >
              <CloseIcon className="size-4" />
            </button>
          </div>
        )}
        <div className="flex items-end gap-2 rounded-[24px] bg-fill p-1.5 pl-1.5 ring-accent/60 focus-within:ring-2">
          <button type="button" aria-label="Attach files" title="Attach files" onClick={() => fileInput.current?.click()}
            className="press grid size-10 shrink-0 place-items-center rounded-full text-ink-2 hover:bg-fill-strong max-sm:size-11">
            <PaperclipIcon className="size-5" />
          </button>
          <input ref={fileInput} type="file" multiple className="sr-only" tabIndex={-1} aria-hidden="true"
            accept=".pdf,.png,.jpg,.jpeg,.docx,.pptx,.xlsx,.zip,.txt,.md,.csv,.py,.java,.c,.cpp,.h,.js,.ts,.sql,.ipynb"
            onChange={(e) => pickFiles(e.target.files)} />
          <label htmlFor="composer" className="sr-only">
            Message {conversation?.title}
          </label>
          <textarea
            ref={composer}
            id="composer"
            rows={1}
            value={draft}
            maxLength={4000}
            placeholder={`Message ${conversation?.title ?? ""}`}
            onChange={(e) => {
              setDraft(e.target.value);
              if (e.target.value) chat.notifyTyping();
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape" && replyTo) {
                setReplyTo(null);
                return;
              }
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
            className="max-h-40 min-h-9 flex-1 resize-none bg-transparent py-2 text-body outline-none focus-visible:outline-none [field-sizing:content]"
          />
          <button
            type="submit"
            aria-label="Send"
            disabled={!draft.trim() && files.length === 0}
            className="press grid size-10 shrink-0 place-items-center rounded-full bg-accent text-on-accent disabled:opacity-40 max-sm:size-11"
          >
            <SendIcon className="size-5" />
          </button>
        </div>
        <p className="mt-1.5 px-2 text-caption text-ink-3">
          {asking
            ? `Sent as a message request: ${otherName} can accept or decline it.`
            : "Enter to send · Shift+Enter for a new line"}
        </p>
      </form>
      )}
    </section>
  );
}

/** The message a reply answers, quoted: a bar in the sender's colour, their name, the text. */
function Quote({
  quote,
  mine,
  myId,
  onJump,
}: {
  quote: ReplyQuote;
  /** Inside one of my own (accent) bubbles. */
  mine: boolean;
  myId?: number;
  onJump?: (id: number) => void;
}) {
  const who = quote.sender_id === myId ? "You" : quote.sender_name;
  const text = quote.deleted ? "Message removed" : quote.body || (quote.has_files ? "File" : "");
  const inner = (
    <>
      <span className={`block truncate text-caption font-semibold ${mine ? "text-on-accent" : "text-accent-ink"}`}>{who}</span>
      <span className={`line-clamp-2 text-footnote ${mine ? "text-on-accent/85" : "text-ink-2"} ${quote.deleted ? "italic" : ""}`}>
        {text}
      </span>
    </>
  );
  const box = `block min-w-0 flex-1 rounded-[10px] border-l-[3px] px-2.5 py-1.5 text-left ${
    mine ? "border-on-accent/70 bg-black/12" : "border-accent bg-fill-strong"
  }`;
  return onJump && !quote.deleted ? (
    <button type="button" onClick={() => onJump(quote.id)} className={`${box} press`} aria-label={`Reply to ${who}: ${text}. Show it`}>
      {inner}
    </button>
  ) : (
    <span className={box}>{inner}</span>
  );
}

/** Sent, read: one tick once it's stored, two blue ones once the other person has read it. */
function Ticks({ seen, onAccent }: { seen: boolean; onAccent: boolean }) {
  return seen ? (
    <span title="Seen" className={onAccent ? "text-on-accent" : "text-accent-ink"}>
      <ChecksIcon weight="bold" className="size-3.5" />
      <span className="sr-only">Seen</span>
    </span>
  ) : (
    <span title="Sent" className={onAccent ? "text-on-accent/70" : "text-ink-3"}>
      <CheckIcon className="size-3" />
      <span className="sr-only">Sent</span>
    </span>
  );
}

function MessageRow({
  message: m,
  mine,
  seen = false,
  first,
  last,
  tickable,
  animate,
  showSender,
  canDelete,
  confirming,
  onAskDelete,
  onCancelDelete,
  onDelete,
  onRetry,
  myId,
  canReact,
  picking,
  onPick,
  onReact,
  showingDetails,
  onDetails,
  onRemoveReaction,
  canReply,
  onReply,
  onJump,
}: {
  message: ChatMessage;
  mine: boolean;
  /** The other person has read this (one-to-one chats where both share "Seen"). */
  seen?: boolean;
  /** First and last of a run of messages from one person: the first gets the tail corner. */
  first: boolean;
  last: boolean;
  /** One-to-one chats show ticks on my messages. */
  tickable: boolean;
  animate: boolean;
  showSender: boolean;
  canDelete: boolean;
  confirming: boolean;
  onAskDelete: () => void;
  onCancelDelete: () => void;
  onDelete: () => void;
  onRetry: () => void;
  myId?: number;
  canReact: boolean;
  /** This message's reaction bar is open. */
  picking: boolean;
  onPick: () => void;
  onReact: (emoji: string) => void;
  /** The "who reacted" panel is open. */
  showingDetails: boolean;
  onDetails: () => void;
  onRemoveReaction: (emoji: string) => void;
  canReply: boolean;
  onReply: () => void;
  onJump: (id: number) => void;
}) {
  const reactions = m.deleted ? [] : (m.reactions ?? []);
  const myEmoji = reactions.find((r) => myId !== undefined && r.user_ids.includes(myId))?.emoji;
  const onAccent = mine && !m.deleted && !m.failed;
  const bubble = m.deleted
    ? "bg-fill text-ink-3 italic"
    : m.failed
      ? "bg-danger/15 text-ink"
      : mine
        ? "bg-accent text-on-accent"
        : "bg-[var(--cv-surface)] border border-divider";
  // WhatsApp's tail: the first bubble of a run has a sharp corner on the sender's side.
  const corner = first ? (mine ? "rounded-tr-[6px]" : "rounded-tl-[6px]") : "";
  const hasText = m.deleted || !!m.body;
  const files = m.deleted ? [] : (m.attachments ?? []);
  const meta = (
    <span className={`inline-flex items-center gap-1 text-[11px] leading-none tabular-nums ${onAccent ? "text-on-accent/75" : "text-ink-3"}`}>
      {m.pending ? "Sending…" : <time dateTime={m.created_at}>{formatTime(m.created_at)}</time>}
      {mine && tickable && !m.deleted && !m.pending && !m.failed && <Ticks seen={seen} onAccent={onAccent} />}
    </span>
  );

  return (
    <div className={`group flex items-end gap-2 ${mine ? "flex-row-reverse" : ""} ${animate ? "arrive" : ""}`}>
      {!mine && !tickable && (
        <span
          className={`grid size-8 shrink-0 place-items-center rounded-full text-caption font-semibold ${
            last ? "bg-fill-strong" : "invisible"
          }`}
          aria-hidden="true"
        >
          {m.sender.initials}
        </span>
      )}
      <div className={`relative flex max-w-[78%] flex-col ${mine ? "items-end" : "items-start"}`}>
        {showSender && (
          <span className="mb-0.5 flex items-center gap-1.5 px-1 text-caption font-semibold text-ink-2">
            {m.sender.name}
            {m.sender.is_teacher && <span className="rounded-md bg-accent/12 px-1.5 py-px text-accent-ink">Teacher</span>}
          </span>
        )}
        {picking && (
          <div
            data-reacting=""
            role="toolbar"
            aria-label="React to this message"
            className={`react-bar glass-thick relative z-10 mb-1.5 flex gap-0.5 rounded-full p-1 shadow-lg ${mine ? "self-end" : "self-start"}`}
          >
            {REACTIONS.map((emoji) => (
              <button
                key={emoji}
                onClick={() => onReact(emoji)}
                aria-label={myEmoji === emoji ? `Take ${emoji} off` : `React with ${emoji}`}
                aria-pressed={myEmoji === emoji}
                className={`press grid size-9 place-items-center rounded-full text-[20px] leading-none transition-transform hover:scale-110 hover:bg-fill motion-reduce:hover:scale-100 ${
                  myEmoji === emoji ? "bg-accent/15" : ""
                }`}
              >
                {emoji}
              </button>
            ))}
          </div>
        )}
        {(hasText || files.length > 0 || m.reply_to) && (
          <div
            className={`flex flex-col gap-1 rounded-[18px] px-2 pt-1.5 pb-1.5 text-body ${bubble} ${corner} ${
              m.pending ? "opacity-70" : ""
            }`}
          >
            {m.reply_to && !m.deleted && <Quote quote={m.reply_to} mine={onAccent} myId={myId} onJump={onJump} />}
            {files.length > 0 && (
              <div className={`flex flex-col gap-1 ${mine ? "items-end" : "items-start"}`}>
                {files.map((f) =>
                  f.id > 0 && f.content_type.startsWith("image/") ? (
                    <a
                      key={f.id}
                      href={`/api/chat/files/${f.id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block overflow-hidden rounded-[14px]"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element -- private, permission-checked file */}
                      <img src={`/api/chat/files/${f.id}`} alt={f.name} className="max-h-56 max-w-64 object-cover" />
                    </a>
                  ) : (
                    <a
                      key={f.id}
                      href={f.id > 0 ? `/api/chat/files/${f.id}` : undefined}
                      className={`press inline-flex max-w-64 items-center gap-2 rounded-[12px] px-3 py-2 text-footnote font-semibold max-sm:min-h-11 ${
                        onAccent ? "bg-black/12" : "bg-fill-strong"
                      }`}
                    >
                      <PaperclipIcon className="size-4 shrink-0" />
                      <span className="truncate">{f.name}</span>
                      <span className={`shrink-0 font-normal ${onAccent ? "text-on-accent/75" : "text-ink-2"}`}>{fileSize(f.size)}</span>
                    </a>
                  ),
                )}
              </div>
            )}
            {hasText ? (
              <p className="px-1.5 whitespace-pre-wrap break-words">
                {m.deleted ? "Message removed" : m.body}
                {/* Time and ticks sit at the end of the text, inside the bubble. */}
                <span className="float-right ml-3 translate-y-1.5 pt-0.5">{meta}</span>
              </p>
            ) : (
              <span className="self-end px-1.5">{meta}</span>
            )}
          </div>
        )}
        {reactions.length > 0 && (
          <div data-reacting="" className={`relative z-[1] -mt-1.5 flex flex-wrap gap-1 px-2 ${mine ? "justify-end" : ""}`}>
            <button
              onClick={onDetails}
              aria-expanded={showingDetails}
              aria-label={`Reactions: ${reactions.map((r) => `${r.emoji} ${r.count}`).join(", ")}. Show who reacted`}
              className="press inline-flex h-6 items-center gap-1 rounded-full border border-divider bg-[var(--cv-surface)] px-1.5 text-caption font-semibold tabular-nums text-ink-2 shadow-sm"
            >
              {reactions.map((r) => (
                <span key={r.emoji} className="text-[14px] leading-none">
                  {r.emoji}
                </span>
              ))}
              {reactions.reduce((n, r) => n + r.count, 0) > 1 && reactions.reduce((n, r) => n + r.count, 0)}
            </button>
            {showingDetails && (
              <div
                role="dialog"
                aria-label="Who reacted"
                className={`react-bar glass-thick absolute top-7 z-20 w-60 rounded-[16px] p-1.5 shadow-lg ${mine ? "right-0" : "left-0"}`}
              >
                <ul className="flex max-h-60 flex-col overflow-y-auto">
                  {reactions.flatMap((r) =>
                    r.user_ids.map((uid, k) => {
                      const own = uid === myId;
                      return (
                        <li key={`${r.emoji}-${uid}`}>
                          {own && canReact ? (
                            <button
                              onClick={() => onRemoveReaction(r.emoji)}
                              className="press flex w-full items-center gap-2.5 rounded-[10px] px-2 py-1.5 text-left hover:bg-fill max-sm:min-h-11"
                            >
                              <span className="min-w-0 flex-1">
                                <span className="block text-footnote font-semibold">You</span>
                                <span className="block text-caption text-ink-2">Click to remove</span>
                              </span>
                              <span className="text-[20px] leading-none">{r.emoji}</span>
                            </button>
                          ) : (
                            <span className="flex items-center gap-2.5 px-2 py-1.5">
                              <span className="min-w-0 flex-1 truncate text-footnote font-semibold">{own ? "You" : r.names[k]}</span>
                              <span className="text-[20px] leading-none">{r.emoji}</span>
                            </span>
                          )}
                        </li>
                      );
                    }),
                  )}
                </ul>
              </div>
            )}
          </div>
        )}
        {(m.failed || canReply || canReact || canDelete) && (
          <span className="mt-0.5 flex min-h-5 items-center gap-2.5 px-1 text-caption text-ink-3">
            {m.failed && (
              <span className="text-danger-ink">
                Not sent ·{" "}
                <button onClick={onRetry} className="font-semibold underline">
                  Retry
                </button>
              </span>
            )}
            {canReply && (
              <button
                onClick={onReply}
                className="inline-flex items-center gap-1 font-semibold opacity-0 transition-opacity focus:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"
              >
                <ReplyIcon className="size-3.5" />
                Reply
              </button>
            )}
            {canReact && (
              <button
                data-reacting=""
                onClick={onPick}
                aria-expanded={picking}
                className={`font-semibold transition-opacity focus:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100 ${
                  picking ? "text-accent-ink opacity-100" : "opacity-0"
                }`}
              >
                React
              </button>
            )}
            {canDelete &&
              (confirming ? (
                <span className="flex items-center gap-1.5">
                  Delete for everyone?
                  <button onClick={onDelete} className="font-semibold text-danger-ink">
                    Delete
                  </button>
                  <button onClick={onCancelDelete} className="font-semibold">
                    Cancel
                  </button>
                </span>
              ) : (
                <button
                  onClick={onAskDelete}
                  className="font-semibold opacity-0 transition-opacity focus:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"
                >
                  Delete
                </button>
              ))}
          </span>
        )}
      </div>
    </div>
  );
}

/** A one-to-one chat's menu: block (or unblock) the other person, and delete the chat for you. */
function ChatMenu({ conversation: c }: { conversation: Conversation }) {
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState<"block" | "delete" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const qc = useQueryClient();
  const router = useRouter();
  const name = c.other?.name ?? "this person";
  const close = () => {
    setOpen(false);
    setConfirm(null);
    setError(null);
  };
  const pop = useAnchoredPopover<HTMLButtonElement, HTMLDivElement>(open, close, { minWidth: 280 });

  async function run(what: "block" | "unblock" | "delete") {
    setBusy(true);
    setError(null);
    try {
      if (what === "delete") {
        await apiFetch(`/api/chat/conversations/${c.id}`, { method: "DELETE" });
        await qc.invalidateQueries({ queryKey: ["chat", "conversations"] });
        router.replace("/chat");
      } else {
        await apiFetch(`/api/chat/conversations/${c.id}/block`, {
          method: "POST",
          body: JSON.stringify({ blocked: what === "block" }),
        });
        await qc.invalidateQueries({ queryKey: ["chat", "conversations"] });
      }
      close();
    } catch {
      setError("Couldn't do that. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const item = "press flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left text-body hover:bg-fill max-sm:min-h-11";
  return (
    <>
      <button
        ref={pop.anchorRef}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Chat options"
        title="Chat options"
        onClick={() => !pop.justDismissed() && (open ? close() : setOpen(true))}
        className="press grid size-9 shrink-0 place-items-center rounded-full text-ink-2 hover:bg-fill max-sm:size-11"
      >
        <MoreIcon className="size-5" />
      </button>
      <div
        ref={pop.panelRef}
        popover="auto"
        role="menu"
        aria-label="Chat options"
        tabIndex={-1}
        onToggle={pop.onToggle}
        onKeyDown={(e) => e.key === "Escape" && close()}
        style={pop.place}
        className="glass-thick menu-pop fixed inset-auto m-0 w-[280px] rounded-[18px] p-1.5 text-ink outline-none"
      >
        {open &&
          (confirm ? (
            <div className="p-2">
              <p className="text-headline font-semibold">{confirm === "block" ? `Block ${name}?` : "Delete this chat?"}</p>
              <p className="mt-1 text-footnote text-ink-2">
                {confirm === "block"
                  ? "They won't be able to message you or start a new chat with you. They aren't told."
                  : `Its messages are cleared for you only. ${name} keeps their copy, and a new message brings the chat back.`}
              </p>
              {error && (
                <p role="alert" className="mt-2 text-footnote text-danger-ink">
                  {error}
                </p>
              )}
              <div className="mt-3 flex gap-2">
                <button
                  onClick={() => run(confirm)}
                  disabled={busy}
                  className="press h-9 flex-1 rounded-full bg-danger px-4 text-footnote font-semibold text-white disabled:opacity-60 max-sm:h-11"
                >
                  {confirm === "block" ? "Block" : "Delete chat"}
                </button>
                <button
                  onClick={() => setConfirm(null)}
                  className="press h-9 flex-1 rounded-full bg-fill-strong px-4 text-footnote font-semibold max-sm:h-11"
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <>
              {c.blocked_by_me ? (
                <button role="menuitem" className={item} disabled={busy} onClick={() => run("unblock")}>
                  <BlockIcon className="size-5 text-ink-2" />
                  Unblock {name}
                </button>
              ) : (
                <button role="menuitem" className={`${item} text-danger-ink`} onClick={() => setConfirm("block")}>
                  <BlockIcon className="size-5" />
                  Block {name}
                </button>
              )}
              <button role="menuitem" className={`${item} text-danger-ink`} onClick={() => setConfirm("delete")}>
                <TrashIcon className="size-5" />
                Delete chat
              </button>
              {error && (
                <p role="alert" className="px-2.5 py-1 text-footnote text-danger-ink">
                  {error}
                </p>
              )}
            </>
          ))}
      </div>
    </>
  );
}

/** Instead of the composer while you've blocked the other person. */
function BlockedBar({ conversation: c }: { conversation: Conversation }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function unblock() {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/chat/conversations/${c.id}/block`, { method: "POST", body: JSON.stringify({ blocked: false }) });
      await qc.invalidateQueries({ queryKey: ["chat", "conversations"] });
    } catch (err) {
      setError(errorDetail(err, "Couldn't unblock. Try again."));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex flex-wrap items-center justify-center gap-3 border-t border-divider px-4 py-3 text-footnote text-ink-2">
      <span>You blocked {c.other?.name ?? "this person"}.</span>
      {error && <span role="alert" className="w-full text-center text-danger-ink">{error}</span>}
      <button
        onClick={unblock}
        disabled={busy}
        className="press h-9 rounded-full bg-fill-strong px-4 font-semibold text-ink disabled:opacity-60 max-sm:h-11"
      >
        {busy ? "Unblocking…" : "Unblock"}
      </button>
    </div>
  );
}
