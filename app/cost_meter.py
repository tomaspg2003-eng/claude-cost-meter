#!/usr/bin/env python3
"""
Claude Cost Meter — macOS menu bar app

Reads ~/.claude/cost_meter/*.json (written by the hook script after each Claude
Code turn) and shows live cumulative token usage + USD cost for today's sessions.

Requires: rumps  (pip install rumps)
"""

import glob
import json
import os
import datetime

import rumps

STATE_DIR   = os.path.expanduser("~/.claude/cost_meter")
MAX_SLOTS   = 12    # max session rows visible in the dropdown
RETAIN_DAYS = 30    # auto-delete state files older than this


# ── Formatters ────────────────────────────────────────────────────────────────

def fmt_tokens(n: int) -> str:
    if n >= 1_000_000:
        return f"{n / 1_000_000:.1f}M"
    if n >= 1_000:
        return f"{n / 1_000:.1f}k"
    return str(n)


def fmt_cost(usd: float) -> str:
    if usd >= 1.0:
        return f"${usd:.2f}"
    if usd >= 0.01:
        return f"${usd:.3f}"
    if usd >= 0.001:
        return f"${usd:.4f}"
    return f"${usd:.5f}"


def short_model(model: str) -> str:
    """claude-sonnet-4-6 → sonnet-4-6"""
    return model.replace("claude-", "") if model else "?"


# ── State loader ──────────────────────────────────────────────────────────────

def load_sessions(today: str) -> list:
    """
    Read all JSON files in STATE_DIR.
    Returns sessions whose date == today, sorted newest-first.
    Silently removes files older than RETAIN_DAYS.
    """
    cutoff  = (datetime.date.today() - datetime.timedelta(days=RETAIN_DAYS)).isoformat()
    sessions = []

    try:
        for fp in glob.glob(os.path.join(STATE_DIR, "*.json")):
            try:
                with open(fp) as f:
                    data = json.load(f)
            except Exception:
                continue

            if data.get("date", "9999") < cutoff:
                try:
                    os.remove(fp)
                except Exception:
                    pass
                continue

            if data.get("date") == today:
                sessions.append(data)

    except Exception:
        pass

    sessions.sort(key=lambda s: s.get("updatedAt", 0), reverse=True)
    return sessions


# ── App ───────────────────────────────────────────────────────────────────────

class CostMeterApp(rumps.App):
    def __init__(self):
        super().__init__("◆ --", quit_button=None)

        # Summary line (always visible at top of menu)
        self._summary = rumps.MenuItem("No Claude sessions today")

        # Pre-allocated session slots (up to MAX_SLOTS rows)
        self._slots: list[rumps.MenuItem] = [
            rumps.MenuItem("") for _ in range(MAX_SLOTS)
        ]

        # Footer + quit
        self._footer = rumps.MenuItem("⟳ Updates every 2 s")
        self._quit   = rumps.MenuItem("Quit", callback=lambda _: rumps.quit_application())

        # Build static menu skeleton
        self.menu = (
            [self._summary, None]
            + self._slots
            + [None, self._footer, None, self._quit]
        )

        # Hide all slots initially via PyObjC (graceful fallback: empty title)
        for slot in self._slots:
            self._hide(slot)

    # ── PyObjC helpers ────────────────────────────────────────────────────────

    @staticmethod
    def _hide(item: rumps.MenuItem):
        try:
            item._menuitem.setHidden_(True)
        except Exception:
            item.title = "​"  # zero-width space: invisible but won't show as blank clickable row

    @staticmethod
    def _show(item: rumps.MenuItem):
        try:
            item._menuitem.setHidden_(False)
        except Exception:
            pass  # title was already set correctly in the refresh loop

    # ── Refresh timer ─────────────────────────────────────────────────────────

    @rumps.timer(2)
    def refresh(self, _):
        today    = datetime.date.today().isoformat()
        sessions = load_sessions(today)

        total_tokens = sum(s.get("tokens", {}).get("total", 0) for s in sessions)
        total_cost   = sum(s.get("cost", 0)                    for s in sessions)
        n            = len(sessions)

        # ── Menu bar title ────────────────────────────────────────────────────
        if n == 0:
            self.title = "◆ --"
            self._summary.title = "No Claude sessions today"
        else:
            self.title = f"◆ {fmt_tokens(total_tokens)} · {fmt_cost(total_cost)}"
            label = "session" if n == 1 else "sessions"
            self._summary.title = (
                f"Today: {fmt_cost(total_cost)}  ({n} {label})"
            )

        # ── Session slots ─────────────────────────────────────────────────────
        visible = sessions[:MAX_SLOTS]

        for i, slot in enumerate(self._slots):
            if i < len(visible):
                s     = visible[i]
                proj  = (s.get("project") or "Unknown")[:22]
                tok   = fmt_tokens(s.get("tokens", {}).get("total", 0))
                cost  = fmt_cost(s.get("cost", 0))
                model = short_model(s.get("model", ""))
                slot.title = f"  {proj:<22}  {tok:>7}  {cost:>8}  [{model}]"
                self._show(slot)
            else:
                self._hide(slot)


# ── Entry point ───────────────────────────────────────────────────────────────

if __name__ == "__main__":
    os.makedirs(STATE_DIR, exist_ok=True)
    CostMeterApp().run()
