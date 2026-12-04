import { supabase } from "./supabase";
import { resolveFilter, resolveSort } from "./filters";
import type { AnalysisRow } from "./types";

export const DEFAULT_LIMIT = 100;
export const LIMIT_STEP = 100;
const MAX_LIMIT = 2000;

export function resolveLimit(n?: string): number {
  const parsed = Number(n);
  if (!Number.isFinite(parsed) || parsed < 1) return DEFAULT_LIMIT;
  return Math.min(Math.floor(parsed), MAX_LIMIT);
}

export type DashboardData = {
  rows: AnalysisRow[];
  totalFollowers: number;
  totalAnalyzed: number;
  /** Total rows matching the active category filter (before the limit). */
  totalMatching: number;
};

export async function getDashboardData(params: {
  filter?: string;
  sort?: string;
  limit?: number;
}): Promise<DashboardData> {
  const filter = resolveFilter(params.filter);
  const sort = resolveSort(params.sort);
  const limit = params.limit ?? DEFAULT_LIMIT;

  let query = supabase
    .from("follower_analysis")
    .select("*, followers(*, research(*), outreach(*))", { count: "exact" })
    .order(sort.column, { ascending: false, nullsFirst: false })
    .limit(limit);

  if (filter.categories) {
    query = query.in("category", filter.categories);
  }

  const [{ data, error, count }, followersCount, analyzedCount] =
    await Promise.all([
      query,
      supabase.from("followers").select("*", { count: "exact", head: true }),
      supabase
        .from("follower_analysis")
        .select("*", { count: "exact", head: true }),
    ]);

  if (error) {
    throw new Error(`Failed to load dashboard data: ${error.message}`);
  }

  return {
    rows: (data ?? []) as unknown as AnalysisRow[],
    totalFollowers: followersCount.count ?? 0,
    totalAnalyzed: analyzedCount.count ?? 0,
    totalMatching: count ?? 0,
  };
}
