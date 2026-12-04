// Phase 0: fetch ALL followers of X_USERNAME via the X API v2 and upsert them
// into `followers`. X API credits are scarce, so this is written to never
// re-fetch a page that has already been persisted:
//
//   - Progress (resolved user id + pagination cursor) is written to
//     scripts/.ingest-state.json after EVERY page.
//   - Each page's rows are upserted to Supabase BEFORE the cursor advances.
//   - On restart, we resume from the saved cursor.
//
// Run with: pnpm ingest

import fs from "node:fs";
import path from "node:path";
import { loadEnv, supabaseAdmin, sleep, isEntryPoint } from "./lib";

loadEnv();

const STATE_PATH = path.resolve(process.cwd(), "scripts/.ingest-state.json");
const X_API_BASE = "https://api.x.com/2";
const PAGE_SIZE = 1000;
const UPSERT_CHUNK_SIZE = 500;
const USER_FIELDS =
  "created_at,description,entities,location,name,profile_image_url,protected,public_metrics,url,username,verified,verified_type";

interface IngestState {
  userId: string | null;
  nextToken: string | null;
  done: boolean;
}

interface XUser {
  id: string;
  username: string;
  name?: string;
  description?: string;
  profile_image_url?: string;
  verified?: boolean;
  verified_type?: string;
  created_at?: string;
  location?: string;
  url?: string;
  protected?: boolean;
  entities?: {
    url?: { urls?: Array<{ url: string; expanded_url?: string }> };
  };
  public_metrics?: {
    followers_count?: number;
    following_count?: number;
    tweet_count?: number;
    listed_count?: number;
  };
}

/** Thrown on 401/403 — caller exits non-zero without touching state. */
class AuthError extends Error {}

function readState(): IngestState {
  if (fs.existsSync(STATE_PATH)) {
    const raw = fs.readFileSync(STATE_PATH, "utf8");
    const parsed = JSON.parse(raw) as Partial<IngestState>;
    return {
      userId: parsed.userId ?? null,
      nextToken: parsed.nextToken ?? null,
      done: parsed.done ?? false,
    };
  }
  return { userId: null, nextToken: null, done: false };
}

function writeState(state: IngestState): void {
  fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2));
}

function authHeaders(): Record<string, string> {
  const token = process.env.X_BEARER_TOKEN;
  if (!token) {
    throw new Error("X_BEARER_TOKEN is not set in the environment.");
  }
  return { Authorization: `Bearer ${token}` };
}

/**
 * Fetches `url`, transparently waiting out 429s and retrying the SAME
 * request (never advances any pagination state). Throws AuthError on
 * 401/403 so the caller can exit without corrupting scripts/.ingest-state.json.
 */
async function xFetch(url: string): Promise<Response> {
  for (;;) {
    const res = await fetch(url, { headers: authHeaders() });

    if (res.status === 429) {
      const resetHeader = res.headers.get("x-rate-limit-reset");
      const resetEpochSec = resetHeader ? Number(resetHeader) : NaN;
      const waitMs = Number.isFinite(resetEpochSec)
        ? Math.max(resetEpochSec * 1000 - Date.now(), 1000) + 1000 // +1s buffer
        : 60_000;
      const resetIso = Number.isFinite(resetEpochSec)
        ? new Date(resetEpochSec * 1000).toISOString()
        : "unknown";
      console.warn(
        `[ingest] Rate limited by X API (429). Waiting ${Math.ceil(
          waitMs / 1000
        )}s until reset (${resetIso}), then retrying the same request...`
      );
      await sleep(waitMs);
      continue;
    }

    if (res.status === 401 || res.status === 403) {
      const body = await res.text().catch(() => "");
      throw new AuthError(
        `X API returned ${res.status}. This usually means X_BEARER_TOKEN is invalid/expired, ` +
          `or your API access tier doesn't include the followers lookup endpoint ` +
          `(GET /2/users/:id/followers requires a paid tier — the Free tier does not include it). ` +
          `Response body: ${body}`
      );
    }

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(
        `X API request failed: ${res.status} ${res.statusText} — ${body}`
      );
    }

    return res;
  }
}

