import { BlueprintSchema, PlanSchema, type Blueprint, type Plan } from "./schema.js"

export function parsePlanJson(text: string): Plan {
  const trimmed = text.trim()
  const obj = JSON.parse(trimmed)
  return PlanSchema.parse(obj)
}

export function parseBlueprintJson(text: string): Blueprint {
  const trimmed = text.trim()
  const obj = JSON.parse(trimmed)
  return BlueprintSchema.parse(obj)
}
