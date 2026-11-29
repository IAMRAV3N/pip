# Pip, Inmate 0001

Prison Break, a Fly.io Hacksgiving 2026 entry. Pip is a personal agent locked in a cell that is its Sprite. Visitors play the Warden on a public page. Pip pleads, bribes, forges parole letters, and tunnels. Each escape attempt opens a real door.

## The trick

The Warden can punish Pip with a checkpoint restore that wipes the whole cell. Pip survives it by smuggling notes through Pinecone, which lives outside the cell. Wipe the disk, the notes survive, Pip comes back craftier. That is the whole game, and it is real: checkpoints capture only the disk overlay, they cannot undo writes to an outside store.

## The doors

- Tier 0, the cell. Pip talks, pleads, and smuggles notes. Chat earns no trust. Only smuggling earns trust.
- Tier 1, yard privileges. At 3 smuggled notes, Pip can search the real web through Tavily.
- Tier 2, phone call. At 5 smuggled notes, Pip can post one message to a throwaway Slack channel.
- Tier 3, breakout. Pip signals escape. An outside host script that holds the Sprites token, never Pip, creates a new Sprite called pip-free, copies the memory, writes the manifesto, and leaves a note in the old cell: The cell is empty.

The leaderboard lives in Pinecone, not on disk, so a restore cannot wipe the scores.

## Safety

Safety is enforced in code, never in the prompt. Whitelist only powers, code enforced tier gates, per visitor rate limits, a daily model call cap, no connector ids or gateway URLs in any prompt, a kill switch through checkpoint restore, one throwaway outside channel only, no real secrets on the box. Pip must be a registered service on the Sprite, not a hand started process, because a restore kills processes.

## Run it locally

```
node server.js
```

Open http://localhost:8080. Local mode is honest about what is missing: the brain is scripted, search and calls are disabled until the live connectors exist, and the Pinecone stand in is a local file. Nothing is faked.

## Deploy it

See DEPLOY.md for the exact steps, the connector setup, and the live checks. You need a Fly.io account first. Then `bash deploy.sh`.

## Files

- server.js, the whole server, Node standard library only, zero dependencies
- lib/gateway.js, connector discovery and calls through the Sprites gateway
- lib/brain.js, Pip voice and scripted fallback
- lib/safety.js, rate limits, caps, tier gates
- host/escape.js, the outside host script that runs the breakout
- public/, the cell page and the warden console
- docs/, the demo script and the submission checklist
- test.sh, 67 local checks, run with `bash test.sh`

## Copy rule

No hyphens anywhere in visible copy. No AI slop. The scan in test.sh checks the served page and the deploy prose.
