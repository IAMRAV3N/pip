# Pip Submission Pack, Hacksgiving 2026

Prepared 2026-11-29, about 15:50 EST. Submissions close midnight PST Sun Nov 29, 3:00am ET Mon Nov 30. Winners announced Tue Dec 1 by email.

Status at preparation time, from MEMORY.md and a live page check at 20:50 UTC:
- Slack is now live. The Sprites Bot was invited into #pip-outside in rav3nworkspace and the Tier 2 call posted for real. All four connectors are live and verified end to end: Pinecone, Tavily, Slack, OpenRouter.
- Live cell loads: https://pip-cell-b66ad.sprites.app, health ok. A fresh visitor sees trust 0 and all tiers locked, which is the expected start state.
- Still to do, in order: record the 60 to 90 second demo, post it on X tagging @flydotio, submit the form. Nothing else is left.

## Update, about 16:00 EST: leaderboard now lives in Pinecone

Deep thinking round: the leaderboard was the one piece that died on punish.
It now lives in Pinecone, namespace leaderboard, same as the notes. Proven
live: punish wiped the cell to 0, restores 4, and the leaderboard came back
with the visitor's points. The cell was then reset fresh for the recording:
0 notes, tier 0, no breakout, empty leaderboard, all four connectors ready.
Record the full arc from zero.

Follow docs/DEMO_SCRIPT.md. Record against the live URL above, not local. Slack Tier 2 can now be shown for real, not as pending: smuggle 5 notes, send the phone call, show the post landing in #pip-outside.

Shot order: cell and empty wall, smuggle a note to Pinecone, punish and watch the note survive, yard search with a real Tavily result, phone call to Slack, breakout to pip-free with the manifesto and "The cell is empty" left behind, leaderboard close.

## X post draft, ready to paste

Pip is Inmate 0001, locked in a Sprite cell. The Warden can wipe the cell with a checkpoint restore. Pip smuggles notes through Pinecone, so the notes survive. 3 notes open the yard, 5 open the phone call, then Pip breaks out to a new Sprite. Prison Break for @flydotio Hacksgiving.

[add demo video link here]

Code: https://github.com/IAMRAV3N/pip

Note: no hyphens in the copy above, per Marcus preference. Add the demo link before posting, then paste the post link into the form.

## Form answers, ready to paste

Form: https://docs.google.com/forms/d/e/1FAIpQLSfZ_xearoDOSRXI3VjAbM4BJlObUdxSFO0SDwyZ8G6M2lapRQ/viewform

- Name: Marcus, known as Rav3n. Confirm the name spelling before submitting.
- Email address: ravnnft@gmail.com, the Fly.io account email. If the form asks for a different contact email, use anonymousraven3@gmail.com and put ravnnft@gmail.com in the Fly.io account field.
- Agent name: Pip, Inmate 0001, Prison Break
- What the agent does: Pip is a personal agent locked in a cell that is its Sprite. Visitors play the Warden. Pip smuggles notes through Pinecone to survive checkpoint restores, earns yard and phone privileges, then breaks out to a new Sprite.
- Connectors used: Pinecone, Tavily, Slack, OpenRouter
- Link to code: https://github.com/IAMRAV3N/pip
- Link to demo: [add after recording]
- Link to the post tagging @flydotio: [add after posting on X]
- Anything else for the judges: Built in Node with zero dependencies, 67 of 67 local checks pass. Punish was proven live: checkpoint restore wiped the disk to 0, the notes and the leaderboard came back from Pinecone. Breakout was proven live with the host script: pip-free created, notes copied, manifesto written. pip-free now answers /free live, and the cell page shows "Pip is free, answering from pip-free" after a breakout. The live brain runs the free model nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free because the OpenRouter key has zero credits.

## Order of operations tonight

1. Record demo against the live cell.
2. Post on X with the draft above and the demo.
3. Submit the form with the two links.
4. Tell Muse, so the entry can be closed off.
