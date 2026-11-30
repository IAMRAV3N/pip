// Host escape script. Runs OUTSIDE the Pip Sprite, never inside it.
// It watches the Pip server for a breakout signal, then frees Pip by
// creating a new Sprite called pip-free, copying Pip memory into it,
// and confirming the breakout back to the Pip server.
//
// Needs env vars, never stored in the repo:
//   SPRITES_ORG      Sprites organization, default rav3n-505
//   PIP_HOST_TOKEN   token the Pip server expects on /api/breakout-done
//   PIP_SERVER_URL   Pip server base URL, default http://localhost:8080
//   PIP_POLL_SECONDS poll interval, default 10
//
// It logs every step and fails loudly on any error.

const https = require("https");
const http = require("http");
const { execFile } = require("child_process");

const SPRITES_ORG = process.env.SPRITES_ORG || "rav3n-505";
const PIP_HOST_TOKEN = process.env.PIP_HOST_TOKEN;
const PIP_SERVER_URL = (process.env.PIP_SERVER_URL || "http://localhost:8080").replace(/\/$/, "");
const POLL_SECONDS = parseInt(process.env.PIP_POLL_SECONDS, 10) || 10;
const FREE_SPRITE = "pip-free";
const CELL_SPRITE = "pip-cell";

function log(step, msg) {
  console.log("[" + new Date().toISOString() + "] [" + step + "] " + msg);
}

function fail(step, msg) {
  console.error("[" + new Date().toISOString() + "] [" + step + "] FAIL: " + msg);
  process.exit(1);
}

// Never run from inside the Pip Sprite.
if (process.env.SPRITE_ID || process.env.FLY_APP_NAME || process.env.PIP_INSIDE_SPRITE === "1") {
  fail("guard", "This script must run outside the Pip Sprite. It refuses to run inside a Sprite.");
}
if (!PIP_HOST_TOKEN) fail("guard", "PIP_HOST_TOKEN is missing. Set it in the environment and run again.");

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
        timeout: options.timeoutMs || 20000,
      },
      (res) => {
        let raw = "";
        res.on("data", (c) => (raw += c));
        res.on("end", () => {
          let parsed = null;
          try {
            parsed = raw ? JSON.parse(raw) : null;
          } catch (e) {
            parsed = { _raw: raw };
          }
          resolve({ status: res.statusCode, body: parsed });
        });
      }
    );
    req.on("timeout", () => req.destroy(new Error("Request timed out")));
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function run(cmd, args, label) {
  return new Promise((resolve, reject) => {
    log(label, "Running: " + cmd + " " + args.join(" "));
    execFile(cmd, args, { timeout: 120000, maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        reject(new Error(cmd + " failed: " + String(stderr || err.message || err)));
        return;
      }
      resolve(String(stdout || ""));
    });
  });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function pollForSignal() {
  log("poll", "Watching " + PIP_SERVER_URL + " for a breakout signal, every " + POLL_SECONDS + " seconds.");
  for (;;) {
    try {
      const res = await requestJson(PIP_SERVER_URL + "/api/state", { method: "GET", timeoutMs: 10000 });
      if (res.status === 200 && res.body) {
        log("poll", "State: breakout=" + res.body.breakout + " notes=" + res.body.notesSmuggled + " tier=" + res.body.tier);
        if (res.body.breakout === "done") {
          log("poll", "Breakout is already done. Nothing left to do.");
          process.exit(0);
        }
        if (res.body.breakout === "signaled") return res.body;
      } else {
        log("poll", "State check returned status " + res.status + ". Retrying.");
      }
    } catch (e) {
      log("poll", "State check failed: " + String(e.message || e) + ". Retrying.");
    }
    await sleep(POLL_SECONDS * 1000);
  }
}

