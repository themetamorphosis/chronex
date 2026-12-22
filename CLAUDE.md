# Rules for this project

A home replacement for TradingView, used for **manual backtesting** of EUR/USD and XAU/USD.
The person using it places every trade by hand while replaying old prices.

- `PLAN.md`: the steps, in order. `SPEC.md`: how everything must look and behave. SPEC.md wins if they disagree.
- `docs/reference/1-my-setup.png` is the user's real TradingView screen. That is the target.

## When asked to do a step

1. Read that step in PLAN.md and only the SPEC.md sections it lists.
2. Tell the user in 3 lines or fewer what you'll build. If something is unclear or the spec looks wrong, ask before writing code.
3. Build **only that step**. Not the next one, no extras, no "while I'm here".
4. Add tests for what the step built, then run `make verify`. All of it must pass, including every earlier step's tests. Report any
   "NOT CHECKED" line it prints. Never remove or loosen a test to make it pass.
5. Run the step's checks yourself. For anything visible, open the app in a browser at 1920x1080, take a screenshot, compare it with the
   reference picture and fix the differences.
6. Stop. Report what works, what doesn't and what you didn't check. Never say something works if you didn't see it work.
7. When the step is done and `make verify` passes with no error, commit it, merge it into `main` if it is on a branch, and push `main`.
   Don't wait to be asked. If anything fails, don't commit or push. The GitHub repository is public.

## Never

- Never build automatic strategies, strategy scripts, optimizers, live trading, multi-chart layouts or other symbols.
- Never invent a different design, color scheme or app name. Follow SPEC.md section 1.
- Never show a button that does nothing yet. Leave it out until its step.
- Never send the browser any price after the replay time (SPEC.md section 4).
- Never change `docs/golden.json` or a test's expected number to make a test pass. If you think one is wrong, stop and explain.
- Never delete or rewrite anything in `data/`. The history takes hours to download again.
- Never use TradingView's name, logo or icon files in the app. Draw simple outline icons.
- Never add a database server, Docker, a state library or a UI kit. The stack in SPEC.md section 2 is all that's needed.

## Working cheaply

- Don't start subagents. Don't reread files you already have. Show only the failing lines of test output.
- If the same problem survives two attempts, stop and tell the user what you know.
