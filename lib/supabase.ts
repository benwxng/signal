import { createClient } from "@supabase/supabase-js";

// Server-side Supabase client. Uses the anon key — RLS allows anon SELECT
// on all tables, which is all the dashboard needs (read-only).
// Never import this into a Client Component; it's for Server Components /
// Route Handlers only.
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error(
    "Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_ANON_KEY env vars"
  );
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: { persistSession: false },
});
