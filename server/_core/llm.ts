import Anthropic from "@anthropic-ai/sdk";
import { ENV } from "./env";

let client: Anthropic | null = null;

/** Shared Anthropic client. The SDK retries 429/5xx and timeouts twice by default. */
export function getAnthropic(): Anthropic {
  if (!ENV.anthropicApiKey) {
    throw new Error("ANTHROPIC_API_KEY is not configured");
  }
  client ??= new Anthropic({ apiKey: ENV.anthropicApiKey, timeout: 5 * 60 * 1000 });
  return client;
}

export function totalTokens(usage: Anthropic.Usage): number {
  return (
    usage.input_tokens +
    usage.output_tokens +
    (usage.cache_creation_input_tokens ?? 0) +
    (usage.cache_read_input_tokens ?? 0)
  );
}

/** Throws a readable error when the model stopped for a reason other than finishing. */
export function assertCompleted(message: Anthropic.Message, what: string) {
  if (message.stop_reason === "refusal") {
    throw new Error(`The model declined to ${what}`);
  }
  if (message.stop_reason === "max_tokens") {
    throw new Error(`The model ran out of output tokens while trying to ${what}`);
  }
}
