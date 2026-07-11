#!/usr/bin/env node
/**
 * Claude Cost Meter — Hook Script
 *
 * Fires on SessionStart and Stop events.
 *   SessionStart → creates an empty state file so the app knows a session is live.
 *   Stop         → reads the transcript JSONL, accumulates token counts, calculates
 *                  cost, and writes ~/.claude/cost_meter/<session_id>.json.
 *
 * The cost_meter.py menu bar app polls that directory every 2 seconds.
 *
 * Usage (wired via Claude Code hooks, not called directly):
 *   node cost_tracker.js start   ← SessionStart
 *   node cost_tracker.js stop    ← Stop
 */

const fs       = require("fs");
const os       = require("os");
const path     = require("path");
const readline = require("readline");

// ── Pricing (USD per million tokens) ─────────────────────────────────────────
// Update these when Anthropic changes prices.
const PRICING = {
  "claude-fable-5":             { input: 10.00, output: 50.00, cacheWrite: 12.50, cacheRead: 1.00 },
  "claude-opus-4-8":            { input: 5.00,  output: 25.00, cacheWrite: 6.25,  cacheRead: 0.50 },
  "claude-opus-4-7":            { input: 5.00,  output: 25.00, cacheWrite: 6.25,  cacheRead: 0.50 },
  "claude-opus-4-6":            { input: 5.00,  output: 25.00, cacheWrite: 6.25,  cacheRead: 0.50 },
  // Sonnet 5: intro pricing ($2/$10 per MTok) is active through 2026-08-31.
  // Reverts to standard $3/$15 (same as Sonnet 4.6) after that date — update
  // this entry then, or the meter will undercount going forward.
  "claude-sonnet-5":            { input: 2.00,  output: 10.00, cacheWrite: 2.50,  cacheRead: 0.20 },
  "claude-sonnet-4-6":          { input: 3.00,  output: 15.00, cacheWrite: 3.75,  cacheRead: 0.30 },
  // Haiku: generic entry BEFORE date-suffixed so startsWith() matches correctly
  "claude-haiku-4-5":           { input: 1.00,  output: 5.00,  cacheWrite: 1.25,  cacheRead: 0.10 },
  "claude-haiku-4-5-20251001":  { input: 1.00,  output: 5.00,  cacheWrite: 1.25,  cacheRead: 0.10 },
  // Bare-name aliases (Claude Code uses these short IDs in some contexts).
  // ASSUMPTION: bare "sonnet" reflects whatever Sonnet model is Claude Code's
  // current default (today: Sonnet 5). This is not guaranteed by the API —
  // if Anthropic ships another Sonnet release before the intro-pricing
  // cutoff below, re-check whether this alias still points at the right price.
  "sonnet":                     { input: 2.00,  output: 10.00, cacheWrite: 2.50,  cacheRead: 0.20 },
  "haiku":                      { input: 1.00,  output: 5.00,  cacheWrite: 1.25,  cacheRead: 0.10 },
};
const FALLBACK = { input: 3.00, output: 15.00, cacheWrite: 3.75, cacheRead: 0.30 };

// Runtime tripwire for the Sonnet 5 intro-pricing cutoff (see PRICING comment
// above). Without this, the meter would silently keep undercounting Sonnet 5
// costs by ~33% after the cutoff date with no visible signal.
const SONNET5_INTRO_CUTOFF = "2026-08-31";

const STATE_DIR = path.join(os.homedir(), ".claude", "cost_meter");

// ── Helpers ───────────────────────────────────────────────────────────────────

function getPricing(model) {
  if (!model) return FALLBACK;
  if (PRICING[model]) return PRICING[model];
  for (const [key, val] of Object.entries(PRICING)) {
    if (model.startsWith(key)) return val;
  }
  // Unknown model — log to stderr so users can report it and we add pricing
  process.stderr.write(`[cost_tracker] Unknown model "${model}" — using Sonnet 4.6 fallback pricing. Update PRICING in cost_tracker.js if incorrect.\n`);
  return FALLBACK;
}

// Only warns when: (a) the cutoff has passed, (b) either the model-specific
// or bare-alias entry still carries intro pricing (covers the case where one
// was updated by hand and the other forgotten), (c) this session actually
// used Sonnet 5 — no point warning on an Opus/Haiku session, and (d) it
// hasn't already warned today (throttled via a sentinel file), so a public
// install with hundreds of Stop events/day doesn't spam stderr forever.
function checkSonnet5PricingCutoff(today, model) {
  if (today <= SONNET5_INTRO_CUTOFF) return;
  if (!model || !(model === "claude-sonnet-5" || model.startsWith("claude-sonnet-5") || model === "sonnet")) return;
  const stillIntro = PRICING["claude-sonnet-5"].input === 2.00 || PRICING["sonnet"].input === 2.00;
  if (!stillIntro) return;

  const sentinelPath = path.join(STATE_DIR, ".sonnet5_cutoff_warned");
  try {
    if (fs.readFileSync(sentinelPath, "utf8").trim() === today) return; // already warned today
  } catch { /* no sentinel yet — fall through and warn */ }

  process.stderr.write(
    `[cost_tracker] WARNING: Sonnet 5 intro-pricing cutoff (${SONNET5_INTRO_CUTOFF}) has passed — ` +
    `update the "claude-sonnet-5" and "sonnet" entries in PRICING to standard rates ($3/$15/$3.75/$0.30) ` +
    `or costs will be undercounted.\n`
  );
  try { fs.mkdirSync(STATE_DIR, { recursive: true }); fs.writeFileSync(sentinelPath, today); } catch { /* best-effort */ }
}

