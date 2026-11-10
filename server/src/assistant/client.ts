import Anthropic from "@anthropic-ai/sdk";
import { MessagesClient } from "./agent";

let client: MessagesClient | null = null;
let override: MessagesClient | null = null;

export function isAssistantConfigured() {
  return Boolean(override || process.env.ANTHROPIC_API_KEY);
}

export function getAssistantClient(): MessagesClient {
  if (override) return override;
  client ??= new Anthropic({ timeout: 60_000, maxRetries: 2 });
  return client;
}

// Tests swap in a fake model client.
export function setAssistantClientForTests(fake: MessagesClient | null) {
  override = fake;
}
