# Pip Submission Checklist, Hacksgiving 2026

Submissions close midnight PST Sun Nov 29, 2026, which is 3:00am ET Mon Nov 30. Winners announced Tue Dec 1 by email. One entry per developer.

## What the form needs

- [ ] Code link: public GitHub repo with the Pip source. Repo does not exist yet. Marcus must create it under IAMRAV3N and push, or give the go ahead for the push. Do not use any other account.
- [ ] Demo link: demo video, 60 to 90 seconds, following docs/DEMO_SCRIPT.md. Record against the live Sprite URL once deployed. If the account is not ready, record the local demo and label it local demo in the first frame.
- [ ] Short description: "Pip, Inmate 0001, is a personal agent locked in a cell that is its Sprite. Visitors play the Warden. Pip smuggles notes through Pinecone to survive checkpoint restores, earns yard and phone privileges, then breaks out to a new Sprite. Built for Hacksgiving."
- [ ] X post tagging @flydotio, with the demo video or a link to it. X can also be Bluesky, LinkedIn, or Reddit. Post before the form, then paste the post link in the form if it asks for it.

## What must be true before submitting

- [ ] Fly.io account exists and flyctl is logged in. Status right now: no access token in this environment. Marcus must sign up or sign in. The agent cannot do this for him.
- [ ] Sprite pip-cell created, service pip registered with sprite-env, URL public, health endpoint green.
- [ ] Connectors attached in the Sprites dashboard with access policy name prefix pip: Pinecone index pip-memory, Tavily, Slack throwaway channel, OpenRouter.
- [ ] Live test on the Sprite URL: talk works, smuggle a note, punish and watch the note survive, search works at Tier 1, call works at Tier 2, escape signal works and the host script completes the breakout.
- [ ] No hyphens in any visible copy. Scan index.html, app.js strings, README, and the demo script before submitting.
- [ ] No secrets in the repo. No tokens, no keys, no connector ids, no gateway URLs in code or docs.

## Blockers right now

- Fly.io account: UNKNOWN. Marcus has not confirmed whether he has one. This blocks deploy, the live test, and the real demo video.
- GitHub repo: not created yet. This blocks the code link.
- X post: not posted yet. Needs the demo video first.
