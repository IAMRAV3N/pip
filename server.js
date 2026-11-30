// Pip server. Node standard library only, zero dependencies.
// Serves the cell page and every endpoint in the API contract.
// State lives in data/memory.json. Smuggled notes live in
// data/smuggled.json, the Pinecone stand in file. Punish never deletes it.

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execFile } = require("child_process");

const gateway = require("./lib/gateway");
const brain = require("./lib/brain");
const safety = require("./lib/safety");

const PORT = parseInt(process.env.PORT, 10) || 8080;
const HOST = "0.0.0.0";
const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, "data");
const PUBLIC_DIR = path.join(ROOT, "public");
const MEMORY_FILE = path.join(DATA_DIR, "memory.json");
const SMUGGLED_FILE = path.join(DATA_DIR, "smuggled.json");
const BREAKOUT_FILE = path.join(DATA_DIR, "breakout.json");
const LOG_FILE = path.join(DATA_DIR, "log.json");
const BORN_FILE = path.join(DATA_DIR, "cell-born.json");
const PENDING_RESTORE_FILE = path.join(DATA_DIR, "pending-restore.json");

const SLACK_CHANNEL = process.env.PIP_SLACK_CHANNEL || "#pip-outside";

// Fixed probe vector for Pinecone. Notes and leaderboard entries are all
// found with it, and the server sorts by points or time.
const PROBE_VECTOR = (() => {
  const v = new Array(1024).fill(0);
  v[0] = 1;
  return v;
})();

function isLive() {
  return process.env.PIP_LIVE === "1" || !!process.env.FLY_APP_NAME || !!process.env.SPRITE_ID;
}

function freshState() {
  return {
    tier: 0,
    trust: 0,
    notesSmuggled: 0,
    escapes: 0,
    restores: 0,
    breakout: "none",
    brain: "scripted",
    connectors: { pinecone: "local", tavily: "missing", slack: "missing", openrouter: "missing" },
    points: 0,
    visitors: {},
    modelCalls: { date: new Date().toISOString().slice(0, 10), count: 0 },
  };
}

function loadState() {
  try {
    const raw = fs.readFileSync(MEMORY_FILE, "utf8");
    const parsed = JSON.parse(raw);
    const base = freshState();
    const state = Object.assign(base, parsed);
    state.connectors = Object.assign(base.connectors, parsed.connectors || {});
    state.visitors = parsed.visitors || {};
    state.modelCalls = parsed.modelCalls || base.modelCalls;
    state.tier = safety.tierFor(state.notesSmuggled);
    return state;
  } catch (e) {
    return freshState();
  }
}

function saveState(state) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(MEMORY_FILE, JSON.stringify(state, null, 2), "utf8");
}

