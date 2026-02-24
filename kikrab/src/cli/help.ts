export const HELP = `Commands:
  /help                         Show this help
  /exit                         Quit
  /open <path>                  Open a KiCad project folder
  /status                       Show loaded project/schematics
  /files                        List discovered .kicad_sch files
  /plan <request>               Generate a plan only (no writes)
  /plan save [name.json]         Save last plan JSON to kikrab-context/
  /plan load [path.json]         Load a saved plan JSON into memory
  /apply [planId]               Apply last plan (or a specific plan id)
  /diff                         Show diff for last applied change
  /undo                         Restore last backup set
  /ops                          Print last operations JSON
  /spec [show|set|clear|defaults]  Set/view design preferences (packages, voltage, etc.)
  /config                       Print active config (redacted)
  /libs                         List detected KiCad libs
  /symbols search <query>        Search detected KiCad symbols
  /symbols pins <Lib:Symbol>     Print pins for a symbol (unit 1)
  /footprints search <query>    Search local KiCad footprints (best-effort)

Multiline input:
  End a line with \\ to continue onto the next line.
`
