import { z } from "zod"

export const ProviderConfigSchema = z.union([
  z.object({
    type: z.literal("openai_compatible"),
    baseUrl: z.string().url().default("https://api.openai.com/v1"),
    apiKey: z.string().min(1),
    model: z.string().min(1),
    headers: z.record(z.string()).optional(),
  }),
  z.object({
    type: z.literal("anthropic_compatible"),
    baseUrl: z.string().url().default("https://api.anthropic.com"),
    apiKey: z.string().min(1),
    model: z.string().min(1),
    headers: z.record(z.string()).optional(),
  }),
])

export const KiKrabConfigSchema = z.object({
  provider: ProviderConfigSchema.optional(),
  logLevel: z.enum(["silent", "error", "warn", "info", "debug"]).default("info"),
  maxContextSymbols: z.number().int().min(1).max(5000).default(200),
})

export type KiKrabConfig = z.infer<typeof KiKrabConfigSchema>
export type ProviderConfig = z.infer<typeof ProviderConfigSchema>