function calcCost({ input, output, cacheWrite, cacheRead }, p) {
  const M = 1_000_000;
  return (input * p.input + output * p.output + cacheWrite * p.cacheWrite + cacheRead * p.cacheRead) / M;
}

function safeId(s) {
  return String(s || "unknown").replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 64) || "unknown";
}

function writeAtomic(filePath, obj) {
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
  fs.renameSync(tmp, filePath);
}

// ── Transcript parser ─────────────────────────────────────────────────────────

// Extract a short title from the first user message in the transcript.
// queue-operation entries carry the raw user text before Claude processes them.
function extractTitle(content) {
  if (!content || typeof content !== "string") return "";

  // Structured handoff sessions: "# Handoff — TITLE" or "# Session Handoff — TITLE"
  const handoff = content.match(/^#[^\n]*(?:Handoff|Sesión)[^\n]*?[—\-]\s*(.+)/im);
  if (handoff) return handoff[1].trim().slice(0, 50);

  // Plain first line (strip markdown heading markers)
  const first = content.split("\n").find(l => l.trim()) || "";
  const clean = first.replace(/^#+\s*/, "").trim();

  // Skip bare URLs — fall back to project folder name
  if (/^https?:\/\/\S+$/.test(clean)) return "";

  // For short first lines (≤50 chars), use as-is
  if (clean.length <= 50) return clean;

  // Longer first line: cut at last space before char 47 to avoid mid-word truncation
  const cut = clean.slice(0, 47);
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > 20 ? cut.slice(0, lastSpace) : cut) + "…";
}

async function parseTranscript(transcriptPath) {
  const totals = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0, turns: 0, model: "", title: "" };

  if (!transcriptPath || !fs.existsSync(transcriptPath)) return totals;

  // Title priority: custom-title > ai-title > handoff regex > first user message
  let customTitle = "";
  let aiTitle = "";
  let queueTitle = "";  // extracted from first queue-operation enqueue

  try {
    const rl = readline.createInterface({
      input: fs.createReadStream(transcriptPath, { encoding: "utf8" }),
      crlfDelay: Infinity,
    });

    await new Promise((resolve, reject) => {
      rl.on("line", (line) => {
        if (!line.trim()) return;
        try {
          const entry = JSON.parse(line);

          // Highest priority: explicit titles set by Claude Code
          if (entry.type === "custom-title" && entry.customTitle) {
            customTitle = entry.customTitle.trim().slice(0, 50);
          }
          if (entry.type === "ai-title" && entry.aiTitle) {
            aiTitle = entry.aiTitle.trim().slice(0, 50);
          }

          // Fallback: extract from first queue-operation enqueue
          if (!queueTitle && entry.type === "queue-operation" && entry.operation === "enqueue" && entry.content) {
            queueTitle = extractTitle(entry.content);
          }

          if (entry.type !== "assistant" || !entry.message?.usage) return;
          const u = entry.message.usage;
          totals.input      += u.input_tokens                  || 0;
          totals.output     += u.output_tokens                 || 0;
          // cache_creation_input_tokens is already the sum of all ephemeral tiers
          totals.cacheWrite += u.cache_creation_input_tokens   || 0;
          totals.cacheRead  += u.cache_read_input_tokens       || 0;
          if (entry.message.model) totals.model = entry.message.model;
          totals.turns++;
        } catch { /* skip malformed lines */ }
      });
      rl.on("close", resolve);
      rl.on("error", reject);
    });
  } catch { /* unreadable transcript — return zeros */ }

  // Apply title priority: custom-title > ai-title > queue extraction
  totals.title = customTitle || aiTitle || queueTitle;

  return totals;
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
  const event = process.argv[2] || "stop"; // "start" | "stop"

  // Read hook payload (stdin)
  let raw = "";
  process.stdin.on("data", (d) => (raw += d));
  await new Promise((resolve) => {
    process.stdin.on("end",   resolve);
    process.stdin.on("error", resolve);
    setTimeout(resolve, 2000);
  });

  let payload = {};
  try { payload = JSON.parse(raw || "{}"); } catch { /* ignore */ }

  const sessionId      = safeId(payload.session_id);
  const transcriptPath = payload.transcript_path || "";
  const cwd            = payload.cwd || "";
  const project        = cwd ? path.basename(cwd) : "Unknown";
  const today          = new Date().toISOString().split("T")[0];

  fs.mkdirSync(STATE_DIR, { recursive: true });
  const statePath = path.join(STATE_DIR, `${sessionId}.json`);

  if (event === "start") {
    // Only create a file if one doesn't already exist (don't reset mid-session)
    if (!fs.existsSync(statePath)) {
      writeAtomic(statePath, {
        sessionId, project, date: today, model: "", turns: 0,
        tokens: { input: 0, output: 0, cacheWrite: 0, cacheRead: 0, total: 0 },
        cost: 0, updatedAt: Math.floor(Date.now() / 1000),
      });
    }
    return;
  }

  // Stop event — parse transcript and update state
  const totals  = await parseTranscript(transcriptPath);
  const pricing = getPricing(totals.model);
  const costUsd = calcCost(totals, pricing);

  checkSonnet5PricingCutoff(today, totals.model);

  writeAtomic(statePath, {
    sessionId,
    project,
    title: totals.title || project,   // first user message; fallback to folder name
    date:  today,
    model: totals.model,
    turns: totals.turns,
    tokens: {
      input:      totals.input,
      output:     totals.output,
      cacheWrite: totals.cacheWrite,
      cacheRead:  totals.cacheRead,
      total:      totals.input + totals.output + totals.cacheWrite + totals.cacheRead,
    },
    cost:      Math.round(costUsd * 1e6) / 1e6,
    updatedAt: Math.floor(Date.now() / 1000),
  });
}

main().catch(() => {}).finally(() => process.exit(0));
