import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// Server-side client with the service role key. Never import from a client component.
// Created lazily on first call: `next build` loads route modules to collect page data,
// and createClient throws if the env vars are absent at that point.
let client: SupabaseClient | null = null;

export function supabaseServer(): SupabaseClient {
  if (!client) {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) {
      throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
    }
    client = createClient(url, key, { auth: { persistSession: false } });
  }
  return client;
}
