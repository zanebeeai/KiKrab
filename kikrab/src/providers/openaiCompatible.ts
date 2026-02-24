import { z } from "zod"
import type { Provider, ChatMessage, ChatResult } from "./types.js"

const OpenAIResponseSchema = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({
          content: z.string().nullable().optional(),
        }),
      }),
    )
    .min(1),
})

export function openaiCompatibleProvider(cfg: {
  baseUrl: string
  apiKey: string
  model: string
  headers?: Record<string, string>
}): Provider {
  const base = cfg.baseUrl.replace(/\/$/, "")
  return {
    type: "openai_compatible",
    async chat(messages: ChatMessage[], opts?: { signal?: AbortSignal }): Promise<ChatResult> {
      const res = await fetch(`${base}/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${cfg.apiKey}`,
          ...(cfg.headers ?? {}),
        },
        body: JSON.stringify({
          model: cfg.model,
          messages,
          temperature: 0,
        }),
        signal: opts?.signal,
      })

      if (!res.ok) {
        const text = await res.text().catch(() => "")
        throw new Error(`provider error (${res.status}): ${text || res.statusText}`)
      }

      const json = await res.json()
      const parsed = OpenAIResponseSchema.safeParse(json)
      if (!parsed.success) {
        throw new Error("provider returned unexpected response shape")
      }
      const content = parsed.data.choices[0]?.message.content ?? ""
      return { content, raw: json }
    },
  }
}
