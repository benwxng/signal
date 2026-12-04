import Link from "next/link";
import {
  getDashboardData,
  resolveLimit,
  DEFAULT_LIMIT,
  LIMIT_STEP,
} from "@/lib/data";
import { FILTERS, SORTS, resolveFilter, resolveSort } from "@/lib/filters";
import FollowerCard from "@/app/components/FollowerCard";

function buildHref(filterKey: string, sortKey: string, n?: number) {
  const params = new URLSearchParams();
  if (filterKey !== "all") params.set("filter", filterKey);
  if (sortKey !== "signal") params.set("sort", sortKey);
  if (n && n !== DEFAULT_LIMIT) params.set("n", String(n));
  const qs = params.toString();
  return qs ? `/?${qs}` : "/";
}

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string; sort?: string; n?: string }>;
}) {
  const sp = await searchParams;
  const filter = resolveFilter(sp.filter);
  const sort = resolveSort(sp.sort);
  const limit = resolveLimit(sp.n);

  const { rows, totalFollowers, totalAnalyzed, totalMatching } =
    await getDashboardData({
      filter: sp.filter,
      sort: sp.sort,
      limit,
    });

  const pipelineNotRun = totalFollowers === 0 && totalAnalyzed === 0;

  return (
    <div className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6">
      {/* header */}
      <header className="mb-6 border-b border-border pb-4">
        <h1 className="text-[15px] font-semibold tracking-tight text-foreground">
          Signal
        </h1>
        <p className="tabular mt-1 text-[12px] text-muted">
          {totalFollowers.toLocaleString()} followers · {totalAnalyzed.toLocaleString()}{" "}
          analyzed · top {rows.length.toLocaleString()} of{" "}
          {totalMatching.toLocaleString()} shown
        </p>
      </header>

      {!pipelineNotRun && (
        <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          {/* filter chips */}
          <nav className="flex flex-wrap gap-1.5">
            {FILTERS.map((f) => {
              const active = f.key === filter.key;
              return (
                <Link
                  key={f.key}
                  href={buildHref(f.key, sort.key)}
                  className={`border px-2.5 py-1 text-[12px] transition-colors ${
                    active
                      ? "border-accent text-accent"
                      : "border-border text-muted hover:border-border-strong hover:text-foreground"
                  }`}
                >
                  {f.label}
                </Link>
              );
            })}
          </nav>

          {/* sort chips */}
          <nav className="flex flex-wrap gap-1.5">
            {SORTS.map((s) => {
              const active = s.key === sort.key;
              return (
                <Link
                  key={s.key}
                  href={buildHref(filter.key, s.key)}
                  className={`border px-2.5 py-1 text-[12px] transition-colors ${
                    active
                      ? "border-accent text-accent"
                      : "border-border text-muted hover:border-border-strong hover:text-foreground"
                  }`}
                >
                  {s.label}
                </Link>
              );
            })}
          </nav>
        </div>
      )}

      {/* content */}
      {pipelineNotRun ? (
        <EmptyPipelineState />
      ) : rows.length === 0 ? (
        <EmptyFilterState />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3">
            {rows.map((row) => (
              <FollowerCard key={row.id} row={row} />
            ))}
          </div>
          {totalMatching > rows.length && (
            <div className="mt-4 flex justify-center">
              <Link
                href={buildHref(filter.key, sort.key, limit + LIMIT_STEP)}
                className="border border-border px-4 py-1.5 text-[12px] text-muted transition-colors hover:border-border-strong hover:text-foreground"
              >
                Show {Math.min(LIMIT_STEP, totalMatching - rows.length)} more
              </Link>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function EmptyPipelineState() {
  return (
    <div className="flex flex-col items-center gap-3 border border-border bg-surface px-6 py-16 text-center">
      <p className="text-[13px] text-foreground">Pipeline hasn&apos;t run yet.</p>
      <p className="max-w-sm text-[12px] leading-relaxed text-muted">
        No followers have been ingested and analyzed yet. Run the pipeline to
        populate this dashboard.
      </p>
      <pre className="tabular mt-2 border border-border bg-background px-3 py-2 text-[12px] text-muted-2">
        pnpm ingest && pnpm filter && pnpm classify
      </pre>
    </div>
  );
}

function EmptyFilterState() {
  return (
    <div className="flex flex-col items-center gap-2 border border-border bg-surface px-6 py-16 text-center">
      <p className="text-[13px] text-foreground">No matches for this filter.</p>
      <p className="max-w-sm text-[12px] leading-relaxed text-muted">
        Try a different category, or select &ldquo;All&rdquo; to see everyone
        analyzed so far.
      </p>
    </div>
  );
}
