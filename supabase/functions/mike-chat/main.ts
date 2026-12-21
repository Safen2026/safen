// Entrypoint, kept apart from index.ts so tests can import the handler without binding a port.
import { handleRequest } from "./index.ts";
import { requestDeps } from "./db.ts";

const deps = requestDeps({
  url: Deno.env.get("SUPABASE_URL")!,
  anonKey: Deno.env.get("SUPABASE_ANON_KEY")!,
  serviceKey: Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  anthropicKey: Deno.env.get("ANTHROPIC_API_KEY") ?? null,
});
Deno.serve((req) => handleRequest(req, deps));
