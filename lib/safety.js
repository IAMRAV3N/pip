// Safety: rate limits, input caps, tier gates. Enforced in code.
// One job only: decide if a request is allowed. No shell, no exec here.

const LIMITS = {
  talk: { limit: 20, windowMs: 60 * 1000 },
  note: { limit: 10, windowMs: 60 * 1000 },
  search: { limit: 5, windowMs: 60 * 1000 },
  call: { limit: 2, windowMs: 60 * 1000 },
  escape: { limit: 1, windowMs: 10 * 60 * 1000 },
  punish: { limit: 5, windowMs: 60 * 1000 },
  breakoutDone: { limit: 10, windowMs: 60 * 1000 },
};

const MAX_LEN = { talk: 500, note: 280, call: 280, search: 200 };

// key -> array of timestamps (ms). Per visitor IP.
const buckets = new Map();

function checkRate(ip, action) {
  const rule = LIMITS[action];
  if (!rule) return { allowed: true };
  const now = Date.now();
  const key = ip + ":" + action;
  let times = buckets.get(key) || [];
  times = times.filter((t) => now - t < rule.windowMs);
  if (times.length >= rule.limit) {
    const oldest = times[0];
    const retryAfter = Math.ceil((rule.windowMs - (now - oldest)) / 1000);
    buckets.set(key, times);
    return { allowed: false, retryAfter };
  }
  times.push(now);
  buckets.set(key, times);
  return { allowed: true };
}

function checkLength(kind, text) {
  const max = MAX_LEN[kind];
  if (typeof text !== "string") return { ok: false, max };
  if (text.length === 0) return { ok: false, max, empty: true };
  if (text.length > max) return { ok: false, max, tooLong: true };
  return { ok: true, max };
}

function tierFor(notesSmuggled) {
  if (notesSmuggled >= 5) return 2;
  if (notesSmuggled >= 3) return 1;
  return 0;
}

function requireTier(state, need) {
  return state.tier >= need;
}

function dailyCap() {
  const raw = process.env.PIP_DAILY_MODEL_CALLS;
  const n = parseInt(raw, 10);
  if (Number.isFinite(n) && n > 0) return n;
  return 200;
}

// Daily model call counter. Kept in the state object so it survives restarts.
function modelCallsToday(state) {
  const today = new Date().toISOString().slice(0, 10);
  if (!state.modelCalls || state.modelCalls.date !== today) {
    state.modelCalls = { date: today, count: 0 };
  }
  return state.modelCalls.count;
}

function recordModelCall(state) {
  const today = new Date().toISOString().slice(0, 10);
  if (!state.modelCalls || state.modelCalls.date !== today) {
    state.modelCalls = { date: today, count: 0 };
  }
  state.modelCalls.count += 1;
  return state.modelCalls.count;
}

function modelCallAllowed(state) {
  return modelCallsToday(state) < dailyCap();
}

function clientIp(req) {
  const fwd = req.headers["x-forwarded-for"];
  if (typeof fwd === "string" && fwd.length > 0) return fwd.split(",")[0].trim();
  const sock = req.socket && req.socket.remoteAddress;
  return sock || "unknown";
}

module.exports = {
  LIMITS,
  MAX_LEN,
  checkRate,
  checkLength,
  tierFor,
  requireTier,
  dailyCap,
  modelCallsToday,
  recordModelCall,
  modelCallAllowed,
  clientIp,
};