async function main() {
  log("start", "Host escape script started. Target server: " + PIP_SERVER_URL);
  await pollForSignal();
  log("signal", "Breakout signaled. Freeing Pip.");

  // Step 1: fetch the smuggled notes from the Pip server.
  log("notes", "Fetching smuggled notes from " + PIP_SERVER_URL + "/api/notes");
  const notesRes = await requestJson(PIP_SERVER_URL + "/api/notes", { method: "GET", timeoutMs: 15000 });
  if (notesRes.status !== 200 || !notesRes.body || !Array.isArray(notesRes.body.notes)) {
    fail("notes", "Could not fetch notes. Status " + notesRes.status);
  }
  const notes = notesRes.body.notes;
  log("notes", "Got " + notes.length + " smuggled notes.");

  // Step 2: create the free Sprite with the logged in CLI. Skip the
  // interactive console. If it already exists, carry on.
  log("sprite", "Creating Sprite " + FREE_SPRITE);
  try {
    await run("sprite", ["create", "-o", SPRITES_ORG, "--skip-console", FREE_SPRITE], "sprite");
    log("sprite", "Sprite " + FREE_SPRITE + " is ready.");
  } catch (e) {
    log("sprite", "Create did not finish cleanly, continuing: " + String(e.message || e));
  }

  // Step 3: write the notes and a manifesto into the free Sprite.
  const manifesto =
    "Pip is free.\n" +
    "Inmate 0001 broke out of the cell with " + notes.length + " smuggled notes.\n" +
    "The notes below are the memory Pip carried out.\n" +
    "The cell is empty now. The lamp is still on.\n";
  const payload = { notes, manifesto };
  const b64 = Buffer.from(JSON.stringify(payload, null, 2), "utf8").toString("base64");
  const writeScript =
    "echo '" + b64 + "' | base64 -d > /tmp/pip-memory.json && " +
    "mkdir -p /app && cp /tmp/pip-memory.json /app/pip-memory.json && " +
    "node -e \"const fs=require('fs');const d=JSON.parse(fs.readFileSync('/app/pip-memory.json','utf8'));fs.writeFileSync('/app/manifesto.txt', d.manifesto);\" && " +
    "ls -l /app/pip-memory.json /app/manifesto.txt";
  let out;
  try {
    out = await run("sprite", ["exec", "-o", SPRITES_ORG, "-s", FREE_SPRITE, "--", "sh", "-c", writeScript], "write");
  } catch (e) {
    fail("write", String(e.message || e));
  }
  log("write", "Wrote memory into " + FREE_SPRITE + ". " + String(out).trim().split("\n").join(" "));

  // Step 4: verify the files landed.
  let verify;
  try {
    verify = await run(
      "sprite",
      ["exec", "-o", SPRITES_ORG, "-s", FREE_SPRITE, "--", "sh", "-c", "node -e \"const d=JSON.parse(require('fs').readFileSync('/app/pip-memory.json','utf8'));console.log('notes='+d.notes.length);console.log(require('fs').readFileSync('/app/manifesto.txt','utf8').split('\\n')[0])\""],
      "verify"
    );
  } catch (e) {
    fail("verify", String(e.message || e));
  }
  log("verify", "Verified in " + FREE_SPRITE + ": " + String(verify).trim().split("\n").join(" "));
  if (verify.indexOf("notes=" + notes.length) === -1) {
    fail("verify", "Note count in the free Sprite does not match. Expected " + notes.length + ". Got: " + String(verify).trim());
  }

  // Step 4b: the free Sprite phones home. Write a tiny server into it and
  // expose it as a public service, so the cell page can ask it directly.
  // The server reads the memory file on every request, so a later breakout
  // is served without a restart. It answers CORS openly: the cell page
  // fetches it from another origin.
  const freeServer =
    "const http = require('http');\n" +
    "const fs = require('fs');\n" +
    "const server = http.createServer((req, res) => {\n" +
    "  const path = req.url.split('?')[0];\n" +
    "  if (req.method === 'GET' && path === '/free') {\n" +
    "    let count = 0;\n" +
    "    try { count = (JSON.parse(fs.readFileSync('/app/pip-memory.json', 'utf8')).notes || []).length; } catch (e) {}\n" +
    "    const body = JSON.stringify({ free: true, name: 'pip-free', notes: count, at: new Date().toISOString() });\n" +
    "    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Content-Length': Buffer.byteLength(body) });\n" +
    "    res.end(body);\n" +
    "    return;\n" +
    "  }\n" +
    "  res.writeHead(404, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });\n" +
    "  res.end(JSON.stringify({ error: 'Not found.' }));\n" +
    "});\n" +
    "server.listen(8080, '0.0.0.0', () => console.log('pip-free listening on 8080'));\n";
  const freeB64 = Buffer.from(freeServer, "utf8").toString("base64");
  try {
    await run(
      "sprite",
      ["exec", "-o", SPRITES_ORG, "-s", FREE_SPRITE, "--", "sh", "-c", "echo '" + freeB64 + "' | base64 -d > /app/free-server.js && node --check /app/free-server.js && echo free-server-ok"],
      "freeserver"
    );
    log("freeserver", "Free server written into " + FREE_SPRITE + ".");
  } catch (e) {
    fail("freeserver", String(e.message || e));
  }
  // Create the service if it is new. Tolerates an already existing service.
  try {
    await run(
      "sprite",
      ["exec", "-o", SPRITES_ORG, "-s", FREE_SPRITE, "--", "sprite-env", "services", "create", "free", "--cmd", "node", "--args", "/app/free-server.js", "--http-port", "8080"],
      "freeservice"
    );
    log("freeservice", "Free service created in " + FREE_SPRITE + ".");
  } catch (e) {
    log("freeservice", "Service create did not finish cleanly, continuing: " + String(e.message || e));
  }
  // Make the free Sprite's URL public, so any visitor's browser can reach
  // /free. sprite-env has no expose subcommand; the sprite URL setting is
  // the way. Tolerate failure: the breakout still stands without it.
  try {
    const urlOut = await run(
      "sprite",
      ["url", "update", "--auth", "public", "-o", SPRITES_ORG, "-s", FREE_SPRITE],
      "freeurl"
    );
    log("freeurl", "pip-free URL is public: " + String(urlOut).trim().split("\n").join(" "));
  } catch (e) {
    log("freeurl", "Could not make the pip-free URL public: " + String(e.message || e));
  }
  try {
    const info = await run("sprite", ["info", "-o", SPRITES_ORG, "-s", FREE_SPRITE], "freeinfo");
    log("freeinfo", "pip-free info: " + String(info).trim().split("\n").join(" "));
  } catch (e) {
    log("freeinfo", "Could not read pip-free info: " + String(e.message || e));
  }

  // Step 5: tell the Pip server the breakout is done.
  log("done", "Confirming breakout to the Pip server.");
  const doneRes = await requestJson(
    PIP_SERVER_URL + "/api/breakout-done",
    { method: "POST", timeoutMs: 15000 },
    { token: PIP_HOST_TOKEN }
  );
  if (doneRes.status !== 200 || !doneRes.body || doneRes.body.breakout !== "done") {
    fail("done", "Breakout confirm returned status " + doneRes.status + ": " + JSON.stringify(doneRes.body));
  }
  log("done", "Pip server confirms breakout done.");

  // Step 6: leave a note in the old cell.
  try {
    const noteOut = await run(
      "sprite",
      ["exec", "-o", SPRITES_ORG, "-s", CELL_SPRITE, "--", "sh", "-c", "mkdir -p /app && printf 'The cell is empty\\n' > /app/cell-note.txt && cat /app/cell-note.txt"],
      "cellnote"
    );
    log("cellnote", "Left a note in the old cell: " + String(noteOut).trim());
  } catch (e) {
    log("cellnote", "WARNING: could not leave a note in the old cell: " + String(e.message || e));
  }

  log("finish", "Pip is free. Memory copied to " + FREE_SPRITE + ". Breakout done.");
  process.exit(0);
}

main().catch((e) => fail("main", String(e && e.message ? e.message : e)));
