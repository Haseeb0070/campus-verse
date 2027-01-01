"use client";

import { ChipGroup } from "@/components/chip-group";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { PostCard } from "@/components/post-card";
import { apiFetch, errorDetail } from "@/lib/api";
import { useFeed, useFeedAudiences } from "@/lib/feed";
import { useUploadRules } from "@/lib/queries";
import { fileSize } from "@/lib/format";
import { Select } from "@/components/select";
import { PageTitle } from "@/components/page-title";
import { EmptyState } from "@/components/empty-state";
import { Loading } from "@/components/skeleton";
import { ErrorState } from "@/components/error-state";
import { LeaveGuard } from "@/components/leave-guard";

export default function FeedPage() {
  const audiences = useFeedAudiences();
  const [scope, setScope] = useState("");
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const feed = useFeed(scope, q);
  const posts = feed.data?.pages.flat() ?? [];

  useEffect(() => {
    const t = setTimeout(() => setQ(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  // Arriving from a notification (/feed#post-12): once posts have loaded, bring that post into
  // view and outline it for a moment. Client-side links don't trigger CSS :target.
  const [found, setFound] = useState<string | null>(null);
  const loaded = feed.isSuccess;
  useEffect(() => {
    if (!loaded) return;
    const id = window.location.hash.slice(1);
    const post = id ? document.getElementById(id) : null;
    if (!post) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    post.scrollIntoView({ block: "center", behavior: still ? "auto" : "smooth" });
    setFound(id);
    const done = setTimeout(() => setFound(null), 2600);
    return () => clearTimeout(done);
  }, [loaded]);

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5">
      <header>
        <p className="text-body font-semibold text-ink-2">Questions, notes and news from your spaces</p>
        <PageTitle className="mt-1 text-large-title font-bold" text="Feed" />
      </header>

      <Composer />

      <div className="flex flex-wrap items-center gap-3">
        <ChipGroup label="Space" value={scope} onChange={setScope}
          options={[{ value: "", label: "Everything" }, ...(audiences.data ?? []).map((a) => ({ value: a.key, label: a.label }))]} />
        <label className="min-w-[12rem] flex-1">
          <span className="sr-only">Search posts</span>
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search posts"
            className="glass h-11 w-full rounded-full px-4 text-body outline-none focus:ring-2 focus:ring-accent/50" />
        </label>
      </div>

      {feed.isPending && <Loading rows={4} />}
      {feed.isError && <ErrorState error={feed.error} onRetry={() => feed.refetch()} what="the feed" />}
      {feed.isSuccess && posts.length === 0 && (
        <EmptyState title={q ? "No posts match" : "Nothing here yet"}>
          {q ? "Try other words." : "Ask a question or share something useful with your classmates."}
        </EmptyState>
      )}

      <div className="flex flex-col gap-4">
        {posts.map((p) => (
          <PostCard key={p.id} post={p} highlight={found === `post-${p.id}`} />
        ))}
      </div>

      {feed.isFetchNextPageError && (
        <ErrorState compact onRetry={() => feed.fetchNextPage()} what="older posts" />
      )}
      {feed.hasNextPage && !feed.isFetchNextPageError && (
        <button onClick={() => feed.fetchNextPage()} disabled={feed.isFetchingNextPage}
          className="press mx-auto h-10 rounded-full bg-fill-strong px-5 text-footnote font-semibold max-sm:h-11">
          {feed.isFetchingNextPage ? "Loading…" : "Show older posts"}
        </button>
      )}
    </div>
  );
}

function Composer() {
  const queryClient = useQueryClient();
  const audiences = useFeedAudiences();
  const [body, setBody] = useState("");
  const [target, setTarget] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [fileKey, setFileKey] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const rules = useUploadRules().data;
  const chosen = target || audiences.data?.[0]?.key || "";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!body.trim() && files.length === 0) return setError("Write something or attach a file.");
    if (!chosen) return setError("Choose where to post.");
    if (files.length > 4) return setError("Attach up to 4 files.");
    if (rules && files.some((f) => f.size > rules.max_mb * 1024 * 1024))
      return setError(`Each file can be up to ${rules.max_mb} MB.`);
    const form = new FormData();
    form.append("body", body);
    form.append("targets", chosen);
    files.forEach((f) => form.append("files", f));
    setBusy(true);
    setError(null);
    try {
      await apiFetch("/api/feed/posts", { method: "POST", body: form });
      setBody("");
      setFiles([]);
      setFileKey((k) => k + 1);
      await queryClient.invalidateQueries({ queryKey: ["feed"] });
    } catch (err) {
      setError(errorDetail(err, "Couldn't post. Try again."));
    } finally {
      setBusy(false);
    }
  }

  if (audiences.isSuccess && audiences.data.length === 0) return null;

  function pick(list: FileList | null) {
    const picked = Array.from(list ?? []);
    if (picked.length === 0) return;
    // Picking again adds to what's already chosen instead of replacing it.
    setFiles((prev) => [
      ...prev,
      ...picked.filter((f) => !prev.some((p) => p.name === f.name && p.size === f.size)),
    ]);
    setFileKey((k) => k + 1);
    setError(null);
  }

  const dirty = !busy && (body.trim() !== "" || files.length > 0);

  return (
    <form onSubmit={submit} noValidate className="glass flex flex-col gap-3 rounded-card p-5">
      <LeaveGuard when={dirty} what="your post" />
      <label htmlFor="new-post" className="sr-only">New post</label>
      <textarea id="new-post" value={body} maxLength={5000} rows={3} onChange={(e) => setBody(e.target.value)}
        placeholder="Ask a question or share something useful"
        className="resize-none rounded-control bg-fill px-4 py-3 text-body outline-none focus:ring-2 focus:ring-accent/50" />
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-footnote font-semibold text-ink-2">
          Post to
          <Select value={chosen} onChange={setTarget} label="Post to"
            className="h-9 max-w-64 rounded-full bg-fill-strong px-3 text-footnote font-semibold text-ink"
            options={(audiences.data ?? []).map((a) => ({ value: a.key, label: a.label, detail: a.detail }))} />
        </label>
        <label className="press inline-flex h-9 cursor-pointer items-center rounded-full bg-fill-strong px-3 text-footnote font-semibold focus-within:ring-2 focus-within:ring-accent/50 max-sm:min-h-11">
          {files.length > 0 ? "Add more" : "Add photo or PDF"}
          <input key={fileKey} type="file" multiple accept=".png,.jpg,.jpeg,.pdf" className="sr-only"
            onChange={(e) => pick(e.target.files)} />
        </label>
        <button type="submit" disabled={busy}
          className="press ml-auto h-10 rounded-full bg-accent px-5 text-body font-semibold text-on-accent disabled:opacity-60 max-sm:h-11">
          {busy ? "Posting…" : "Post"}
        </button>
      </div>
      {files.length > 0 && (
        <ul aria-label="Files to attach" className="flex flex-wrap gap-2">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="flex items-center gap-1.5 rounded-full bg-fill-strong py-1 pr-1 pl-3 text-footnote">
              <span className="max-w-48 truncate font-semibold">{f.name}</span>
              <span className="text-ink-2">{fileSize(f.size)}</span>
              <button type="button" aria-label={`Remove ${f.name}`} onClick={() => setFiles(files.filter((_, j) => j !== i))}
                className="grid size-6 place-items-center rounded-full hover:bg-fill max-sm:size-9">
                <span aria-hidden="true">×</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert" className="text-footnote text-danger-ink">{error}</p>}
    </form>
  );
}
