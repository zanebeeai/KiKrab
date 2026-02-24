import chalk from "chalk"
import type { Plan } from "../kicad/ops/schema.js"

export function formatPlan(plan: Plan) {
  const lines: string[] = []
  lines.push(chalk.bold(`Mode: ${plan.mode}`))
  lines.push(plan.summary)
  if (plan.targets.length) {
    lines.push("")
    lines.push(chalk.bold("Targets"))
    for (const t of plan.targets) lines.push(`- ${t.file}: ${t.reason}`)
  }
  if (plan.ops.length) {
    lines.push("")
    lines.push(chalk.bold("Operations"))
    for (const op of plan.ops) lines.push(`- ${op.type} ${JSON.stringify(op)}`)
  }
  if (plan.assumptions.length) {
    lines.push("")
    lines.push(chalk.bold("Assumptions"))
    for (const a of plan.assumptions) lines.push(`- ${a}`)
  }
  if (plan.risks.length) {
    lines.push("")
    lines.push(chalk.bold("Risks"))
    for (const r of plan.risks) lines.push(`- ${r}`)
  }
  return lines.join("\n")
}

export function formatStatus(status: Record<string, string | null | undefined>) {
  const lines: string[] = []
  for (const [k, v] of Object.entries(status)) {
    lines.push(`${chalk.bold(k)}: ${v ?? "-"}`)
  }
  return lines.join("\n")
}
