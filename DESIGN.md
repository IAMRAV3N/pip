# Pip Design Contract

Prison Break: Pip, Inmate 0001, a personal agent locked in a cell that is its Sprite. Visitors play the Warden on a public page.

## Mode

Experience first, Operate second. The visitor is inside the work: the cell is the page. The warden console is the tool they use.

## Visual world

A prison cell at night. Dark concrete, steel bars, one amber lamp, paper notes pinned to the wall, chalk tally marks. The bars are a real structural element drawn in CSS across the top of the cell view. The lamp is the single warm light source. Notes are paper cards pinned at slight angles. No decoration that is not part of the cell.

## Tokens

- Background concrete: #16181c
- Wall: #1e2126
- Steel: #4a515c
- Steel light: #8a93a0
- Amber lamp: #ffb454
- Amber dim: #8a5a1d
- Paper: #efe6cf
- Paper ink: #2a2419
- Warden red: #d0503c
- Yard green: #7ba05b
- Bars: #0c0d0f

## Type

- Display: system sans, weight 800, tight tracking, uppercase for headings only. The stencil voice is a deliberate world choice, not a default label.
- Body: system-ui, regular weight, sentence case.
- Data and scores: ui-monospace, tabular numbers. Monospace is for data only, never as decoration.

## Layout

- Full viewport cell. Left: the cell view with bars, Pip, the note wall. Right: the warden console with talk input, actions, tiers, leaderboard.
- Mobile: stacked, cell first, console below. No horizontal scroll.
- No card grid of icon plus heading plus text. No kicker or eyebrow above any heading. No gradient text. No glass or blur decoration. Full borders only, never a one sided bar. No hero metric template. Section numbers only where the sequence itself is the content, which is the tier list, so tiers may be numbered.
- Icons are drawn SVG, one stroke weight, no emoji, no unicode glyphs as icons.

## Motion

One authored moment: when breakout completes, the steel bars slide up and the lamp light widens. On punish, the lamp flickers once and the cell resets. Notes pin with a slight static rotation. No entrance animation on every section. Honor prefers reduced motion: bars appear open without sliding, lamp does not flicker.

## Copy rules, absolute

- No hyphens anywhere in visible copy. No em dashes. No en dashes. Write around them.
- No AI slop phrases. No delve, embark, tapestry, unlock, vibrant, ever evolving, in conclusion, it is important to note.
- Controls name their action. Errors name the problem and the fix.
- Watch list: say "enforced in code" not "code enforced". Say "per visitor" not "per IP". Say "local demo brain" and "Pinecone stand in file" when in local mode. "Checkpoint" is one word. "Throwaway" is one word. "Follow up" is two words. "Real time" is two words.
- Pip speaks in short plain sentences. Desperate, clever, funny. Never breaks character to explain the platform. Never mentions connectors, gateway, tokens, URLs, or the host script.

## States to cover

- Loading, empty note wall, tier locked, tier unlocked, search unavailable in local mode, call unavailable in local mode, punish confirm, breakout signaled, breakout done with the cell empty, error with a fix, keyboard focus visible on every control, reduced motion.

## Accessibility

- Semantic HTML: button for actions, label for every input, h1 once, aria live polite for Pip replies and toasts, aria labels on icon only buttons, visible focus rings, contrast 4.5 to 1 for body text, 3 to 1 for large text, touch targets at least 44px, no outline none without a focus replacement, never transition all, transform and opacity only for animation.