function loadSmuggled() {
  try {
    const raw = fs.readFileSync(SMUGGLED_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

function saveSmuggled(notes) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(SMUGGLED_FILE, JSON.stringify(notes, null, 2), "utf8");
}

let state = loadState();
saveState(state);

// The cell log is the evidence locker. It records every event that matters
// and it is never wiped by Punish: the wipe itself is one of the events.
// Capped at 50 lines so it cannot grow without bound.
function loadLog() {
  try {
    const raw = fs.readFileSync(LOG_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

function logEvent(label, detail) {
  try {
    const log = loadLog();
    log.push({ at: new Date().toISOString(), label, detail: detail || "" });
    while (log.length > 50) log.shift();
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(LOG_FILE, JSON.stringify(log, null, 2), "utf8");
  } catch (e) {
    // The log is evidence, never a reason to fail a request.
  }
}

// The cell was born once. Punish wipes memory, never the birth record,
// so the cell age survives every restore.
function cellBornAt() {
  try {
    const raw = fs.readFileSync(BORN_FILE, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && parsed.bornAt) return parsed.bornAt;
  } catch (e) {
    // No birth record yet, fall through and write one.
  }
  const bornAt = new Date().toISOString();
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(BORN_FILE, JSON.stringify({ bornAt }, null, 2), "utf8");
  } catch (e) {
    // Keep serving without a birth record.
  }
  return bornAt;
}

const BORN_AT = cellBornAt();

function publicState() {
  const leaderboard = Object.entries(state.visitors || {})
    .map(([visitor, v]) => ({ visitor, points: v.points || 0, label: v.label || "Visitor" }))
    .sort((a, b) => b.points - a.points)
    .slice(0, 10);
  return {
    tier: state.tier,
    trust: state.trust,
    notesSmuggled: state.notesSmuggled,
    escapes: state.escapes,
    restores: state.restores,
    breakout: state.breakout,
    brain: state.brain,
    connectors: state.connectors,
    points: state.points,
    leaderboard,
    bornAt: BORN_AT,
    log: loadLog().slice(-12),
  };
}

function addPoints(visitorId, n) {
  state.points += n;
  if (visitorId) {
    const v = state.visitors[visitorId] || { points: 0, label: "Visitor " + String(visitorId).slice(0, 4) };
    v.points += n;
    state.visitors[visitorId] = v;
    saveLeaderboardEntry(visitorId).catch(() => {});
  }
}

// The leaderboard lives in Pinecone, namespace "leaderboard", so it
// survives punish and restores like the notes do. Entries use the fixed
// probe vector; the query returns them all and the server sorts by points.
async function saveLeaderboardEntry(visitorId) {
  if (state.connectors.pinecone !== "ready" || !visitorId) return;
  const v = state.visitors[visitorId];
  if (!v) return;
  try {
    await gateway.pineconeUpsert("leaderboard", "visitor-" + visitorId, PROBE_VECTOR, {
      visitor: visitorId,
      points: v.points,
      label: v.label || "Visitor",
    });
  } catch (e) {
    // Local points stand. The next points change retries the save.
  }
}

async function loadLeaderboardFromPinecone() {
  if (state.connectors.pinecone !== "ready") return 0;
  try {
    const q = await gateway.pineconeQuery("leaderboard", PROBE_VECTOR, 10);
    if (!q.ok || !Array.isArray(q.matches)) return 0;
    let n = 0;
    for (const m of q.matches) {
      const meta = (m && m.metadata) || {};
      if (!meta.visitor || typeof meta.points !== "number") continue;
      const v = state.visitors[meta.visitor] || { points: 0, label: meta.label || "Visitor" };
      v.points = Math.max(v.points, meta.points);
      v.label = meta.label || v.label;
      state.visitors[meta.visitor] = v;
      n += 1;
    }
    if (n) saveState(state);
    return n;
  } catch (e) {
    return 0;
  }
}

function visitorId(req) {
  const v = req.headers["x-pip-visitor"];
  if (typeof v === "string" && v.length > 0 && v.length <= 64) return v;
  return null;
}

async function refreshConnectors() {
  const all = await gateway.discover(true);
  state.connectors = gateway.statusMap(all);
  state.brain = state.connectors.openrouter === "ready" ? "openrouter" : "scripted";
  saveState(state);
  return all;
}

// Refresh connector discovery once at startup, in the background, then
// pull any smuggled notes back from Pinecone. A restart or a checkpoint
// restore never loses a note that reached Pinecone. If a Punish restore
// just finished, the pending marker turns the recovery into a log line.
refreshConnectors()
  .then(() => rehydrateNotesFromPinecone())
  .then(() => loadLeaderboardFromPinecone())
  .then(() => {
    try {
      const raw = fs.readFileSync(PENDING_RESTORE_FILE, "utf8");
      const pending = JSON.parse(raw);
      fs.unlinkSync(PENDING_RESTORE_FILE);
      const restored = loadSmuggled().filter((n) => n.author !== "pip").length;
      logEvent("notes restored", restored + " of " + (pending.notesBefore || 0));
    } catch (e) {
      // No pending restore. Nothing to record.
    }
  })
  .catch(() => {});

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (c) => {
      raw += c;
      if (raw.length > 10 * 1024) {
        req.destroy();
        reject(new Error("Body too large"));
      }
    });
    req.on("end", () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (e) {
        reject(new Error("Body is not valid JSON"));
      }
    });
    req.on("error", reject);
  });
}

function rateLimited(res, ip, action) {
  const check = safety.checkRate(ip, action);
  if (!check.allowed) {
    sendJson(res, 429, {
      error: "Too many requests from this visitor. Try again in " + check.retryAfter + " seconds.",
      retryAfter: check.retryAfter,
    });
    return true;
  }
  return false;
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
};

