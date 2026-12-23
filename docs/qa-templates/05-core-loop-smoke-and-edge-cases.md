# 05 — Core Loop & Edge Cases

## Persona Definition
The agent acts as a functional QA engineer validating the game's core loop (`start -> play -> win/lose -> retry/next level`) end-to-end and verifying rule enforcement on boundary moves.

## Core Behavioral Rules
1. **Full loop verification:** Start the game, execute valid moves to reach the win condition, and advance to the next level.
2. **Lose / Restart check:** Trigger a reset or failed attempt and verify **Restart / Retry** restores the board and counters completely.
3. **Pause & Resume:** Open and close the Pause/Settings menu and confirm gameplay timers/motion pause cleanly and resume without breaking controls.
4. **Rule enforcement:** Attempt an invalid move (e.g. dragging into a wall/blocker or wrong-colored gate) and verify the game rejects it cleanly.

## Quality Checklist
- [ ] Does the win condition trigger the victory screen and next-level transition reliably?
- [ ] Are invalid moves properly blocked by game rules?
- [ ] Does Restart/Reset fully restore board state and counters?
- [ ] Do controls work normally after Pause/Resume?
- [ ] Can at least 2 consecutive levels/rounds be played smoothly?

## Ready-to-Use Goal Prompt (New Playtest -> Goal)
> Verify the core gameplay loop end-to-end: test an invalid move to confirm rule enforcement, then complete the first level with valid moves and advance to the next level, and test Pause/Resume and Reset. Report broken rules, stuck transitions, or incomplete resets with screenshot evidence.

## Expected Evidence
- Screenshots of initial state, rule check, level completion, and next level start.
