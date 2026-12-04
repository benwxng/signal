// Phase 2: classify `followers` rows with filter_status='passed' that don't
// yet have a `follower_analysis` row, using claude-haiku-4-5 in batches of 10
// with a forced tool call for structured output.
//
// Run with: pnpm classify
// Smoke test a few rows: pnpm classify -- --limit 5

import Anthropic from "@anthropic-ai/sdk";
import { loadEnv, supabaseAdmin, withBackoff, isEntryPoint } from "./lib";

loadEnv();

const MODEL = "claude-haiku-4-5";
const BATCH_SIZE = 10;
const MAX_CONCURRENCY = 4;
const PAGE_SIZE = 1000;

const CATEGORIES = [
  "Venture Capital",
  "Angel Investor",
  "Founder",
  "Designer",
  "Design Engineer",
  "Software Engineer",
  "Recruiter",
  "Talent",
  "Product Manager",
  "Operator",
  "Creator",
  "Researcher",
  "Student",
  "Other",
] as const;
type Category = (typeof CATEGORIES)[number];

const SYSTEM_PROMPT = `You are helping an up-and-coming designer / product-builder / founder triage their X (Twitter) followers.
They are looking for collaborators, mentors, investors, recruiters, and exceptional builders in design, product, and startups/VC.

For each profile, classify it and score it for THIS user's purposes — not general fame or follower count.
Reward actionability and relevance over raw follower count: a designer-recruiter at a good startup is a
better result than a celebrity VC who will never reply. Be honest and calibrated — most profiles are "Other"
or low-signal, and that's fine.

Score definitions (0-100 each):
- relevance_score: how relevant is this person to design/product/startups/VC/recruiting, for this specific user?
- credibility_score: how credible/substantive is this person's track record, based on their bio/profile alone?
- reachability_score: how realistic is it that this user could actually get a reply from this person
  (smaller accounts, direct bios, non-celebrities score higher here than mega-celebrities)?

Call the classify_profiles tool with one result per input profile, in the same order given.`;

const CLASSIFY_TOOL: Anthropic.Tool = {
  name: "classify_profiles",
  description:
    "Return a structured classification for each X profile provided, in the same order as given.",
  input_schema: {
    type: "object",
    properties: {
      results: {
        type: "array",
        description:
          "One classification object per input profile, in the same order as the input.",
        items: {
          type: "object",
          properties: {
            x_id: {
              type: "string",
              description: "The x_id of the profile this result is for.",
            },
            category: { type: "string", enum: CATEGORIES as unknown as string[] },
            confidence: {
              type: "number",
              description: "0-1 confidence in the category assignment.",
            },
            summary: { type: "string", description: "One sentence summary." },
            why_they_matter: { type: "string" },
            why_reach_out: { type: "string" },
            worth_researching: { type: "boolean" },
            relevance_score: { type: "number", description: "0-100" },
            credibility_score: { type: "number", description: "0-100" },
            reachability_score: { type: "number", description: "0-100" },
          },
          required: [
            "x_id",
            "category",
            "confidence",
            "summary",
            "why_they_matter",
            "why_reach_out",
            "worth_researching",
            "relevance_score",
            "credibility_score",
            "reachability_score",
          ],
        },
      },
    },
    required: ["results"],
  },
};

interface FollowerRow {
  x_id: string;
  username: string;
  name: string | null;
  bio: string | null;
  location: string | null;
  website: string | null;
  verified_type: string | null;
  followers_count: number | null;
  following_count: number | null;
  tweet_count: number | null;
}

interface ClassificationResult {
  x_id: string;
  category: string;
  confidence: number;
  summary: string;
  why_they_matter: string;
  why_reach_out: string;
  worth_researching: boolean;
  relevance_score: number;
  credibility_score: number;
  reachability_score: number;
}

function clamp(value: unknown, min: number, max: number): number {
  const n = typeof value === "number" && Number.isFinite(value) ? value : min;
  return Math.min(max, Math.max(min, n));
}

function parseLimitArg(args: string[]): number | undefined {
  const idx = args.indexOf("--limit");
  if (idx === -1) return undefined;
  const value = Number(args[idx + 1]);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : undefined;
}

