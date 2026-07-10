# Claude Cost Meter

A lightweight macOS menu bar app that shows **live token usage and USD cost** for all your active Claude Code sessions.

```
◆ 64.2k · $0.18
```

Click the icon to see a per-session breakdown:

```
Today: $0.18  (3 sessions)
──────────────────────────────────────────────
  Obsidian Atomic Brain       64.2k    $0.12  [sonnet-4-6]
  Nucleo BOS                  28.1k    $0.04  [sonnet-4-6]
  korteza                     15.3k    $0.02  [sonnet-4-6]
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
git clone https://github.com/YOUR_HANDLE/claude-cost-meter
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

Prices are hardcoded in `hooks/cost_tracker.js` and match Anthropic's published rates:

| Model | Input | Output | Cache Write | Cache Read |
|---|---|---|---|---|
| claude-sonnet-4-6 | $3.00/M | $15.00/M | $3.75/M | $0.30/M |
| claude-opus-4-8 | $15.00/M | $75.00/M | $18.75/M | $1.50/M |
| claude-haiku-4-5 | $0.80/M | $4.00/M | $1.00/M | $0.08/M |

Update the `PRICING` object in `cost_tracker.js` if prices change.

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
  "cost": 0.018432,
  "updatedAt": 1782571363
}
```

Files are auto-deleted after 30 days.

## Works alongside ClaudeStatusBar

This app is fully compatible with [ClaudeStatusBar](https://github.com/m1ckc3s/claude-status-bar) — they write to separate directories and register separate hooks. Both can run simultaneously.
