// The only file that talks to the Claude API. Never logs, and reports failures as
// short codes: an SDK error message can contain the user's text.

import Anthropic from "npm:@anthropic-ai/sdk@^0.120.0";
import { REPLY_SCHEMA } from "./contract.ts";

export interface ProviderResult {
  ok: boolean;
  raw: string;
  error?: "timeout" | "rate_limited" | "refused" | "truncated" | "http" | "network" | "empty";
  usage: { input: number; output: number };
}

const MAX_TOKENS = 4000; // includes the model's thinking, which Opus 5.5 cannot turn off

/**
 * One model call. Never throws. `signal` is the caller's time budget.
 *
 * Do not add `thinking`, `temperature` or `tool_choice`: Opus 5.5 rejects disabled
 * thinking, sampling settings and forced tools.
 */
export async function askModel(
  system: string,
  messages: Anthropic.Beta.BetaMessageParam[],
  opts: { model: string; signal: AbortSignal; client: Pick<Anthropic, "beta"> },
): Promise<ProviderResult> {
  const { model, signal, client } = opts;
  let usage = { input: 0, output: 0 };
  const failed = (error: ProviderResult["error"]): ProviderResult => ({ ok: false, raw: "", error, usage });

  try {
    const res = await client.beta.messages.create({
      model,
      max_tokens: MAX_TOKENS,
      system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
      messages,
      output_config: { effort: "low", format: { type: "json_schema", schema: REPLY_SCHEMA } },
      // If Opus declines, the API retries on another model in the same call. Haiku has no such fallback.
      ...(model.startsWith("claude-opus-")
        ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }
        : {}),
    }, { signal, maxRetries: 0 }); // a retry could exceed the time budget

    // input_tokens leaves out cached tokens, so tokens written to and read from the
    // cache are added: `input` is the whole prompt, not what it cost.
    const u = res.usage;
    usage = {
      input: u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
      output: u.output_tokens,
    };

    if (res.stop_reason === "refusal") return failed("refused");
    if (res.stop_reason === "max_tokens") return failed("truncated");

    // Thinking and fallback blocks can appear beside the text.
    let raw = "";
    for (const block of res.content) if (block.type === "text") raw += block.text;
    return raw.trim() === "" ? failed("empty") : { ok: true, raw, usage };
  } catch (err) {
    return failed(errorCode(err, signal));
  }
}

function errorCode(err: unknown, signal: AbortSignal): ProviderResult["error"] {
  if (
    signal.aborted || err instanceof Anthropic.APIUserAbortError ||
    err instanceof Anthropic.APIConnectionTimeoutError
  ) return "timeout";
  if (err instanceof Anthropic.RateLimitError) return "rate_limited";
  if (err instanceof Anthropic.APIConnectionError) return "network";
  return err instanceof Anthropic.APIError ? "http" : "network";
}
