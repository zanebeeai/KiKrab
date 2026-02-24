export type LogLevel = "silent" | "error" | "warn" | "info" | "debug"

export function createLogger(level: LogLevel) {
  const order: Record<Exclude<LogLevel, "silent">, number> = {
    error: 0,
    warn: 1,
    info: 2,
    debug: 3,
  }

  const enabled = (l: Exclude<LogLevel, "silent">) => {
    if (level === "silent") return false
    return order[l] <= order[level]
  }

  return {
    error: (...args: unknown[]) => {
      if (!enabled("error")) return
      console.error(...args)
    },
    warn: (...args: unknown[]) => {
      if (!enabled("warn")) return
      console.warn(...args)
    },
    info: (...args: unknown[]) => {
      if (!enabled("info")) return
      console.log(...args)
    },
    debug: (...args: unknown[]) => {
      if (!enabled("debug")) return
      console.log(...args)
    },
  }
}
