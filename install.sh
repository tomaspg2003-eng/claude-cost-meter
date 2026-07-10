#!/usr/bin/env bash
# Claude Cost Meter — Installer
# Usage: ./install.sh
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SETTINGS="$HOME/.claude/settings.json"
STATE_DIR="$HOME/.claude/cost_meter"
PLIST_DST="$HOME/Library/LaunchAgents/com.local.claudecostmeter.plist"

PYTHON="$(command -v python3 2>/dev/null || true)"
NODE="$(command -v node 2>/dev/null || true)"

echo ""
echo "Claude Cost Meter — Installer"
echo "================================"
echo ""

# ── Dependency check ──────────────────────────────────────────────────────────
[ -z "$PYTHON" ] && { echo "❌ python3 not found. Install from https://python.org"; exit 1; }
[ -z "$NODE"   ] && { echo "❌ node not found. Install from https://nodejs.org";   exit 1; }
echo "✓ python3: $PYTHON"
echo "✓ node:    $NODE"

# ── Python dependencies ───────────────────────────────────────────────────────
echo ""
echo "Installing Python dependencies (rumps)..."
"$PYTHON" -m pip install --quiet --upgrade "rumps>=0.4.0" 2>&1 | tail -2
"$PYTHON" -c "import rumps" 2>/dev/null || {
  echo "❌ rumps failed to import after install."
  echo "   Try manually: pip3 install rumps"
  echo "   If on macOS system Python, try: pip3 install --user rumps"
  exit 1
}
echo "✓ rumps installed"

# ── State directory ───────────────────────────────────────────────────────────
mkdir -p "$STATE_DIR"
echo "✓ State dir: $STATE_DIR"

# ── Hook registration ─────────────────────────────────────────────────────────
echo ""
echo "Registering hooks in Claude Code settings..."

HOOK_STOP="node \"$SCRIPT_DIR/hooks/cost_tracker.js\" stop"
HOOK_START="node \"$SCRIPT_DIR/hooks/cost_tracker.js\" start"

"$PYTHON" - "$SETTINGS" "$HOOK_STOP" "$HOOK_START" <<'PYEOF'
import json, os, sys

settings_path, hook_stop_cmd, hook_start_cmd = sys.argv[1], sys.argv[2], sys.argv[3]

settings = {}
if os.path.exists(settings_path):
    try:
        with open(settings_path) as f:
            settings = json.load(f)
    except Exception:
        pass  # start fresh if malformed

hooks = settings.setdefault("hooks", {})

def already_present(groups, marker):
    return any(
        marker in h.get("command", "")
        for group in groups
        for h in group.get("hooks", [])
    )

# Stop hook
stop_groups = hooks.setdefault("Stop", [])
if not already_present(stop_groups, "cost_tracker.js"):
    stop_groups.append({"hooks": [{"type": "command", "command": hook_stop_cmd}]})
    print("✓ Stop hook added")
else:
    print("✓ Stop hook already present — skipped")

# SessionStart hook
start_groups = hooks.setdefault("SessionStart", [])
if not already_present(start_groups, "cost_tracker.js"):
    start_groups.append({"hooks": [{"type": "command", "command": hook_start_cmd}]})
    print("✓ SessionStart hook added")
else:
    print("✓ SessionStart hook already present — skipped")

# Write back atomically
tmp = settings_path + ".tmp"
os.makedirs(os.path.dirname(settings_path), exist_ok=True)
with open(tmp, "w") as f:
    json.dump(settings, f, indent=2)
os.replace(tmp, settings_path)
PYEOF

# ── LaunchAgent ───────────────────────────────────────────────────────────────
echo ""
echo "Installing LaunchAgent..."

# Resolve the Python executable that has rumps installed
PYTHON_EXE="$("$PYTHON" -c 'import sys; print(sys.executable)')"
APP_PATH="$SCRIPT_DIR/app/cost_meter.py"

mkdir -p "$HOME/Library/LaunchAgents"

cat > "$PLIST_DST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>com.local.claudecostmeter</string>
    <key>ProgramArguments</key>
    <array>
        <string>$PYTHON_EXE</string>
        <string>$APP_PATH</string>
    </array>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <true/>
    <key>StandardOutPath</key>
    <string>$STATE_DIR/app.log</string>
    <key>StandardErrorPath</key>
    <string>$STATE_DIR/app.log</string>
</dict>
</plist>
PLIST

# Unload old instance if running, then load
# macOS 10.15+ uses bootstrap/bootout; older versions use load/unload
launchctl bootout  "gui/$(id -u)" "$PLIST_DST" 2>/dev/null || \
  launchctl unload "$PLIST_DST" 2>/dev/null || true

launchctl bootstrap "gui/$(id -u)" "$PLIST_DST" 2>/dev/null || \
  launchctl load "$PLIST_DST" 2>/dev/null || {
    echo "⚠️  LaunchAgent load failed — try running manually:"
    echo "   python3 $SCRIPT_DIR/app/cost_meter.py &"
  }
echo "✓ LaunchAgent installed and started"

# ── Done ──────────────────────────────────────────────────────────────────────
echo ""
echo "✅  Claude Cost Meter is running!"
echo ""
echo "   ◆ Look for the '◆ --' icon in your menu bar."
echo "   ◆ Token counts update after each Claude Code turn (Stop event)."
echo "   ◆ The app restarts automatically on login."
echo ""
echo "   To test now: finish any Claude Code turn and watch the icon update."
echo "   To uninstall: ./uninstall.sh"
echo ""
