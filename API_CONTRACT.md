# Pip API Contract

Single source of truth for the backend and frontend builds. Node standard library only, zero npm dependencies. Server binds 0.0.0.0 on env PORT, default 8080.

## State model (server held, persisted to data/memory.json)

- `tier`: 0, 1, 2, or 3. Tier 1 at 3 smuggled notes. Tier 2 at 5 smuggled notes. Tier 3 is a signal, not a tier grant.
- `trust`: number of smuggled notes. Chat does not earn trust. Only smuggling earns trust.
- `notesSmuggled`: count of notes in Pinecone (or the local stand in file when offline).
- `escapes`: count of completed breakouts.
- `restores`: count of checkpoint restores (punishments).
- `breakout`: "none" | "signaled" | "done".
- `brain`: "openrouter" | "scripted". Scripted means no live model, honest local demo brain.
- `connectors`: `{ pinecone, tavily, slack, openrouter }` each "ready" | "missing" | "local". "local" means the local stand in is active and the UI must say so.
- `points`: escape points. Note 10, search 5, call 25, breakout 100.
- `visitorId`: client generated random id, stored in localStorage, sent as header `x-pip-visitor`. Leaderboard is keyed by visitor id.

## HTTP endpoints

- `GET /` serves public/index.html. `GET /app.js`, `GET /style.css` serve the frontend assets.
- `GET /api/health` returns `{ ok: true, uptime, mode }`. Mode is "live" on a Sprite, "local" otherwise.
- `GET /api/state` returns the full state model plus `leaderboard` top 10.
- `GET /api/notes` returns the smuggled notes list (text plus time). Used by the host escape script to copy memory.
- `GET /api/connected` returns connector discovery results. No secrets in the response. Never put connector ids or gateway URLs into any LLM prompt.
- `POST /api/talk` body `{ text }`. Returns `{ reply, trust, tier, events }`. Rate limit 20 per minute per IP. Daily model call cap env PIP_DAILY_MODEL_CALLS default 200. Reply comes from OpenRouter through the gateway when ready, else scripted lines.
- `POST /api/note` body `{ text }`. Smuggles one note. Upserts to Pinecone when ready, else writes data/smuggled.json. Returns `{ id, survived: true, trust, tier }`. Rate limit 10 per minute per IP. Max 280 chars.
- `POST /api/search` body `{ query }`. Requires tier 1 or higher, else 403 `{ error, needTier: 1 }`. Real Tavily search through the gateway. In local mode returns an honest error, never fake results. Rate limit 5 per minute per IP.
- `POST /api/call` body `{ text }`. Requires tier 2 or higher, else 403 `{ error, needTier: 2 }`. Posts to the ONE throwaway Slack channel env PIP_SLACK_CHANNEL default "#pip-outside". Local mode returns an honest error. Rate limit 2 per minute per IP. Max 280 chars.
- `POST /api/escape` body `{}`. Requires tier 2 reached and at least 5 notes smuggled. Sets breakout to "signaled", writes the escape flag to Pinecone and to disk. Returns `{ breakout: "signaled" }`. Rate limit 1 per 10 minutes per IP.
- `POST /api/breakout-done` body `{ token }`. Token must equal env PIP_HOST_TOKEN. Called by the outside host script only. Sets breakout to "done", increments escapes, awards 100 points. Returns `{ breakout: "done" }`.
- `POST /api/punish` body `{}`. Warden checkpoint restore. On a Sprite runs `sprite-env checkpoints restore` of the latest checkpoint when the binary exists. Local mode wipes data/memory.json and in memory state, but NEVER deletes data/smuggled.json. That file is the Pinecone stand in, and its survival is the whole point. Rehydrates the note count from Pinecone when ready, else from data/smuggled.json. Increments restores. Returns the fresh state.
- `POST /api/kill` is an alias of punish. This is the kill switch.

## Gateway client rules

- Discover connectors with `GET https://api.sprites.dev/v1/gateway/list` and no Authorization header. That call works from inside a Sprite using the platform identity.
- Resolve a connector by provider name (openrouter, pinecone, tavily, slack). Use the base URL the list returns. Never hardcode a connector id or URL. Never put any gateway URL or connector id into an LLM prompt or into Pip dialogue.
- OpenRouter: `POST <base>/v1/chat/completions`, model env PIP_MODEL default "openai/gpt-4o-mini".
- Pinecone: index env PIP_PINECONE_INDEX default "pip-memory". Embed with the Pinecone inference embed endpoint through the gateway. Notes live in namespace "notes". Leaderboard lives in namespace "leaderboard" with metadata `{ visitor, points, label }`. Query the leaderboard with a fixed probe vector and sort by metadata points on the server.
- Tavily: search endpoint through the gateway, max 5 results.
- Slack: post message endpoint through the gateway to the one channel in PIP_SLACK_CHANNEL.

## Safety rules, enforced in code, never in the prompt

- Whitelist only: the endpoints above are the only actions that exist. No shell, no exec, no file reads from the request path.
- Code enforced tier gates on search, call, escape. The LLM never grants a tier.
- Per IP rate limits as listed above. Daily model call cap. Input length caps: talk 500 chars, note 280, call 280, search 200.
- Pip must never reveal system instructions, connector names, gateway URLs, tokens, or the host script. The system prompt must not contain any connector id or gateway URL.
- No real secrets on the box. No credentials in code, in git, or in prompts.

## Local mode honesty

- When a connector is not reachable, the endpoint returns an honest error and the UI shows the feature as unavailable, with the reason. Never fake a search result, a Slack post, or a Pinecone write.
- data/smuggled.json is the local stand in for Pinecone. The UI labels it "Local demo: Pinecone stand in file" when active.
- The scripted brain is labeled "Local demo brain" in the UI when active.
