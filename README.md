# Claude Cost Meter

A lightweight macOS menu bar app that shows **live token usage and USD cost** for all your active Claude Code sessions.

```
◆ 64.2k · $0.18
```

Click the icon to see a per-session breakdown:

```
Today: $0.18  (3 sessions)
──────────────────────────────────────────────
  my-project                  64.2k    $0.12  [sonnet-4-6]
  client-app                  28.1k    $0.04  [sonnet-4-6]
  side-project                15.3k    $0.02  [sonnet-4-6]
──────────────────────────────────────────────
⟳ Updates every 2 s
Quit
```

## How it works

1. A **Claude Code hook** fires on every `Stop` event (end of each turn).
2. The hook script (`hooks/cost_tracker.js`) reads the session's transcript JSONL, sums token counts, calculates cost, and writes `~/.claude/cost_meter/<session_id>.json`.
3. The **menu bar app** (`app/cost_meter.py`) polls that directory every 2 seconds and updates the display.

## Requirements

- macOS 12+
- Python 3.9+
- Node.js 16+
- [Claude Code](https://claude.ai/code) CLI or Desktop app

## Install

```bash
git clone https://github.com/tomaspg2003-eng/claude-cost-meter
cd claude-cost-meter
chmod +x install.sh uninstall.sh
./install.sh
```

The installer:
1. Installs `rumps` via pip
2. Registers the hooks in `~/.claude/settings.json` (safely merges, won't break existing hooks)
3. Installs a LaunchAgent so the app auto-starts on login
4. Starts the app immediately

## Uninstall

```bash
./uninstall.sh
```

Removes the LaunchAgent, kills the running app, and removes the hooks from `~/.claude/settings.json`. State files in `~/.claude/cost_meter/` are kept (delete manually if desired).

## Pricing

Prices are hardcoded in `hooks/cost_tracker.js` — Anthropic does not expose a public
pricing API, so this table has to be kept in sync manually when rates change or new
models launch.

| Model | Input | Output | Cache Write | Cache Read |
|---|---|---|---|---|
| claude-fable-5 | $10.00/M | $50.00/M | $12.50/M | $1.00/M |
| claude-opus-4-8 / 4-7 / 4-6 | $5.00/M | $25.00/M | $6.25/M | $0.50/M |
| claude-sonnet-5 | $2.00/M (intro, through 2026-08-31) | $10.00/M | $2.50/M | $0.20/M |
| claude-sonnet-4-6 | $3.00/M | $15.00/M | $3.75/M | $0.30/M |
| claude-haiku-4-5 | $1.00/M | $5.00/M | $1.25/M | $0.10/M |

**No auto-update.** There's no official Anthropic endpoint that returns current
pricing, so this tool can't self-update prices or auto-add new models. What it does
instead: if a session uses a model that isn't in the `PRICING` table, it falls back to
Sonnet 4.6 rates **and logs a warning to stderr** (see `~/.claude/cost_meter/app.log`)
— so you know when a number might be wrong, instead of it failing silently. If you see
that warning, or if a model's pricing changes, update the `PRICING` object in
`cost_tracker.js` by hand.

**Sanity-checking the numbers.** If a cost looks off, cross-check it against Claude
Code's own `/cost` command for the same session — that uses Anthropic's live billing
data and is the most reliable ground truth available.

## State files

Each session writes a JSON file to `~/.claude/cost_meter/`:

```json
{
  "sessionId": "53f2a5cd-...",
  "project": "my-project",
  "date": "2026-06-27",
  "model": "claude-sonnet-4-6",
  "turns": 12,
  "tokens": {
    "input": 1234,
    "output": 567,
    "cacheWrite": 8901,
    "cacheRead": 54321,
    "total": 65023
  },
  "cost": 0.061882,
  "updatedAt": 1782571363
}
```

Files are auto-deleted after 30 days.

## Works alongside ClaudeStatusBar

This app is fully compatible with [ClaudeStatusBar](https://github.com/m1ckc3s/claude-status-bar) — they write to separate directories and register separate hooks. Both can run simultaneously.
