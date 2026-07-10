#!/usr/bin/env bash
# Claude Cost Meter — Uninstaller
set -euo pipefail

PLIST="$HOME/Library/LaunchAgents/com.local.claudecostmeter.plist"
SETTINGS="$HOME/.claude/settings.json"
PYTHON="$(command -v python3 2>/dev/null || echo python3)"

echo ""
echo "Claude Cost Meter — Uninstaller"
echo "================================"
echo ""

# Stop and remove LaunchAgent
launchctl bootout  "gui/$(id -u)" "$PLIST" 2>/dev/null || \
  launchctl unload "$PLIST" 2>/dev/null || true
rm -f "$PLIST"
echo "✓ LaunchAgent removed"

# Kill any running instance
pkill -f "cost_meter.py" 2>/dev/null || true
echo "✓ App stopped"

# Remove hooks from settings.json
"$PYTHON" - "$SETTINGS" <<'PYEOF'
import json, os, sys

settings_path = sys.argv[1]
if not os.path.exists(settings_path):
    print("✓ No settings.json found — nothing to clean")
    sys.exit(0)

with open(settings_path) as f:
    settings = json.load(f)

hooks   = settings.get("hooks", {})
changed = False

for event in ("Stop", "SessionStart"):
    groups = hooks.get(event, [])
    filtered = [
        g for g in groups
        if not any("cost_tracker.js" in h.get("command", "")
                   for h in g.get("hooks", []))
    ]
    if len(filtered) < len(groups):
        if filtered:
            hooks[event] = filtered
        else:
            del hooks[event]
        changed = True
        print(f"✓ {event} hook removed")
    else:
        print(f"✓ No {event} hook to remove")

if changed:
    tmp = settings_path + ".tmp"
    with open(tmp, "w") as f:
        json.dump(settings, f, indent=2)
    os.replace(tmp, settings_path)
PYEOF

echo ""
echo "✅  Uninstall complete."
echo "   State files kept in ~/.claude/cost_meter/ (remove manually if desired)."
echo ""
