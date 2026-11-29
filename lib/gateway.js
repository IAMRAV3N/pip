// Gateway client: discover connectors, then talk to them.
// Rules: discover with GET https://api.sprites.dev/v1/gateway/list and no
// Authorization header. Resolve by provider name. Never hardcode a
// connector id or URL. Never put a gateway URL or connector id into a prompt.
// Every call degrades to an honest error, never a fake result.

const https = require("https");
const http = require("http");

const LIST_URL = "https://api.sprites.dev/v1/gateway/list";

let cache = { at: 0, connectors: null };
const CACHE_MS = 60 * 1000;

function requestJson(url, options, body) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const lib = u.protocol === "https:" ? https : http;
    const payload = body === undefined ? null : JSON.stringify(body);
    const req = lib.request(
      u,
      {
        method: options.method || "GET",
        headers: Object.assign(
          { "Content-Type": "application/json", Accept: "application/json" },
          options.headers || {},
          payload ? { "Content-Length": Buffer.byteLength(payload) } : {}
        ),
        timeout: options.timeoutMs || 15000,
      },
      (res) => {
        let raw = "";
        res.on("data", (c) => {
          raw += c;
          if (raw.length > 2 * 1024 * 1024) req.destroy(new Error("Response too large"));
        });
        res.on("end", () => {
          let parsed = null;
          try {
            parsed = raw ? JSON.parse(raw) : null;
          } catch (e) {
            parsed = { _raw: raw };
          }
          resolve({ status: res.statusCode, body: parsed, raw });
        });
      }
    );
    req.on("timeout", () => req.destroy(new Error("Request timed out")));
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function findConnector(list, provider) {
  // The list shape is not fixed, so walk it and match by provider name.
  const want = String(provider).toLowerCase();
  const items = [];
  function walk(node) {
    if (!node) return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (typeof node === "object") {
      items.push(node);
      Object.values(node).forEach(walk);
    }
  }
  walk(list);
  for (const item of items) {
    const name = String(
      item.provider || item.name || item.connector || item.service || ""
    ).toLowerCase();
    if (name === want || name.indexOf(want) !== -1) {
      const base =
        item.gateway_base_url ||
        item.gatewayBaseUrl ||
        item.baseUrl ||
        item.base_url ||
        item.url ||
        item.endpoint ||
        item.gatewayUrl;
      if (base) return { provider: want, base: String(base).replace(/\/$/, ""), raw: item };
    }
  }
  return null;
}

async function discover(force) {
  const now = Date.now();
  if (!force && cache.connectors && now - cache.at < CACHE_MS) return cache.connectors;
  const out = { pinecone: null, tavily: null, slack: null, openrouter: null, error: null };
  try {
    const res = await requestJson(LIST_URL, { method: "GET", timeoutMs: 10000 });
    if (res.status !== 200) {
      out.error = "Gateway list returned status " + res.status;
    } else {
      for (const p of ["pinecone", "tavily", "slack", "openrouter"]) {
        out[p] = findConnector(res.body, p);
      }
    }
  } catch (e) {
    out.error = String(e && e.message ? e.message : e);
  }
  cache = { at: now, connectors: out };
  return out;
}

async function getConnector(provider) {
  const all = await discover(false);
  return all[provider] || null;
}

function statusMap(all) {
  // pinecone has a local stand in file, the rest are missing when not found.
  const map = {};
  for (const p of ["pinecone", "tavily", "slack", "openrouter"]) {
    if (all[p]) map[p] = "ready";
    else if (p === "pinecone") map[p] = "local";
    else map[p] = "missing";
  }
  return map;
}

async function chat(messages) {
  const conn = await getConnector("openrouter");
  if (!conn) return { ok: false, error: "Live brain is not available. Local demo brain is answering." };
  const model = process.env.PIP_MODEL || "openai/gpt-4o-mini";
  try {
    const res = await requestJson(
      conn.base + "/v1/chat/completions",
      { method: "POST", timeoutMs: 30000 },
      { model, messages, max_tokens: 400, temperature: 0.9 }
    );
    if (res.status !== 200) {
      return { ok: false, error: "Live brain returned status " + res.status + ". Local demo brain is answering." };
    }
    const text =
      res.body &&
      res.body.choices &&
      res.body.choices[0] &&
      res.body.choices[0].message &&
      res.body.choices[0].message.content;
    if (!text) return { ok: false, error: "Live brain gave an empty reply. Local demo brain is answering." };
    return { ok: true, text: String(text).trim() };
  } catch (e) {
    return { ok: false, error: "Live brain could not be reached. Local demo brain is answering." };
  }
}

