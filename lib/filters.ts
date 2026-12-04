// Filter chip + sort definitions shared between the page (server-rendered
// links) and the data layer (query building). Category values must match
// exactly what the classifier writes into follower_analysis.category.

export type FilterKey =
  | "all"
  | "vc"
  | "founder"
  | "designer"
  | "recruiter"
  | "engineer"
  | "builder"
  | "operator";

export const FILTERS: { key: FilterKey; label: string; categories: string[] | null }[] = [
  { key: "all", label: "All", categories: null },
  { key: "vc", label: "VC", categories: ["Venture Capital", "Angel Investor"] },
  { key: "founder", label: "Founder", categories: ["Founder"] },
  { key: "designer", label: "Designer", categories: ["Designer"] },
  { key: "recruiter", label: "Recruiter", categories: ["Recruiter"] },
  { key: "engineer", label: "Engineer", categories: ["Software Engineer", "Design Engineer"] },
  { key: "builder", label: "Builder", categories: ["Builder", "Indie Hacker"] },
  { key: "operator", label: "Operator", categories: ["Operator"] },
];

export function resolveFilter(key: string | undefined): (typeof FILTERS)[number] {
  return FILTERS.find((f) => f.key === key) ?? FILTERS[0];
}

export type SortKey = "signal" | "reach" | "relevance" | "credibility" | "followers";

export const SORTS: { key: SortKey; label: string; column: string }[] = [
  { key: "signal", label: "Highest Signal", column: "signal_score" },
  { key: "reach", label: "Best To Reach Out To", column: "reachability_score" },
  { key: "relevance", label: "Most Relevant", column: "relevance_score" },
  { key: "credibility", label: "Most Credible", column: "credibility_score" },
  // Orders the parent query by a column on the embedded `followers` row
  // (PostgREST to-one embedded ordering).
  { key: "followers", label: "Most Followers", column: "followers(followers_count)" },
];

export function resolveSort(key: string | undefined): (typeof SORTS)[number] {
  return SORTS.find((s) => s.key === key) ?? SORTS[0];
}