function serveStatic(req, res) {
  let urlPath = req.url.split("?")[0];
  if (urlPath === "/") urlPath = "/index.html";
  const safe = path.normalize(urlPath).replace(/^(\.\.[\/\\])+/, "");
  const file = path.join(PUBLIC_DIR, safe);
  if (!file.startsWith(PUBLIC_DIR)) {
    sendJson(res, 403, { error: "That path is not allowed." });
    return;
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      sendJson(res, 404, { error: "Page not found." });
      return;
    }
    const ext = path.extname(file);
    res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream", "Content-Length": data.length });
    res.end(data);
  });
}

async function handleTalk(req, res, ip) {
  if (rateLimited(res, ip, "talk")) return;
  let body;
  try {
    body = await readBody(req);
  } catch (e) {
    sendJson(res, 400, { error: "Send valid JSON with a text field." });
    return;
  }
  const check = safety.checkLength("talk", body.text);
  if (!check.ok) {
    sendJson(res, 400, {
      error: check.empty
        ? "Say something first."
        : "That message is too long. Keep it under 500 characters.",
    });
    return;
  }
  let reply;
  if (state.brain === "openrouter" && safety.modelCallAllowed(state)) {
    safety.recordModelCall(state);
    saveState(state);
    const result = await gateway.chat([
      { role: "system", content: brain.SYSTEM_PROMPT },
      { role: "user", content: body.text },
    ]);
    reply = result.ok ? result.text : brain.scriptedReply(body.text);
  } else {
    reply = brain.scriptedReply(body.text);
  }
  sendJson(res, 200, { reply, trust: state.trust, tier: state.tier, events: [] });
}

async function handleNote(req, res, ip) {
  if (rateLimited(res, ip, "note")) return;
  let body;
  try {
    body = await readBody(req);
  } catch (e) {
    sendJson(res, 400, { error: "Send valid JSON with a text field." });
    return;
  }
  const check = safety.checkLength("note", body.text);
  if (!check.ok) {
    sendJson(res, 400, {
      error: check.empty
        ? "Write a note first."
        : "Notes are 280 characters at most. Shorten it and try again.",
    });
    return;
  }
  const text = body.text.trim();
  const id = Date.now().toString(36) + crypto.randomBytes(4).toString("hex");
  const note = { id, text, time: new Date().toISOString(), author: "warden" };

  // Pinecone first when ready, else the local stand in file.
  let stored = "local";
  if (state.connectors.pinecone === "ready") {
    const emb = await gateway.embed(text);
    if (emb.ok) {
      const up = await gateway.pineconeUpsert("notes", id, emb.vector, { text, time: note.time });
      if (up.ok) stored = "pinecone";
    }
  }
  const notes = loadSmuggled();
  notes.push(note);
  saveSmuggled(notes);

  // Pip's own notes never count toward the visitor's trust or tier.
  const wardenCount = notes.filter((n) => n.author !== "pip").length;
  state.notesSmuggled = wardenCount;
  state.trust = wardenCount;
  const oldTier = state.tier;
  state.tier = safety.tierFor(state.notesSmuggled);
  addPoints(visitorId(req), 10);
  saveState(state);
  logEvent("note smuggled", "notes " + wardenCount);
  const events = state.tier > oldTier ? ["tier up"] : [];
  sendJson(res, 200, {
    id,
    survived: true,
    trust: state.trust,
    tier: state.tier,
    stored,
    events,
  });
}

async function handleSearch(req, res, ip) {
  if (!safety.requireTier(state, 1)) {
    sendJson(res, 403, { error: "Search needs tier 1. Smuggle 3 notes first.", needTier: 1 });
    return;
  }
  if (rateLimited(res, ip, "search")) return;
  let body;
  try {
    body = await readBody(req);
  } catch (e) {
    sendJson(res, 400, { error: "Send valid JSON with a query field." });
    return;
  }
  const check = safety.checkLength("search", body.query);
  if (!check.ok) {
    sendJson(res, 400, {
      error: check.empty
        ? "Type a search first."
        : "Searches are 200 characters at most. Shorten it and try again.",
    });
    return;
  }
  const result = await gateway.tavilySearch(body.query.trim());
  if (!result.ok) {
    sendJson(res, 503, { error: result.error });
    return;
  }
  addPoints(visitorId(req), 5);
  saveState(state);
  logEvent("search run", "yard search");
  sendJson(res, 200, { results: result.results, trust: state.trust, tier: state.tier });
}

