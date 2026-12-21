// Entrypoint, kept apart from index.ts so tests can import the handler without binding a port.
import { handleRequest } from "./index.ts";
import { requestDeps } from "./db.ts";

const deps = requestDeps();
Deno.serve((req) => handleRequest(req, deps));