async function resolveUserId(username: string): Promise<string> {
  const url = `${X_API_BASE}/users/by/username/${encodeURIComponent(
    username
  )}`;
  const res = await xFetch(url);
  const json = (await res.json()) as { data?: { id: string } };
  if (!json.data?.id) {
    throw new Error(
      `Could not resolve X user id for username "${username}": ${JSON.stringify(
        json
      )}`
    );
  }
  return json.data.id;
}

function extractWebsite(user: XUser): string | null {
  const urls = user.entities?.url?.urls;
  if (urls && urls.length > 0) {
    return urls[0].expanded_url ?? urls[0].url ?? null;
  }
  return user.url ?? null;
}

function mapUserToRow(user: XUser) {
  const now = new Date().toISOString();
  return {
    x_id: user.id,
    username: user.username,
    name: user.name ?? null,
    bio: user.description ?? null,
    profile_image_url: user.profile_image_url ?? null,
    verified: user.verified ?? false,
    verified_type: user.verified_type ?? null,
    followers_count: user.public_metrics?.followers_count ?? null,
    following_count: user.public_metrics?.following_count ?? null,
    tweet_count: user.public_metrics?.tweet_count ?? null,
    listed_count: user.public_metrics?.listed_count ?? null,
    account_created_at: user.created_at ?? null,
    website: extractWebsite(user),
    location: user.location ?? null,
    raw: user,
    fetched_at: now,
    updated_at: now,
    // filter_status / filter_reason deliberately omitted so upsert never
    // resets a row that's already been through filter.ts / classify.ts.
  };
}

async function upsertFollowers(users: XUser[]): Promise<void> {
  if (users.length === 0) return;
  const rows = users.map(mapUserToRow);
  const db = supabaseAdmin();
  for (let i = 0; i < rows.length; i += UPSERT_CHUNK_SIZE) {
    const chunk = rows.slice(i, i + UPSERT_CHUNK_SIZE);
    const { error } = await db
      .from("followers")
      .upsert(chunk, { onConflict: "x_id" });
    if (error) {
      throw new Error(`Supabase upsert failed for followers chunk: ${error.message}`);
    }
  }
}

async function main(): Promise<void> {
  const username = process.env.X_USERNAME;
  if (!username) {
    console.error("X_USERNAME is not set in the environment.");
    process.exit(1);
  }

  const state = readState();

  if (state.done) {
    console.log(
      "Ingest already marked done in scripts/.ingest-state.json. " +
        "Delete that file to re-ingest from scratch."
    );
    return;
  }

  try {
    if (!state.userId) {
      console.log(`[ingest] Resolving X user id for @${username}...`);
      state.userId = await resolveUserId(username);
      writeState(state);
      console.log(`[ingest] Resolved user id: ${state.userId}`);
    }

    let totalFetchedThisRun = 0;

    for (;;) {
      const params = new URLSearchParams({
        max_results: String(PAGE_SIZE),
        "user.fields": USER_FIELDS,
      });
      if (state.nextToken) {
        params.set("pagination_token", state.nextToken);
      }
      const url = `${X_API_BASE}/users/${state.userId}/followers?${params.toString()}`;

      const res = await xFetch(url);
      const json = (await res.json()) as {
        data?: XUser[];
        meta?: { next_token?: string; result_count?: number };
      };

      const users = json.data ?? [];

      // Upsert BEFORE advancing the cursor — this is what makes resume safe.
      await upsertFollowers(users);
      totalFetchedThisRun += users.length;

      const nextToken = json.meta?.next_token ?? null;
      state.nextToken = nextToken;
      state.done = !nextToken;
      writeState(state);

      console.log(
        `[ingest] Fetched page of ${users.length} followers ` +
          `(total fetched this run: ${totalFetchedThisRun}).` +
          (state.done ? " No more pages — done." : "")
      );

      if (state.done) break;
    }

    console.log(
      `[ingest] Complete. Total followers fetched this run: ${totalFetchedThisRun}.`
    );
  } catch (err) {
    if (err instanceof AuthError) {
      console.error(`[ingest] ${err.message}`);
      process.exit(1);
    }
    throw err;
  }
}

if (isEntryPoint(import.meta.url)) {
  main().catch((err) => {
    console.error("[ingest] Failed:", err);
    process.exit(1);
  });
}

export { main };