async function getAnalyzedFollowerIds(
  db: ReturnType<typeof supabaseAdmin>
): Promise<Set<string>> {
  const ids = new Set<string>();
  let from = 0;
  for (;;) {
    const { data, error } = await db
      .from("follower_analysis")
      .select("follower_id")
      .range(from, from + PAGE_SIZE - 1);
    if (error) {
      throw new Error(`Failed to list existing follower_analysis rows: ${error.message}`);
    }
    const rows = data ?? [];
    for (const row of rows) ids.add((row as { follower_id: string }).follower_id);
    if (rows.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }
  return ids;
}

async function getFollowersToClassify(
  db: ReturnType<typeof supabaseAdmin>,
  alreadyAnalyzed: Set<string>,
  limit: number | undefined
): Promise<FollowerRow[]> {
  const results: FollowerRow[] = [];
  let from = 0;
  for (;;) {
    const { data, error } = await db
      .from("followers")
      .select(
        "x_id, username, name, bio, location, website, verified_type, followers_count, following_count, tweet_count"
      )
      .eq("filter_status", "passed")
      .range(from, from + PAGE_SIZE - 1);
    if (error) {
      throw new Error(`Failed to select passed followers: ${error.message}`);
    }
    const rows = (data ?? []) as FollowerRow[];
    for (const row of rows) {
      if (!alreadyAnalyzed.has(row.x_id)) {
        results.push(row);
        if (limit && results.length >= limit) return results;
      }
    }
    if (rows.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }
  return results;
}

function profileToText(f: FollowerRow, i: number): string {
  return `Profile ${i + 1}:
x_id: ${f.x_id}
username: @${f.username}
name: ${f.name ?? ""}
bio: ${f.bio ?? ""}
location: ${f.location ?? ""}
website: ${f.website ?? ""}
verified_type: ${f.verified_type ?? "none"}
followers: ${f.followers_count ?? 0}
following: ${f.following_count ?? 0}
tweets: ${f.tweet_count ?? 0}`;
}

async function classifyBatch(
  anthropic: Anthropic,
  batch: FollowerRow[]
): Promise<ClassificationResult[]> {
  const profilesText = batch.map(profileToText).join("\n\n");

  const response = await anthropic.messages.create({
    model: MODEL,
    max_tokens: 4096,
    system: SYSTEM_PROMPT,
    tools: [CLASSIFY_TOOL],
    tool_choice: { type: "tool", name: "classify_profiles" },
    messages: [
      {
        role: "user",
        content: `Classify these ${batch.length} X profiles:\n\n${profilesText}`,
      },
    ],
  });

  const toolUse = response.content.find(
    (b): b is Anthropic.ToolUseBlock => b.type === "tool_use"
  );
  if (!toolUse) {
    throw new Error("Model response contained no tool_use block");
  }
  const input = toolUse.input as { results?: unknown };
  if (!Array.isArray(input.results)) {
    throw new Error('Malformed tool response: "results" is not an array');
  }
  return input.results as ClassificationResult[];
}

async function upsertAnalysis(
  db: ReturnType<typeof supabaseAdmin>,
  batch: FollowerRow[],
  results: ClassificationResult[]
): Promise<void> {
  const byId = new Map<string, ClassificationResult>();
  results.forEach((r, i) => {
    const key = typeof r?.x_id === "string" && r.x_id ? r.x_id : batch[i]?.x_id;
    if (key) byId.set(key, r);
  });

  const rows: Record<string, unknown>[] = [];
  const missing: string[] = [];

  for (const follower of batch) {
    const r = byId.get(follower.x_id);
    if (!r || !CATEGORIES.includes(r.category as Category)) {
      missing.push(follower.x_id);
      continue;
    }

    const relevance = clamp(r.relevance_score, 0, 100);
    const credibility = clamp(r.credibility_score, 0, 100);
    const reachability = clamp(r.reachability_score, 0, 100);
    const signal =
      Math.round((0.4 * relevance + 0.35 * credibility + 0.25 * reachability) * 100) /
      100;

    rows.push({
      follower_id: follower.x_id,
      category: r.category,
      confidence: clamp(r.confidence, 0, 1),
      summary: r.summary ?? null,
      why_they_matter: r.why_they_matter ?? null,
      why_reach_out: r.why_reach_out ?? null,
      worth_researching: Boolean(r.worth_researching),
      relevance_score: relevance,
      credibility_score: credibility,
      reachability_score: reachability,
      signal_score: signal,
      model: MODEL,
      raw: r,
    });
  }

  if (missing.length > 0) {
    console.warn(
      `[classify] Missing/invalid classification result for x_ids: ${missing.join(", ")}`
    );
  }
  if (rows.length === 0) return;

  const { error } = await db
    .from("follower_analysis")
    .upsert(rows, { onConflict: "follower_id" });
  if (error) {
    throw new Error(`Failed to upsert follower_analysis: ${error.message}`);
  }
}

async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<void>
): Promise<void> {
  let next = 0;
  async function runner(): Promise<void> {
    while (next < items.length) {
      const idx = next++;
      await worker(items[idx], idx);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, () => runner())
  );
}

async function main(): Promise<void> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    console.error("ANTHROPIC_API_KEY is not set in the environment.");
    process.exit(1);
  }
  const anthropic = new Anthropic({ apiKey });
  const db = supabaseAdmin();

  const limit = parseLimitArg(process.argv.slice(2));

  console.log("[classify] Fetching already-classified follower ids...");
  const analyzed = await getAnalyzedFollowerIds(db);
  console.log(`[classify] ${analyzed.size} followers already classified.`);

  console.log("[classify] Fetching passed followers needing classification...");
  const toClassify = await getFollowersToClassify(db, analyzed, limit);
  console.log(
    `[classify] ${toClassify.length} followers to classify` +
      (limit ? ` (--limit ${limit})` : "") +
      "."
  );

  if (toClassify.length === 0) {
    console.log("[classify] Nothing to do. Exiting.");
    return;
  }

  const batches: FollowerRow[][] = [];
  for (let i = 0; i < toClassify.length; i += BATCH_SIZE) {
    batches.push(toClassify.slice(i, i + BATCH_SIZE));
  }

  let succeeded = 0;
  let failedBatches = 0;

  await runWithConcurrency(batches, MAX_CONCURRENCY, async (batch, batchIdx) => {
    try {
      const results = await withBackoff(() => classifyBatch(anthropic, batch), {
        retries: 1,
        label: `classify batch ${batchIdx + 1}`,
      });
      await upsertAnalysis(db, batch, results);
      succeeded += batch.length;
      console.log(
        `[classify] Batch ${batchIdx + 1}/${batches.length} classified ` +
          `(${succeeded} total so far).`
      );
    } catch (err) {
      failedBatches++;
      const message = err instanceof Error ? err.message : String(err);
      console.error(
        `[classify] Batch ${batchIdx + 1}/${batches.length} failed after retry — skipping. ` +
          `x_ids: ${batch.map((f) => f.x_id).join(", ")}. Error: ${message}`
      );
    }
  });

  console.log(
    `[classify] Complete. ${succeeded} followers classified, ${failedBatches} batch(es) failed.`
  );
}

if (isEntryPoint(import.meta.url)) {
  main().catch((err) => {
    console.error("[classify] Failed:", err);
    process.exit(1);
  });
}

export { main };
