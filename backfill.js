// One off backfill: push every note in data/smuggled.json into Pinecone.
// Upsert by id is idempotent, so rerunning is safe. Run inside the Sprite
// so the gateway identity applies: node backfill.js
const fs = require("fs");
const path = require("path");
const gateway = require("./lib/gateway");

async function main() {
  const file = path.join(__dirname, "data", "smuggled.json");
  const notes = JSON.parse(fs.readFileSync(file, "utf8"));
  await gateway.discover(true);
  let done = 0;
  for (const n of notes) {
    const emb = await gateway.embed(n.text);
    if (!emb.ok) {
      console.log("embed failed " + n.id);
      continue;
    }
    const up = await gateway.pineconeUpsert("notes", n.id, emb.vector, { text: n.text, time: n.time });
    if (up.ok) done += 1;
    else console.log("upsert failed " + n.id);
  }
  console.log("backfilled " + done + " of " + notes.length);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
