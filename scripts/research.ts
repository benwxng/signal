// Phase 3 (OPTIONAL, manual): deep research on the highest-signal followers.
// Uses claude-sonnet-5 with the web_search tool to verify current
// company/role/firm/portfolio/linkedin/notable work, one profile per
// iteration, then a forced-tool call to extract structured output.
//
// NOTE: tool_choice can't force a specific tool AND let the model freely use
// web_search first in the same turn — forcing a tool makes the model call it
// immediately. So each profile is two requests: (1) auto tool_choice with
// web_search enabled, so the model can actually search, followed by
// (2) a forced call to the `record_research` tool to extract structured
// data from what it just found. This is intentional, not batching.
//
// Run with: pnpm research           (top 25 by signal_score)
//           pnpm research -- --limit 5

import Anthropic from "@anthropic-ai/sdk";
import { loadEnv, supabaseAdmin, isEntryPoint } from "./lib";

loadEnv();

const MODEL = "claude-sonnet-5";
const DEFAULT_LIMIT = 25;
const PAGE_SIZE = 200;

const RESEARCH_TOOL: Anthropic.Tool = {
  name: "record_research",
  description:
    "Record structured research findings about a person, based on the web research just performed. Use an empty string for anything you couldn't verify.",
  input_schema: {
    type: "object",
    properties: {
      current_company: { type: "string" },
      current_role: { type: "string" },
      investment_firm: { type: "string" },
      portfolio: {
        type: "array",
        items: { type: "string" },
        description: "Notable portfolio companies/investments, if this person is an investor.",
      },
      personal_website: { type: "string" },
      linkedin_url: { type: "string" },
      notable_work: { type: "string" },
      recent_activity: { type: "string" },
    },
    required: [
      "current_company",
      "current_role",
      "investment_firm",
      "portfolio",
      "personal_website",
      "linkedin_url",
      "notable_work",
      "recent_activity",
    ],
  },
};

interface FollowerRow {
  x_id: string;
  username: string;
  name: string | null;
  bio: string | null;
  location: string | null;
  website: string | null;
}

interface Candidate {
  follower_id: string;
  signal_score: number | null;
}

interface ResearchResult {
  current_company?: string;
  current_role?: string;
  investment_firm?: string;
  portfolio?: string[];
  personal_website?: string;
  linkedin_url?: string;
  notable_work?: string;
  recent_activity?: string;
}

interface Source {
  url: string;
  title?: string;
}

