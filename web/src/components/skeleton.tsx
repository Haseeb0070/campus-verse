/**
 * What a page shows while its data loads: grey shapes in the layout of what's coming (a list, a
 * grid of cards, or a block of text), breathing gently, so the page doesn't jump when it arrives.
 * Screen readers hear "Loading" once.
 */
export function Loading({ kind = "list", rows = 4, className = "" }: {
  kind?: "list" | "cards" | "text" | "line";
  rows?: number;
  className?: string;
}) {
  const items = Array.from({ length: rows }, (_, i) => i);
  if (kind === "line") {
    return (
      <span role="status" aria-label="Loading" className={`skeleton inline-block h-4 w-28 rounded-full align-middle ${className}`} />
    );
  }
  return (
    <div role="status" aria-label="Loading" className={`skeleton-group ${className}`}>
      {kind === "cards" ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {items.map((i) => (
            <div key={i} className="glass flex flex-col gap-3 rounded-card p-5">
              <span className="skeleton h-5 w-3/5 rounded-full" />
              <span className="skeleton h-3.5 w-2/5 rounded-full" />
              <span className="skeleton mt-2 h-2.5 w-full rounded-full" />
            </div>
          ))}
        </div>
      ) : kind === "text" ? (
        <div className="glass flex flex-col gap-3 rounded-card p-6">
          <span className="skeleton h-6 w-1/2 rounded-full" />
          {items.map((i) => (
            <span key={i} className="skeleton h-3.5 rounded-full" style={{ width: `${92 - ((i * 17) % 40)}%` }} />
          ))}
        </div>
      ) : (
        <ul className="glass flex flex-col rounded-card p-2">
          {items.map((i) => (
            <li key={i} className="flex items-center gap-3 p-3">
              <span className="skeleton size-10 shrink-0 rounded-full" />
              <span className="flex min-w-0 flex-1 flex-col gap-2">
                <span className="skeleton h-4 rounded-full" style={{ width: `${58 - ((i * 13) % 26)}%` }} />
                <span className="skeleton h-3 rounded-full" style={{ width: `${80 - ((i * 19) % 34)}%` }} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
