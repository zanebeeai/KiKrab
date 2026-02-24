import { z } from "zod"

export const SetFootprintOp = z
  .object({
    type: z.literal("set_footprint"),
    ref: z.string().min(1),
    footprint: z.string().min(1),
    file: z.string().min(1).optional(),
  })
  .strict()

export const SetValueOp = z
  .object({
    type: z.literal("set_value"),
    ref: z.string().min(1),
    value: z.string().min(1),
    file: z.string().min(1).optional(),
  })
  .strict()

export const RenameNetOp = z
  .object({
    type: z.literal("rename_net"),
    from: z.string().min(1),
    to: z.string().min(1),
    file: z.string().min(1).optional(),
  })
  .strict()

export const AddPassiveOp = z
  .object({
    type: z.literal("add_passive"),
    kind: z.union([z.literal("R"), z.literal("C"), z.literal("L")]),
    ref: z.string().min(1),
    value: z.string().min(1),
    // Historical behavior: place near an existing reference.
    // New behavior: allow explicit placement via at, so the planner can place passives deterministically.
    nearRef: z.string().min(1).optional(),
    at: z
      .object({
        x: z.number(),
        y: z.number(),
        rot: z.number().optional(),
      })
      .strict()
      .optional(),
    footprint: z.string().min(1).optional(),
    netA: z.string().min(1).optional(),
    netB: z.string().min(1).optional(),
    file: z.string().min(1).optional(),
  })
  .strict()
  .refine((o) => Boolean(o.nearRef) || Boolean(o.at), {
    message: "add_passive requires either nearRef or at",
    path: ["nearRef"],
  })

export const AddSymbolOp = z
  .object({
    type: z.literal("add_symbol"),
    libId: z.string().min(1),
    ref: z.string().min(1),
    value: z.string().min(1),
    footprint: z.string().min(1).optional(),
    at: z
      .object({
        x: z.number(),
        y: z.number(),
        rot: z.number().optional(),
      })
      .strict()
      .optional(),
    unit: z.number().int().min(1).optional(),
    file: z.string().min(1).optional(),
  })
  .strict()

export const SetPropertyOp = z
  .object({
    type: z.literal("set_property"),
    ref: z.string().min(1),
    name: z.string().min(1),
    value: z.string(),
    file: z.string().min(1).optional(),
  })
  .strict()

export const ConnectPinNetOp = z
  .object({
    type: z.literal("connect_pin_net"),
    ref: z.string().min(1),
    pin: z.string().min(1),
    net: z.string().min(1),
    style: z.literal("label_stub").default("label_stub"),
    stubLen: z.number().optional(),
    file: z.string().min(1).optional(),
  })
  .strict()

export const ExportSummaryOp = z.object({ type: z.literal("export_summary") }).strict()

export const SwapSymbolOp = z
  .object({
    type: z.literal("swap_symbol"),
    ref: z.string().min(1),
    libId: z.string().min(1),
    unit: z.number().int().min(1).optional(),
    // Optional overrides; if omitted, keep existing value/footprint.
    value: z.string().min(1).optional(),
    footprint: z.string().min(1).optional(),
    file: z.string().min(1).optional(),
  })
  .strict()

export const OpSchema = z.union([
  SetFootprintOp,
  SetValueOp,
  RenameNetOp,
  AddPassiveOp,
  AddSymbolOp,
  SetPropertyOp,
  ConnectPinNetOp,
  SwapSymbolOp,
  ExportSummaryOp,
])

export type Op = z.infer<typeof OpSchema>

export const PlanSchema = z
  .object({
    mode: z.union([z.literal("plan"), z.literal("apply")]),
    summary: z.string(),
    assumptions: z.array(z.string()).default([]),
    risks: z.array(z.string()).default([]),
    targets: z
      .array(
        z
          .object({
            file: z.string().min(1),
            reason: z.string().min(1),
          })
          .strict(),
      )
      .default([]),
    ops: z.array(OpSchema).default([]),
  })
  .strict()

export type Plan = z.infer<typeof PlanSchema>

// Blueprint: intermediate, library-agnostic representation.
// Used internally to resolve concrete libIds from local KiCad libraries.
export const BlueprintPartSchema = z
  .object({
    role: z.string().min(1),
    ref: z.string().min(1),
    value: z.string().min(1),
    query: z.string().min(1),
    footprintHint: z.string().min(1).optional(),
    unit: z.number().int().min(1).optional(),
    nearRef: z.string().min(1).optional(),
  })
  .strict()

export const BlueprintSchema = z
  .object({
    summary: z.string(),
    assumptions: z.array(z.string()).default([]),
    risks: z.array(z.string()).default([]),
    parts: z.array(BlueprintPartSchema).default([]),
  })
  .strict()

export type Blueprint = z.infer<typeof BlueprintSchema>
