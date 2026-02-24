# KiKrab

Interactive CLI for deterministic, minimal-diff KiCad schematic edits (KiCad 7/8+ `.kicad_sch`).

KiKrab is modeled after the *workflow* of opencode (chat-style REPL, multi-turn state, slash commands, **plan** vs **apply**), but targets schematic editing with safe, structured operations.

## Install

```bash
npm i -g kikrab
kikrab
```

Or:

```bash
npx kikrab
```

## Configure (BYOK)

Global config: `~/.config/kikrab/config.json`

Example (OpenAI-compatible):

```json
{
  "provider": {
    "type": "openai_compatible",
    "baseUrl": "https://api.openai.com/v1",
    "apiKey": "YOUR_KEY",
    "model": "gpt-4.1-mini"
  }
}
```

Project-local override: `.kikrabrc` in the opened project directory.

## Quickstart

```text
/open path/to/kicad/project
/files
/plan Set U3 footprint to Package_SO:SOIC-8_3.9x4.9mm_P1.27mm
/apply
/diff
```

You can also just type natural language; KiKrab will produce a plan and wait for `/apply`.

## Commands

- `/help` show commands
- `/exit` quit
- `/open <path>` open a KiCad project folder / set working directory
- `/status` show loaded project/schematics
- `/files` list discovered `.kicad_sch` files
- `/plan <request>` plan-only (no writes)
- `/apply` apply last plan
- `/diff` show last diff
- `/undo` restore last backup
- `/ops` print last structured operations JSON
- `/config` print active config (redacted)
- `/footprints search <query>` best-effort local footprint search
- `/libs` list detected KiCad symbol/footprint libs
- `/symbols search <query>` best-effort local symbol search (from detected libs)
- `/symbols pins <Lib:Symbol>` dump pins for a symbol (unit 1)

## Safety Guarantees

- Edits are *operation-based*; KiKrab never lets a model free-write `.kicad_sch` files.
- Deterministic, minimal-diff patching: only targeted strings/blocks are changed.
- Every modified file is backed up to `.kikrab/backups/` (timestamped).
- After apply, KiKrab re-parses the schematic to ensure it remains valid S-expression.
- `/undo` restores the last backups atomically.

## Development

```bash
npm i
npm test
npm run dev
```

`npm run build` outputs the CLI to `dist/` and wires `kikrab` via `bin`.
