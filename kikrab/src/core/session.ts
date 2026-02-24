import path from "node:path"
import { discoverProject, type ProjectInfo } from "./discover.js"
import type { KiKrabConfig } from "../config/schema.js"
import type { Provider } from "../providers/types.js"
import { ensureDir, writeText, readText, pathExists } from "../utils/fs.js"

export type PlanRecord = {
  id: string
  createdAt: string
  json: unknown
}

export type ApplyRecord = {
  createdAt: string
  backups: Array<{ file: string; backupPath: string }>
  diffs: Array<{ file: string; diff: string }>
}

export type Session = {
  cwd: string
  project: ProjectInfo | null
  activeSchematic: string | null
  config: KiKrabConfig
  provider: Provider | null
  plan: PlanRecord | null
  lastApply: ApplyRecord | null
  designSpec: DesignSpec | null
  history: Array<{ role: "user" | "assistant"; content: string }>
}

export function createSession(opts: { cwd: string; config: KiKrabConfig; provider: Provider | null }): Session {
  return {
    cwd: opts.cwd,
    project: null,
    activeSchematic: null,
    config: opts.config,
    provider: opts.provider,
    plan: null,
    lastApply: null,
    designSpec: null,
    history: [],
  }
}

export type AssemblyPref = {
  passives: "THT" | "SMD"
  ics: "DIP" | "SOIC" | "Mixed"
  transistors: "TO-92" | "SOT-23" | "None"
}

export type PowerSpec = {
  vcc: 5 | 3.3
  usbC: {
    enabled: boolean
    powerOnly: boolean
    addCcPulldowns: boolean
  }
}

export type UiSpec = {
  useExistingDisplay: boolean
  multiplex: "Auto" | "Force" | "Off"
  useDecimalPoint: boolean
}

export type ButtonSpec = {
  wiring: "PullupToVcc_ButtonToGnd" | "PulldownToGnd_ButtonToVcc"
  debounce: "SchmittRc" | "None" | "Other"
}

export type BehaviorSpec = {
  reset: "None" | "ResetButton" | "PowerOnReset"
}

export type DesignSpec = {
  version: 1
  assembly: AssemblyPref
  power: PowerSpec
  ui: UiSpec
  buttons: ButtonSpec
  behavior: BehaviorSpec
  constraints: {
    noMcu: boolean
  }
}

export function defaultDesignSpec(): DesignSpec {
  return {
    version: 1,
    assembly: { passives: "THT", ics: "DIP", transistors: "TO-92" },
    power: { vcc: 5, usbC: { enabled: true, powerOnly: true, addCcPulldowns: true } },
    ui: { useExistingDisplay: true, multiplex: "Auto", useDecimalPoint: false },
    buttons: { wiring: "PullupToVcc_ButtonToGnd", debounce: "SchmittRc" },
    behavior: { reset: "None" },
    constraints: { noMcu: true },
  }
}

export function designSpecPath(projectRoot: string) {
  return path.join(kikrabDir(projectRoot), "design-spec.json")
}

export async function loadDesignSpec(projectRoot: string): Promise<DesignSpec | null> {
  const p = designSpecPath(projectRoot)
  if (!(await pathExists(p))) return null
  const txt = await readText(p)
  if (!txt.trim()) return null
  try {
    const parsed = JSON.parse(txt) as DesignSpec
    if (!parsed || typeof parsed !== "object") return null
    if ((parsed as any).version !== 1) return null
    return parsed
  } catch {
    return null
  }
}

export async function persistDesignSpec(projectRoot: string, spec: DesignSpec) {
  await ensureDir(kikrabDir(projectRoot))
  await writeText(designSpecPath(projectRoot), JSON.stringify(spec, null, 2))
}

export async function clearDesignSpec(projectRoot: string) {
  const p = designSpecPath(projectRoot)
  if (!(await pathExists(p))) return
  await writeText(p, "")
}

export async function openProject(s: Session, dir: string) {
  s.cwd = dir
  s.project = await discoverProject(dir)
  s.activeSchematic = s.project.primarySchematic
  return s.project
}

export function kikrabDir(projectRoot: string) {
  return path.join(projectRoot, ".kikrab")
}

export function backupsDir(projectRoot: string) {
  return path.join(kikrabDir(projectRoot), "backups")
}

export function lastApplyPath(projectRoot: string) {
  return path.join(kikrabDir(projectRoot), "last-apply.json")
}

export async function persistLastApply(projectRoot: string, rec: ApplyRecord) {
  await ensureDir(kikrabDir(projectRoot))
  await writeText(lastApplyPath(projectRoot), JSON.stringify(rec, null, 2))
}

export async function loadLastApply(projectRoot: string): Promise<ApplyRecord | null> {
  const p = lastApplyPath(projectRoot)
  if (!(await pathExists(p))) return null
  const txt = await readText(p)
  if (!txt.trim()) return null
  return JSON.parse(txt) as ApplyRecord
}
