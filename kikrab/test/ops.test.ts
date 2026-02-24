import { describe, it, expect } from "vitest"
import os from "node:os"
import path from "node:path"
import fs from "node:fs/promises"
import { applyOps } from "../src/kicad/ops/execute.js"
import { parseSexp } from "../src/kicad/sexp/parse.js"
import { findSymbolByRef, netLabels } from "../src/kicad/schematic.js"

async function mkTempProject() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "kikrab-"))
  const src = path.join(process.cwd(), "kikrab", "examples", "tiny.kicad_sch")
  const dstRel = "proj.kicad_sch"
  const dst = path.join(dir, dstRel)
  await fs.copyFile(src, dst)
  return { dir, sch: dstRel, abs: dst }
}

describe("ops", () => {
  it("set_value updates Value property", async () => {
    const p = await mkTempProject()
    await applyOps({
      projectRoot: p.dir,
      activeSchematic: p.sch,
      ops: [{ type: "set_value", ref: "R12", value: "10k" }],
    })
    const txt = await fs.readFile(p.abs, "utf8")
    const root = parseSexp(txt).root
    const sym = findSymbolByRef(root, "R12")
    expect(sym?.value).toBe("10k")
  })

  it("set_footprint updates Footprint property", async () => {
    const p = await mkTempProject()
    await applyOps({
      projectRoot: p.dir,
      activeSchematic: p.sch,
      ops: [{ type: "set_footprint", ref: "U3", footprint: "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm" }],
    })
    const txt = await fs.readFile(p.abs, "utf8")
    const root = parseSexp(txt).root
    const sym = findSymbolByRef(root, "U3")
    expect(sym?.footprint).toBe("Package_SO:SOIC-8_3.9x4.9mm_P1.27mm")
  })

  it("rename_net renames label nodes", async () => {
    const p = await mkTempProject()
    await applyOps({
      projectRoot: p.dir,
      activeSchematic: p.sch,
      ops: [{ type: "rename_net", from: "+3V3", to: "3V3" }],
    })
    const txt = await fs.readFile(p.abs, "utf8")
    const root = parseSexp(txt).root
    const names = netLabels(root).map((n) => n.nameNode.value)
    expect(names).toContain("3V3")
    expect(names).not.toContain("+3V3")
  })

  it(
    "add_symbol + connect_pin_net creates a label stub",
    async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "kikrab-"))
    const schRel = "proj.kicad_sch"
    const schAbs = path.join(dir, schRel)

    const symLibRel = "TestLib.kicad_sym"
    const symLibAbs = path.join(dir, symLibRel)
    const symTableAbs = path.join(dir, "sym-lib-table")

    await fs.writeFile(
      symTableAbs,
      [
        '(sym_lib_table',
        '  (lib (name "TestLib") (type "KiCad") (uri "${KIPRJMOD}/TestLib.kicad_sym") (options "") (descr ""))',
        ')',
        '',
      ].join("\n"),
      "utf8",
    )

    await fs.writeFile(
      symLibAbs,
      [
        '(kicad_symbol_lib (version 20241209) (generator "kikrab")',
        '  (symbol "MyIC"',
        '    (property "Reference" "U" (at 0 0 0) (effects (font (size 1 1))))',
        '    (property "Value" "MyIC" (at 0 0 0) (effects (font (size 1 1))))',
        '    (symbol "MyIC_1_0"',
        '      (pin input line (at -2.54 0 0) (length 2.54)',
        '        (name "IN" (effects (font (size 1 1))))',
        '        (number "1" (effects (font (size 1 1))))',
        '      )',
        '    )',
        '  )',
        ')',
        '',
      ].join("\n"),
      "utf8",
    )

    await fs.writeFile(
      schAbs,
      [
        '(kicad_sch (version 20230121) (generator "kikrab")',
        '  (paper "A4")',
        '  (sheet_instances (path "/" (page "1")))',
        ')',
        '',
      ].join("\n"),
      "utf8",
    )

    await applyOps({
      projectRoot: dir,
      activeSchematic: schRel,
      ops: [
        { type: "add_symbol", libId: "TestLib:MyIC", ref: "U1", value: "MyIC", at: { x: 10, y: 10, rot: 0 } },
        { type: "connect_pin_net", ref: "U1", pin: "1", net: "NET1", style: "label_stub", stubLen: 2.54 },
      ],
    })

    const txt = await fs.readFile(schAbs, "utf8")
    expect(txt).toContain('(label "NET1"')
    expect(txt).toContain('(wire')
    // Pin at -2.54,0 relative -> abs 7.46,10.00. Stub outward -> 4.92,10.00.
    expect(txt).toContain('(xy 7.46 10)')
    expect(txt).toContain('(xy 4.92 10)')
    },
    15_000,
  )

  it("set_property inserts missing property", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "kikrab-"))
    const schRel = "proj.kicad_sch"
    const schAbs = path.join(dir, schRel)

    await fs.writeFile(
      schAbs,
      [
        '(kicad_sch (version 20230121) (generator "kikrab")',
        '  (paper "A4")',
        '  (symbol (lib_id "Device:R") (at 10 10 0) (unit 1) (in_bom yes) (on_board yes)',
        '    (uuid "11111111-1111-1111-1111-111111111111")',
        '    (property "Reference" "R1" (at 10 8 0) (effects (font (size 1.27 1.27))))',
        '    (property "Value" "1k" (at 10 12 0) (effects (font (size 1.27 1.27))))',
        '    (property "Footprint" "Resistor_SMD:R_0603_1608Metric" (at 10 14 0) (effects (font (size 1.27 1.27))))',
        '  )',
        '  (sheet_instances (path "/" (page "1")))',
        ')',
        '',
      ].join("\n"),
      "utf8",
    )

    await applyOps({
      projectRoot: dir,
      activeSchematic: schRel,
      ops: [{ type: "set_property", ref: "R1", name: "Datasheet", value: "http://example" }],
    })

    const txt = await fs.readFile(schAbs, "utf8")
    expect(txt).toContain('(property "Datasheet" "http://example"')
  })
})