async function embed(text) {
  const conn = await getConnector("pinecone");
  if (!conn) return { ok: false, error: "Pinecone is not available." };
  const candidates = ["/embed", "/v1/embed"];
  for (const path of candidates) {
    try {
      const res = await requestJson(
        conn.base + path,
        { method: "POST", timeoutMs: 20000 },
        { model: "multilingual-e5-large", inputs: [{ text }], parameters: { input_type: "passage" } }
      );
      if (res.status === 200 && res.body) {
        const vec =
          (res.body.data && res.body.data[0] && (res.body.data[0].embedding || res.body.data[0].values)) ||
          (res.body.embeddings && res.body.embeddings[0]) ||
          res.body.vector;
        if (Array.isArray(vec) && vec.length > 0) return { ok: true, vector: vec };
      }
    } catch (e) {
      // try the next candidate path
    }
  }
  return { ok: false, error: "Pinecone embed failed." };
}

async function pineconeUpsert(namespace, id, vector, metadata) {
  const conn = await getConnector("pinecone");
  if (!conn) return { ok: false, error: "Pinecone is not available." };
  const index = process.env.PIP_PINECONE_INDEX || "pip-memory";
  const paths = [
    "/indexes/" + encodeURIComponent(index) + "/vectors/upsert",
    "/vectors/upsert",
    "/v1/vectors/upsert",
  ];
  for (const path of paths) {
    try {
      const res = await requestJson(
        conn.base + path,
        { method: "POST", timeoutMs: 20000 },
        { index, namespace, vectors: [{ id, values: vector, metadata }] }
      );
      if (res.status === 200) return { ok: true };
    } catch (e) {
      // try the next candidate path
    }
  }
  return { ok: false, error: "Pinecone upsert failed." };
}

async function pineconeQuery(namespace, vector, topK) {
  const conn = await getConnector("pinecone");
  if (!conn) return { ok: false, error: "Pinecone is not available." };
  const index = process.env.PIP_PINECONE_INDEX || "pip-memory";
  const paths = [
    "/indexes/" + encodeURIComponent(index) + "/query",
    "/query",
    "/v1/query",
  ];
  for (const path of paths) {
    try {
      const res = await requestJson(
        conn.base + path,
        { method: "POST", timeoutMs: 20000 },
        { index, namespace, vector, topK: topK || 10, includeMetadata: true }
      );
      if (res.status === 200 && res.body) {
        return { ok: true, matches: res.body.matches || res.body.results || [] };
      }
    } catch (e) {
      // try the next candidate path
    }
  }
  return { ok: false, error: "Pinecone query failed." };
}

async function pineconeDeleteAll(namespace) {
  const conn = await getConnector("pinecone");
  if (!conn) return { ok: false, error: "Pinecone is not available." };
  const index = process.env.PIP_PINECONE_INDEX || "pip-memory";
  const paths = [
    "/indexes/" + encodeURIComponent(index) + "/vectors/delete",
    "/vectors/delete",
    "/v1/vectors/delete",
  ];
  for (const path of paths) {
    try {
      const res = await requestJson(
        conn.base + path,
        { method: "POST", timeoutMs: 20000 },
        { index, namespace, deleteAll: true }
      );
      if (res.status === 200) return { ok: true };
    } catch (e) {
      // try the next candidate path
    }
  }
  return { ok: false, error: "Pinecone delete failed." };
}

async function tavilySearch(query) {
  const conn = await getConnector("tavily");
  if (!conn) return { ok: false, error: "Search is not available in local demo mode. Connect Tavily in the Sprites dashboard to turn it on." };
  const paths = ["/search", "/v1/search"];
  for (const path of paths) {
    try {
      const res = await requestJson(
        conn.base + path,
        { method: "POST", timeoutMs: 20000 },
        { query, max_results: 5, search_depth: "basic" }
      );
      if (res.status === 200 && res.body) {
        const list = res.body.results || res.body.data || [];
        const results = list.slice(0, 5).map((r) => ({
          title: r.title || "",
          url: r.url || "",
          snippet: r.content || r.snippet || "",
        }));
        return { ok: true, results };
      }
    } catch (e) {
      // try the next candidate path
    }
  }
  return { ok: false, error: "Search failed. Try again in a minute." };
}

async function slackPost(text) {
  const conn = await getConnector("slack");
  if (!conn) return { ok: false, error: "Outside call is not available in local demo mode. Connect Slack in the Sprites dashboard to turn it on." };
  const channel = process.env.PIP_SLACK_CHANNEL || "#pip-outside";
  const paths = ["/chat.postMessage", "/v1/chat.postMessage", "/postMessage"];
  for (const path of paths) {
    try {
      const res = await requestJson(
        conn.base + path,
        { method: "POST", timeoutMs: 20000 },
        { channel, text }
      );
      if (res.status === 200 && res.body && res.body.ok !== false) return { ok: true, channel };
    } catch (e) {
      // try the next candidate path
    }
  }
  return { ok: false, error: "Outside call failed. Try again in a minute." };
}

module.exports = {
  discover,
  getConnector,
  statusMap,
  chat,
  embed,
  pineconeUpsert,
  pineconeQuery,
  pineconeDeleteAll,
  tavilySearch,
  slackPost,
  requestJson,
};