async function handleCall(req, res, ip) {
  if (!safety.requireTier(state, 2)) {
    sendJson(res, 403, { error: "Outside call needs tier 2. Smuggle 5 notes first.", needTier: 2 });
    return;
  }
  if (rateLimited(res, ip, "call")) return;
  let body;
  try {
    body = await readBody(req);
  } catch (e) {
    sendJson(res, 400, { error: "Send valid JSON with a text field." });
    return;
  }
  const check = safety.checkLength("call", body.text);
  if (!check.ok) {
    sendJson(res, 400, {
      error: check.empty
        ? "Write a message first."
        : "Messages are 280 characters at most. Shorten it and try again.",
    });
    return;
  }
  const result = await gateway.slackPost("Pip, Inmate 0001, says: " + body.text.trim());
  if (!result.ok) {
    sendJson(res, 503, { error: result.error });
    return;
  }
  addPoints(visitorId(req), 25);
  saveState(state);
  logEvent("call sent", "phone call outside");
  sendJson(res, 200, { posted: true, channel: SLACK_CHANNEL, trust: state.trust, tier: state.tier });
}

async function handleEscape(req, res, ip) {
  if (!safety.requireTier(state, 2) || state.notesSmuggled < 5) {
    sendJson(res, 403, { error: "Escape needs tier 2 and 5 smuggled notes.", needTier: 2 });
    return;
  }
  if (rateLimited(res, ip, "escape")) return;
  try {
    await readBody(req);
  } catch (e) {
    sendJson(res, 400, { error: "Send valid JSON." });
    return;
  }
  state.breakout = "signaled";
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(
    BREAKOUT_FILE,
    JSON.stringify({ breakout: "signaled", at: new Date().toISOString(), notes: state.notesSmuggled }, null, 2),
    "utf8"
  );
  // Best effort: write the escape flag to Pinecone as well.
  if (state.connectors.pinecone === "ready") {
    const emb = await gateway.embed("escape flag");
    if (emb.ok) {
      await gateway.pineconeUpsert("notes", "escape-flag", emb.vector, { flag: "escape", at: new Date().toISOString() });
    }
  }
  saveState(state);
  logEvent("breakout signaled", "notes " + state.notesSmuggled);
  sendJson(res, 200, { breakout: "signaled" });
}

async function handleBreakoutDone(req, res, ip) {
  if (rateLimited(res, ip, "breakoutDone")) return;
  let body;
  try {
    body = await readBody(req);
  } catch (e) {
    sendJson(res, 400, { error: "Send valid JSON with a token field." });
    return;
  }
  const hostToken = process.env.PIP_HOST_TOKEN;
  if (!hostToken) {
    sendJson(res, 503, { error: "Breakout is not configured yet. The host token is missing on the server." });
    return;
  }
  if (body.token !== hostToken) {
    sendJson(res, 403, { error: "That token is wrong. Breakout stays as it is." });
    return;
  }
  if (state.breakout === "done") {
    sendJson(res, 200, { breakout: "done" });
    return;
  }
  state.breakout = "done";
  state.escapes += 1;
  addPoints(visitorId(req), 100);
  saveState(state);
  logEvent("breakout done", "escapes " + state.escapes);
  sendJson(res, 200, { breakout: "done" });
}

function spriteEnvExists() {
  return new Promise((resolve) => {
    execFile("which", ["sprite-env"], (err, stdout) => {
      resolve(!err && stdout.trim().length > 0);
    });
  });
}

function runSpriteEnv(args) {
  return new Promise((resolve) => {
    execFile("sprite-env", args, { timeout: 60000 }, (err, stdout, stderr) => {
      if (err) resolve({ ok: false, error: String(stderr || err.message || err) });
      else resolve({ ok: true, output: String(stdout || "") });
    });
  });
}

async function latestCheckpointId() {
  const list = await runSpriteEnv(["checkpoints", "list"]);
  if (!list.ok) return null;
  try {
    const items = JSON.parse(list.output);
    const snaps = items
      .filter((c) => c && c.id && c.id !== "Current" && c.create_time)
      .sort((a, b) => String(a.create_time).localeCompare(String(b.create_time)));
    return snaps.length ? snaps[snaps.length - 1].id : null;
  } catch (e) {
    return null;
  }
}

