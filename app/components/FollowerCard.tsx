import type { AnalysisRow } from "@/lib/types";
import { formatCompactCount, initials } from "@/lib/format";

function VerifiedBadge() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-3.5 w-3.5 shrink-0 fill-accent"
      aria-label="Verified"
    >
      <path d="M12 1.5 14.6 3.9 18.1 3.5 18.9 7 22.1 8.8 20.7 12 22.1 15.2 18.9 17 18.1 20.5 14.6 20.1 12 22.5 9.4 20.1 5.9 20.5 5.1 17 1.9 15.2 3.3 12 1.9 8.8 5.1 7 5.9 3.5 9.4 3.9Z" />
      <path
        d="M8.5 12.2 10.8 14.5 15.5 9.5"
        stroke="var(--background)"
        strokeWidth="1.6"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function FollowerCard({ row }: { row: AnalysisRow }) {
  const f = row.followers;
  if (!f) return null;

  const research = f.research;
  const roleLine =
    research?.current_role || research?.current_company
      ? [research.current_role, research.current_company].filter(Boolean).join(" @ ")
      : research?.investment_firm
        ? `Investor @ ${research.investment_firm}`
        : null;

  return (
    <div className="border border-border bg-surface p-3 transition-colors hover:bg-surface-hover hover:border-border-strong">
      {/* header row */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          {f.profile_image_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={f.profile_image_url}
              alt=""
              width={36}
              height={36}
              className="h-9 w-9 shrink-0 rounded-full border border-border object-cover"
            />
          ) : (
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-border bg-background text-[11px] font-medium text-muted">
              {initials(f.name, f.username)}
            </div>
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-1">
              <span className="truncate text-[13px] font-medium text-foreground">
                {f.name || f.username}
              </span>
              {f.verified && <VerifiedBadge />}
            </div>
            <a
              href={`https://x.com/${f.username}`}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[12px] text-muted hover:text-accent"
            >
              @{f.username}
            </a>
          </div>
        </div>

        <span className="shrink-0 border border-border px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-muted">
          {row.category}
        </span>
      </div>

      {/* meta row */}
      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted">
        <span className="tabular">{formatCompactCount(f.followers_count)} followers</span>
        {row.worth_researching && <span className="text-positive">· worth researching</span>}
      </div>

      {/* bio / summary */}
      {(row.summary || f.bio) && (
        <p className="mt-2 line-clamp-2 text-[12px] leading-snug text-muted">
          {row.summary || f.bio}
        </p>
      )}

      {/* research */}
      {(roleLine || research?.linkedin_url || research?.personal_website) && (
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border pt-2 text-[11px]">
          {roleLine && <span className="text-foreground/80">{roleLine}</span>}
          {research?.linkedin_url && (
            <a
              href={research.linkedin_url}
              target="_blank"
              rel="noopener noreferrer"
              className="text-muted hover:text-accent"
            >
              linkedin ↗
            </a>
          )}
          {research?.personal_website && (
            <a
              href={research.personal_website}
              target="_blank"
              rel="noopener noreferrer"
              className="text-muted hover:text-accent"
            >
              website ↗
            </a>
          )}
        </div>
      )}
    </div>
  );
}
