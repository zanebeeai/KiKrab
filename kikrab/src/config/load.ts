import os from "node:os"
import path from "node:path"
import { KiKrabConfigSchema, type KiKrabConfig } from "./schema.js"
import { pathExists, readText } from "../utils/fs.js"

function merge(a: unknown, b: unknown): unknown {
  if (!a) return b
  if (!b) return a
  if (Array.isArray(a) || Array.isArray(b)) return b
  if (typeof a !== "object" || typeof b !== "object") return b
  const aa = a as Record<string, unknown>
  const bb = b as Record<string, unknown>
  const keys = Array.from(new Set([...Object.keys(aa), ...Object.keys(bb)]))
  return Object.fromEntries(keys.map((k) => [k, merge(aa[k], bb[k])]))
}

export function globalConfigPath() {
  return path.join(os.homedir(), ".config", "kikrab", "config.json")
}

export function localConfigPath(projectDir: string) {
  return path.join(projectDir, ".kikrabrc")
}

async function readJsonIfExists(p: string) {
  if (!(await pathExists(p))) return null
  const text = await readText(p)
  if (!text.trim()) return null
  return JSON.parse(text)
}

export async function loadConfig(opts?: { projectDir?: string }): Promise<{ config: KiKrabConfig; sources: string[] }> {
  const sources: string[] = []
  const globalPath = globalConfigPath()
  const global = await readJsonIfExists(globalPath)
  if (global) sources.push(globalPath)

  const localPath = opts?.projectDir ? localConfigPath(opts.projectDir) : null
  const local = localPath ? await readJsonIfExists(localPath) : null
  if (local && localPath) sources.push(localPath)

  const merged = merge(KiKrabConfigSchema.parse({}), merge(global ?? undefined, local ?? undefined))
  return { config: KiKrabConfigSchema.parse(merged), sources }
}

export function redactConfig(cfg: KiKrabConfig) {
  const c = structuredClone(cfg) as KiKrabConfig
  if (c.provider && "apiKey" in c.provider) {
    c.provider.apiKey = c.provider.apiKey ? "***" : c.provider.apiKey
  }
  return c
}
