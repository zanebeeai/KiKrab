import type { SexpNode, SexpList, SexpAtom } from "./sexp/types.js"
import { head, isList } from "./sexp/types.js"

export type SymbolInfo = {
  ref: string
  value: string | null
  footprint: string | null
  libId: string | null
  unit: number | null
  at: { x: number; y: number; rot: number } | null
  node: SexpList
}

function walk(root: SexpNode, f: (n: SexpNode) => void) {
  f(root)
  if (!isList(root)) return
  for (const c of root.children) walk(c, f)
}

function findFirstStringAfterHead(n: SexpList) {
  const rest = n.children.slice(1)
  return rest.find((c) => c.kind === "string") as SexpAtom | undefined
}

function listChildrenLists(n: SexpList, h: string) {
  return n.children.filter((c): c is SexpList => c.kind === "list" && head(c) === h)
}

function getProperty(n: SexpList, name: string) {
  const props = listChildrenLists(n, "property")
  for (const p of props) {
    const nameNode = p.children[1]
    const valueNode = p.children[2]
    if (nameNode?.kind === "string" && nameNode.value === name && valueNode?.kind === "string") {
      return { prop: p, nameNode, valueNode }
    }
  }
  return null
}

function getLibId(n: SexpList) {
  const lib = listChildrenLists(n, "lib_id")[0]
  const s = lib?.children[1]
  if (s?.kind === "string") return s.value
  return null
}

function getUnit(n: SexpList) {
  const u = listChildrenLists(n, "unit")[0]
  const a = u?.children[1]
  if (a?.kind === "atom") {
    const v = Number(a.value)
    return Number.isFinite(v) ? v : null
  }
  return null
}

function getAt(n: SexpList) {
  const at = listChildrenLists(n, "at")[0]
  if (!at) return null
  const x = at.children[1]
  const y = at.children[2]
  const r = at.children[3]
  const nx = x?.kind === "atom" ? Number(x.value) : NaN
  const ny = y?.kind === "atom" ? Number(y.value) : NaN
  const nr = r?.kind === "atom" ? Number(r.value) : 0
  if (!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nr)) return null
  return { x: nx, y: ny, rot: nr }
}

export function symbols(root: SexpNode): SymbolInfo[] {
  const out: SymbolInfo[] = []
  walk(root, (n) => {
    if (!isList(n) || head(n) !== "symbol") return

    // IMPORTANT: In KiCad schematics, there are two distinct "symbol" shapes:
    // - Symbol instances on the sheet: (symbol (lib_id "Lib:Name") ... (property "Reference" "U1") ...)
    // - Cached library symbol definitions under (lib_symbols ...): (symbol "Lib:Name" ... (property "Reference" "U") ...)
    // We only want *instances* here.
    const libId = getLibId(n)
    if (!libId) return

    const refProp = getProperty(n, "Reference")
    const ref = refProp?.valueNode.value
    if (!ref) return
    const value = getProperty(n, "Value")?.valueNode.value ?? null
    const footprint = getProperty(n, "Footprint")?.valueNode.value ?? null
    out.push({ ref, value, footprint, libId, unit: getUnit(n), at: getAt(n), node: n })
  })
  return out
}

export function findSymbolByRef(root: SexpNode, ref: string) {
  return symbols(root).find((s) => s.ref.toUpperCase() === ref.toUpperCase()) ?? null
}

export function existingRefs(root: SexpNode) {
  return new Set(symbols(root).map((s) => s.ref.toUpperCase()))
}

export function findPropertyValueNode(sym: SexpList, name: string) {
  return getProperty(sym, name)
}

export type NetLabelNode = {
  type: "label" | "global_label" | "hierarchical_label"
  nameNode: SexpAtom
  node: SexpList
}

export function netLabels(root: SexpNode): NetLabelNode[] {
  const out: NetLabelNode[] = []
  const types = new Set(["label", "global_label", "hierarchical_label"])
  walk(root, (n) => {
    if (!isList(n)) return
    const h = head(n)
    if (!h || !types.has(h)) return
    const nameNode = findFirstStringAfterHead(n)
    if (!nameNode) return
    out.push({ type: h as NetLabelNode["type"], nameNode, node: n })
  })
  return out
}
