// Reset Pip to a fresh cell. Run INSIDE the Sprite, never from the public
// page and never as a server endpoint. Clears the Pinecone namespaces so
// the boot rehydration finds nothing, then the caller deletes the local
// data files and restarts the service.
const gateway = require("./lib/gateway");

(async () => {
  for (const ns of ["notes", "leaderboard"]) {
    const r = await gateway.pineconeDeleteAll(ns);
    console.log(ns, r.ok ? "cleared" : "FAILED: " + (r.error || "unknown"));
    if (!r.ok) process.exitCode = 1;
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