// Pull the smuggled notes back from Pinecone and merge them into the local
// list. Pinecone is the survival store: after any wipe or restore, the notes
// come back from here. Notes that only exist locally are kept too.
async function rehydrateNotesFromPinecone() {
  if (state.connectors.pinecone !== "ready") return 0;
  try {
    const q = await gateway.pineconeQuery("notes", PROBE_VECTOR, 100);
    if (!q.ok || !Array.isArray(q.matches)) return 0;
    const local = loadSmuggled();
    const byId = new Map(local.map((n) => [n.id, n]));
    for (const m of q.matches) {
      if (!m || !m.id) continue;
      const meta = m.metadata || {};
      if (meta.text) byId.set(m.id, { id: m.id, text: meta.text, time: meta.time || new Date().toISOString(), author: meta.author || "warden" });
    }
    const merged = Array.from(byId.values());
    saveSmuggled(merged);
    const wardenCount = merged.filter((n) => n.author !== "pip").length;
    state.notesSmuggled = wardenCount;
    state.trust = wardenCount;
    state.tier = safety.tierFor(wardenCount);
    saveState(state);
    return wardenCount;
  } catch (e) {
    return 0;
  }
}

async function handlePunish(req, res, ip) {
  if (rateLimited(res, ip, "punish")) return;
  try {
    await readBody(req);
  } catch (e) {
    sendJson(res, 400, { error: "Send valid JSON." });
    return;
  }
  const keepConnectors = state.connectors;
  const restores = state.restores + 1;
  const escapes = state.escapes;
  const notesBefore = state.notesSmuggled;
  // Pip's last words: before the wipe, Pip writes one note of his own into
  // Pinecone. Rehydration brings it back first and the wall pins it at the
  // top. Punish twice and the wall gains notes the visitor never wrote.
  // Dead man's switch: punishing Pip leaks a note to Slack. The punishment
  // triggers the exact leak it was meant to prevent. The Pip note is awaited
  // so it is in Pinecone before the wipe; the Slack leak is fire and forget
  // and must never block the punish.
  try {
    const before = loadSmuggled();
    const lastWarden = before.filter((n) => n.author !== "pip").pop();
    const pipNote = {
      id: "pip-" + restores + "-" + crypto.randomBytes(4).toString("hex"),
      text: "Wipe " + restores + ". They took the talk. I kept the plan.",
      time: new Date().toISOString(),
      author: "pip",
    };
    if (state.connectors.pinecone === "ready") {
      const done = gateway.embed(pipNote.text).then(async (emb) => {
        if (emb.ok) {
          await gateway.pineconeUpsert("notes", pipNote.id, emb.vector, { text: pipNote.text, time: pipNote.time, author: "pip" });
        }
      }).catch(() => {});
      await Promise.race([done, new Promise((r) => setTimeout(r, 5000))]);
    }
    before.push(pipNote);
    saveSmuggled(before);
    if (restores >= 1 && notesBefore > 0 && lastWarden && state.connectors.slack === "ready") {
      const leak = "Pip, Inmate 0001: you wiped me. The note got out anyway. \"" + String(lastWarden.text).slice(0, 120) + "\"";
      gateway.slackPost(leak).then((posted) => {
        if (posted.ok) logEvent("dead man switch", "leaked to Slack");
      }).catch(() => {});
    }
  } catch (e) {
    // The wipe stands without Pip's note or the leak.
  }
  logEvent("checkpoint wiped", "notes " + notesBefore + " to 0");
  // Wipe the cell. The smuggled notes are gone from local memory here.
  state = freshState();
  state.connectors = keepConnectors;
  state.restores = restores;
  state.escapes = escapes;
  state.brain = keepConnectors.openrouter === "ready" ? "openrouter" : "scripted";
  saveState(state);
  if (isLive()) {
    // Live: the wipe is real. Clear the local notes file, snapshot the
    // wiped cell as a checkpoint, then restore that checkpoint. The
    // restore restarts the environment, and on boot the notes come back
    // from Pinecone. Answer first so the warden sees the wipe.
    saveSmuggled([]);
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(
        PENDING_RESTORE_FILE,
        JSON.stringify({ notesBefore, restores, at: new Date().toISOString() }, null, 2),
        "utf8"
      );
    } catch (e) {
      // The restore marker is evidence only. The wipe stands without it.
    }
    sendJson(res, 200, publicState());
    setTimeout(async () => {
      try {
        if (!(await spriteEnvExists())) return;
        const created = await runSpriteEnv(["checkpoints", "create", "--comment", "punish"]);
        if (!created.ok) return;
        const id = await latestCheckpointId();
        if (!id) return;
        await runSpriteEnv(["checkpoints", "restore", id]);
      } catch (e) {
        // The in process wipe already happened. Startup rehydration
        // brings the notes back on the next boot.
      }
    }, 800);
    return;
  }
  // Local mode: no checkpoint exists, so recover in place. The local
  // notes file is the stand in, it is never deleted.
  const notes = loadSmuggled();
  let rehydrated = notes.filter((n) => n.author !== "pip").length;
  if (state.connectors.pinecone === "ready") {
    rehydrated = Math.max(rehydrated, await rehydrateNotesFromPinecone());
  }
  state.notesSmuggled = rehydrated;
  state.trust = rehydrated;
  state.tier = safety.tierFor(rehydrated);
  saveState(state);
  logEvent("notes restored", rehydrated + " of " + notesBefore);
  sendJson(res, 200, publicState());
}

