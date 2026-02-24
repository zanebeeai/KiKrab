import type { ProviderConfig } from "../config/schema.js"
import { openaiCompatibleProvider } from "./openaiCompatible.js"
import { anthropicCompatibleProvider } from "./anthropicCompatible.js"
import type { Provider } from "./types.js"

export function createProvider(cfg: ProviderConfig | undefined): Provider {
  if (!cfg) throw new Error("No provider configured. Create ~/.config/kikrab/config.json")
  if (cfg.type === "openai_compatible") {
    return openaiCompatibleProvider(cfg)
  }
  if (cfg.type === "anthropic_compatible") {
    return anthropicCompatibleProvider(cfg)
  }
  throw new Error(`Unsupported provider type: ${(cfg as { type?: string }).type}`)
}
