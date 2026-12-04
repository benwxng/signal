// Shared helpers for the data-pipeline scripts (ingest / filter / classify / research).
//
// Kept deliberately tiny — no framework, just what each script needs.

import fs from "node:fs";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Loads variables from ./.env into process.env, without ever overwriting a
 * variable that's already set (real env vars always win).
 *
 * Tries Node's built-in loader first (stable on Node 20.12+), and falls back
 * to a tiny manual parser if that's unavailable or the file can't be read.
 */
export function loadEnv(): void {
  const envPath = path.resolve(process.cwd(), ".env");

  const loadEnvFile = (
    process as unknown as { loadEnvFile?: (path?: string) => void }
  ).loadEnvFile;
  if (typeof loadEnvFile === "function") {
    try {
      loadEnvFile(envPath);
      return;
    } catch {
      // Fall through to the manual parser below (e.g. file missing).
    }
  }

  try {
    const content = fs.readFileSync(envPath, "utf8");
    for (const rawLine of content.split("\n")) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const eqIdx = line.indexOf("=");
      if (eqIdx === -1) continue;
      const key = line.slice(0, eqIdx).trim();
      let value = line.slice(eqIdx + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (process.env[key] === undefined) {
        process.env[key] = value;
      }
    }
  } catch {
    // No .env file present — rely on real environment variables.
  }
}

let cachedClient: SupabaseClient | null = null;

/** Service-role Supabase client — server-side only, bypasses RLS. */
export function supabaseAdmin(): SupabaseClient {
  if (cachedClient) return cachedClient;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error(
      "Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in the environment."
    );
  }

  cachedClient = createClient(url, key, {
    auth: { persistSession: false },
    // These scripts never use Realtime (no .channel()/.subscribe() calls),
    // but @supabase/supabase-js eagerly constructs a RealtimeClient and
    // crashes on Node < 22 (no native WebSocket global) unless a transport
    // is supplied. This dummy transport is never instantiated in practice.
    realtime: {
      transport: class DisabledRealtimeTransport {
        constructor() {
          throw new Error(
            "Realtime is intentionally unused/disabled in these pipeline scripts."
          );
        }
      } as unknown as typeof WebSocket,
    },
  });
  return cachedClient;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Runs `fn`, retrying on failure with exponential backoff + jitter.
 * `retries` is the number of *extra* attempts after the first one.
 */
export async function withBackoff<T>(
  fn: () => Promise<T>,
  opts: { retries?: number; baseMs?: number; label?: string } = {}
): Promise<T> {
  const retries = opts.retries ?? 2;
  const baseMs = opts.baseMs ?? 1000;
  let lastErr: unknown;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt === retries) break;
      const delay = baseMs * 2 ** attempt + Math.random() * 250;
      const message = err instanceof Error ? err.message : String(err);
      console.warn(
        `${opts.label ?? "operation"} failed (attempt ${attempt + 1}/${
          retries + 1
        }), retrying in ${Math.round(delay)}ms: ${message}`
      );
      await sleep(delay);
    }
  }

  throw lastErr;
}

/** True when this module is the process's entry point (not just imported). */
export function isEntryPoint(moduleUrl: string): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return moduleUrl === `file://${path.resolve(entry)}`;
}
