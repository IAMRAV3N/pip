# Deploy Pip

Pip is a Node server with zero dependencies. It runs on a Fly.io Sprite called `pip-cell`. This guide covers the deploy, the connectors, the env vars, the live checks, and what to do when a step fails.

## Before you start

You need a Fly.io account and `flyctl` logged in on the machine that runs the deploy. No account exists in this repo and no account is created by any script here. If `flyctl auth whoami` fails, sign up or sign in first, then come back.

You also need the Sprites dashboard open in a browser tab. Connector setup happens there, not in code.

## Deploy steps

1. From the project root, run `bash deploy.sh`. It checks the `flyctl` login, installs the sprite CLI if it is missing, creates the sprite `pip-cell`, uploads the project, registers the service, and makes the URL public.
2. If any CLI flag differs at deploy time, use the manual fallback at the end of `deploy.sh`. It lists each step by hand.
3. Set the env vars below in the dashboard service env form for the `pip` service.
4. Attach the connectors below in the Sprites dashboard.
5. Run the live checks below.

## Connector setup in the Sprites dashboard

Attach one connector per service. Give each access policy a name that starts with `pip` so the set is easy to find later.

1. Pinecone. Create an index named `pip-memory`. Attach it with a policy named `pip-pinecone`. Notes live in namespace `notes`. The leaderboard lives in namespace `leaderboard`.
2. Tavily. Attach it with a policy named `pip-tavily`. This powers the yard search at tier 1.
3. Slack. Attach it with a policy named `pip-slack`. Point it at one throwaway channel, the same channel named in `PIP_SLACK_CHANNEL`. This powers the phone call at tier 2.
4. OpenRouter. Attach it with a policy named `pip-openrouter`. This powers the live brain. Without it, Pip answers from the local demo brain and says so.

The server discovers connectors at startup with a gateway list call that needs no auth header. It resolves each one by provider name and never hardcodes a connector id or URL. If a connector is missing, the matching feature returns an honest error and the page says it is not available. Nothing is faked.

## Env vars

Set these on the `pip` service in the dashboard. None of them go in the repo.

| Var | Value | Notes |
| --- | --- | --- |
| `PORT` | `8080` | The server binds `0.0.0.0` on this port. |
| `PIP_MODEL` | `openai/gpt-4o-mini` | OpenRouter model for the live brain. |
| `PIP_PINECONE_INDEX` | `pip-memory` | Pinecone index for smuggled notes. |
| `PIP_SLACK_CHANNEL` | `#pip-outside` | The one throwaway Slack channel for outside calls. |
| `PIP_HOST_TOKEN` | pick a long random value | Shared secret for `/api/breakout-done`. Only the host escape script knows it. |
| `PIP_DAILY_MODEL_CALLS` | `200` | Daily cap on live model calls. |
| `PIP_LIVE` | `1` | Marks the service as live so health reports mode live. |

The host escape script runs on your own machine, never inside the Sprite. It needs two more env vars there, and nowhere else:

| Var | Value |
| --- | --- |
| `SPRITES_TOKEN` | Your Sprites bearer token. |
| `PIP_HOST_TOKEN` | The same value set on the `pip` service. |
| `PIP_SERVER_URL` | The public URL of the `pip` service. |

## Verify the live service

Run these against the public URL, with the real URL in place of the placeholder:

```bash
curl https://<public-url>/api/health
curl https://<public-url>/api/state
curl https://<public-url>/api/connected
```

Health should answer `ok` true and mode `live`. Connected should show `pinecone`, `tavily`, `slack`, and `openrouter` as ready, and brain as `openrouter`.

Then play the full loop in the browser:

1. Talk to Pip. A reply appears.
2. Smuggle 3 notes. Tier 1 opens and the yard search works with real results.
3. Smuggle 2 more notes. Tier 2 opens and the phone call posts to the throwaway channel.
4. Press Punish. The cell resets, the restores tally rises by 1, and the notes stay on the wall.
5. Press Signal breakout. The host script on your machine frees Pip, copies the memory into a new Sprite called `pip-free`, and leaves a note in the old cell that says The cell is empty.

## If a step fails

- `flyctl auth whoami` fails. Run `flyctl auth login` and finish the login in the browser, then run `deploy.sh` again.
- The sprite CLI is missing after install. Reopen the terminal so the install path loads, then run `which sprite`. If it is still missing, install it by hand from the Sprites dashboard docs.
- Sprite create fails with already exists. That is fine. Skip to the upload step.
- Upload fails. Use the manual fallback in `deploy.sh`. Check `sprite --help` for the upload command name on your CLI version.
- Service register fails. Try the alternate form in the manual fallback, or register the service in the dashboard service form with command `node server.js` and HTTP port `8080`.
- Health answers but mode is local. Set `PIP_LIVE` to `1` on the service and restart it.
- Connected shows a connector as missing. Open the Sprites dashboard, check the connector is attached to the `pip-cell` sprite, check the access policy name starts with `pip`, then restart the service so it discovers again.
- Search or call answers that it is not available in local demo mode. The matching connector is not attached or not ready. Fix the connector, restart the service, and try again.
- Punish wipes the notes on the live Sprite. That means Pinecone was not ready, so the notes only lived in the local stand in file. Attach Pinecone, smuggle a fresh note, then punish again and check the wall.
- The host script refuses to run. It refuses on purpose inside a Sprite. Run it on your own machine with `SPRITES_TOKEN` and `PIP_HOST_TOKEN` set in that terminal only.
- The host script fails at the Sprite create step. Check `SPRITES_TOKEN` is valid and has permission to create Sprites, then run it again. It polls until it sees the signal, so it is safe to restart.