function parseLimitArg(args: string[], fallback: number): number {
  const idx = args.indexOf("--limit");
  if (idx === -1) return fallback;
  const value = Number(args[idx + 1]);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

async function getResearchedFollowerIds(
  db: ReturnType<typeof supabaseAdmin>
): Promise<Set<string>> {
  const ids = new Set<string>();
  let from = 0;
  for (;;) {
    const { data, error } = await db
      .from("research")
      .select("follower_id")
      .range(from, from + PAGE_SIZE - 1);
    if (error) {
      throw new Error(`Failed to list existing research rows: ${error.message}`);
    }
    const rows = data ?? [];
    for (const row of rows) ids.add((row as { follower_id: string }).follower_id);
    if (rows.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }
  return ids;
}

async function getCandidates(
  db: ReturnType<typeof supabaseAdmin>,
  researched: Set<string>,
  limit: number
): Promise<Candidate[]> {
  const candidates: Candidate[] = [];
  let from = 0;
  for (;;) {
    const { data, error } = await db
      .from("follower_analysis")
      .select("follower_id, signal_score, worth_researching")
      .eq("worth_researching", true)
      .order("signal_score", { ascending: false })
      .range(from, from + PAGE_SIZE - 1);
    if (error) {
      throw new Error(`Failed to select research candidates: ${error.message}`);
    }
    const rows = (data ?? []) as Candidate[];
    for (const row of rows) {
      if (!researched.has(row.follower_id)) {
        candidates.push(row);
        if (candidates.length >= limit) return candidates;
      }
    }
    if (rows.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }
  return candidates;
}

function buildProfileContext(f: FollowerRow): string {
  return `X username: @${f.username}
Name: ${f.name ?? ""}
Bio: ${f.bio ?? ""}
Location: ${f.location ?? ""}
Website listed on profile: ${f.website ?? "none"}`;
}

function extractSources(content: Anthropic.ContentBlock[]): Source[] {
  const sources: Source[] = [];
  for (const block of content) {
    if ((block as { type: string }).type === "web_search_tool_result") {
      const result = (block as unknown as { content: unknown }).content;
      if (Array.isArray(result)) {
        for (const item of result as Array<{ url?: string; title?: string }>) {
          if (item?.url) sources.push({ url: item.url, title: item.title });
        }
      }
    }
  }
  return sources;
}

async function researchProfile(
  anthropic: Anthropic,
  follower: FollowerRow
): Promise<{ result: ResearchResult; sources: Source[] } | null> {
  const context = buildProfileContext(follower);

  // Turn 1: free-form research with web_search available (auto tool_choice
  // so the model can actually decide to search, up to 3 times).
  const messages: Anthropic.MessageParam[] = [
    {
      role: "user",
      content:
        `Research this person's current professional situation using web search, then summarize what you find.\n\n${context}\n\n` +
        "Focus on: current company & role, investment firm & portfolio (if an investor), personal website, " +
        "LinkedIn URL, notable work, and recent activity. Prefer primary sources (their own site, LinkedIn, " +
        "reputable press) over speculation. If you can't verify something, say so plainly.",
    },
  ];

  const searchResponse = await anthropic.messages.create({
    model: MODEL,
    max_tokens: 4096,
    tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 3 }],
    messages,
  });

  const sources = extractSources(searchResponse.content);
  messages.push({ role: "assistant", content: searchResponse.content });
  messages.push({
    role: "user",
    content:
      "Based on your research above, call the record_research tool with the structured result. " +
      "Use an empty string for any field you couldn't verify.",
  });

  // Turn 2: forced structured extraction from the research just performed.
  const structuredResponse = await anthropic.messages.create({
    model: MODEL,
    max_tokens: 2048,
    tools: [RESEARCH_TOOL],
    tool_choice: { type: "tool", name: "record_research" },
    messages,
  });

  const toolUse = structuredResponse.content.find(
    (b): b is Anthropic.ToolUseBlock => b.type === "tool_use"
  );
  if (!toolUse) return null;

  return { result: toolUse.input as ResearchResult, sources };
}

async function main(): Promise<void> {
  console.warn(
    "\n⚠️  COST WARNING: research.ts calls claude-sonnet-5 with web search (up to 3 searches " +
      "per profile, 2 requests per profile) — this is meaningfully more expensive per-profile " +
      "than classify.ts (which uses claude-haiku-4-5). Run it deliberately, on a small batch.\n"
  );

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    console.error("ANTHROPIC_API_KEY is not set in the environment.");
    process.exit(1);
  }
  const anthropic = new Anthropic({ apiKey });
  const db = supabaseAdmin();

  const limit = parseLimitArg(process.argv.slice(2), DEFAULT_LIMIT);

  console.log("[research] Fetching already-researched follower ids...");
  const researched = await getResearchedFollowerIds(db);

  console.log(
    `[research] Finding top ${limit} candidates by signal_score (worth_researching=true, not yet researched)...`
  );
  const candidates = await getCandidates(db, researched, limit);

  if (candidates.length === 0) {
    console.log(
      "[research] No candidates found (worth_researching=true and not yet researched). Exiting."
    );
    return;
  }

  const ids = candidates.map((c) => c.follower_id);
  const { data: followerRows, error } = await db
    .from("followers")
    .select("x_id, username, name, bio, location, website")
    .in("x_id", ids);
  if (error) {
    throw new Error(`Failed to load follower profiles: ${error.message}`);
  }
  const followersById = new Map<string, FollowerRow>(
    ((followerRows ?? []) as FollowerRow[]).map((f) => [f.x_id, f])
  );

  console.log(`[research] Researching ${candidates.length} profile(s)...`);

  let done = 0;
  for (const candidate of candidates) {
    const follower = followersById.get(candidate.follower_id);
    if (!follower) {
      console.warn(
        `[research] No followers row for ${candidate.follower_id}, skipping.`
      );
      continue;
    }

    try {
      const outcome = await researchProfile(anthropic, follower);
      if (!outcome) {
        console.warn(
          `[research] No structured result for @${follower.username} (${follower.x_id}), skipping.`
        );
        continue;
      }

      const { result, sources } = outcome;
      const { error: upsertError } = await db.from("research").upsert(
        [
          {
            follower_id: follower.x_id,
            current_company: result.current_company || null,
            current_role: result.current_role || null,
            investment_firm: result.investment_firm || null,
            portfolio: result.portfolio && result.portfolio.length > 0 ? result.portfolio : null,
            personal_website: result.personal_website || null,
            linkedin_url: result.linkedin_url || null,
            notable_work: result.notable_work || null,
            recent_activity: result.recent_activity || null,
            sources: sources.length > 0 ? sources : null,
            raw: result,
          },
        ],
        { onConflict: "follower_id" }
      );
      if (upsertError) {
        throw new Error(`Failed to upsert research row: ${upsertError.message}`);
      }

      done++;
      console.log(
        `[research] (${done}/${candidates.length}) Researched @${follower.username}`
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(
        `[research] Failed to research @${follower.username} (${follower.x_id}): ${message}`
      );
    }
  }

  console.log(`[research] Complete. ${done}/${candidates.length} profiles researched.`);
}

if (isEntryPoint(import.meta.url)) {
  main().catch((err) => {
    console.error("[research] Failed:", err);
    process.exit(1);
  });
}

export { main };
