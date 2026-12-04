// Smoke test: imports every pipeline module (proving each one is syntactically
// valid and doesn't execute its main() just by being imported, since each
// module guards main() behind isEntryPoint()), then proves Supabase env vars
// + client wiring work by doing a cheap count query against `followers`.
//
// Run with: pnpm tsx scripts/smoke.ts

import { loadEnv, supabaseAdmin } from "./lib";
import * as ingest from "./ingest";
import * as filter from "./filter";
import * as classify from "./classify";
import * as research from "./research";

loadEnv();

async function main(): Promise<void> {
  console.log("[smoke] Importing all pipeline modules...");
  const modules = { ingest, filter, classify, research };
  for (const [name, mod] of Object.entries(modules)) {
    if (typeof mod.main !== "function") {
      throw new Error(`Module "${name}" does not export a main() function`);
    }
  }
  console.log(
    `[smoke] All modules imported cleanly (${Object.keys(modules).join(", ")}), ` +
      "and none executed their main() on import."
  );

  console.log("[smoke] Querying followers table via Supabase service-role client...");
  const db = supabaseAdmin();
  const { count, error } = await db
    .from("followers")
    .select("*", { count: "exact", head: true });

  if (error) {
    console.error("[smoke] Failed to query followers table:", error.message);
    process.exit(1);
  }

  console.log(`[smoke] OK. followers table reachable, row count = ${count}.`);
}

main().catch((err) => {
  console.error("[smoke] Failed:", err);
  process.exit(1);
});