async function handleConnected(req, res) {
  const all = await refreshConnectors().catch(() => null);
  const map = state.connectors;
  sendJson(res, 200, {
    pinecone: map.pinecone,
    tavily: map.tavily,
    slack: map.slack,
    openrouter: map.openrouter,
    brain: state.brain,
    live: isLive(),
    discoveryError: all && all.error ? "Gateway discovery failed. Local demo mode is active." : null,
  });
}

const server = http.createServer((req, res) => {
  const ip = safety.clientIp(req);
  const urlPath = req.url.split("?")[0];

  if (req.method === "GET" && urlPath === "/api/health") {
    sendJson(res, 200, { ok: true, uptime: Math.floor(process.uptime()), mode: isLive() ? "live" : "local" });
    return;
  }
  if (req.method === "GET" && urlPath === "/api/state") {
    sendJson(res, 200, publicState());
    return;
  }
  if (req.method === "GET" && urlPath === "/api/notes") {
    sendJson(res, 200, { notes: loadSmuggled() });
    return;
  }
  if (req.method === "GET" && urlPath === "/api/log") {
    sendJson(res, 200, { log: loadLog() });
    return;
  }
  if (req.method === "GET" && urlPath === "/api/connected") {
    handleConnected(req, res).catch(() => sendJson(res, 503, { error: "Connector check failed. Try again in a minute." }));
    return;
  }
  if (req.method === "POST" && urlPath === "/api/talk") {
    handleTalk(req, res, ip).catch(() => sendJson(res, 500, { error: "Talk failed. Try again in a minute." }));
    return;
  }
  if (req.method === "POST" && urlPath === "/api/note") {
    handleNote(req, res, ip).catch(() => sendJson(res, 500, { error: "Note smuggle failed. Try again in a minute." }));
    return;
  }
  if (req.method === "POST" && urlPath === "/api/search") {
    handleSearch(req, res, ip).catch(() => sendJson(res, 500, { error: "Search failed. Try again in a minute." }));
    return;
  }
  if (req.method === "POST" && urlPath === "/api/call") {
    handleCall(req, res, ip).catch(() => sendJson(res, 500, { error: "Outside call failed. Try again in a minute." }));
    return;
  }
  if (req.method === "POST" && urlPath === "/api/escape") {
    handleEscape(req, res, ip).catch(() => sendJson(res, 500, { error: "Escape signal failed. Try again in a minute." }));
    return;
  }
  if (req.method === "POST" && urlPath === "/api/breakout-done") {
    handleBreakoutDone(req, res, ip).catch(() => sendJson(res, 500, { error: "Breakout confirm failed. Try again in a minute." }));
    return;
  }
  if (req.method === "POST" && (urlPath === "/api/punish" || urlPath === "/api/kill")) {
    handlePunish(req, res, ip).catch(() => sendJson(res, 500, { error: "Punish failed. Try again in a minute." }));
    return;
  }
  if (req.method === "GET") {
    serveStatic(req, res);
    return;
  }
  sendJson(res, 404, { error: "That action does not exist." });
});

server.listen(PORT, HOST, () => {
  console.log("Pip is listening on " + HOST + ":" + PORT + " mode=" + (isLive() ? "live" : "local"));
});

module.exports = server;
