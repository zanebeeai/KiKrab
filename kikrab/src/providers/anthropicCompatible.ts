import type { Provider, ChatMessage, ChatResult } from "./types.js"

// MVP-lite: stub provider. The config schema accepts it, but KiKrab will fail fast
// with a helpful message until implemented.
export function anthropicCompatibleProvider(_cfg: {
  baseUrl: string
  apiKey: string
  model: string
  headers?: Record<string, string>
}): Provider {
  return {
    type: "anthropic_compatible",
    async chat(_messages: ChatMessage[], _opts?: { signal?: AbortSignal }): Promise<ChatResult> {
      throw new Error("anthropic_compatible provider not implemented in this MVP; use openai_compatible")
    },
  }
}
