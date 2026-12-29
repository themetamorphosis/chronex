# Prompts for running steps in parallel

One prompt per new session. For a pair, give each session its own worktree. Do the rounds in order, and go through "You check" in PLAN.md before accepting.

## Now: finish Step 5

Run this in the main folder, not a worktree, because the work is not committed yet.

```
Step 5 from PLAN.md is already written but not committed. Follow CLAUDE.md. Don't start over and don't build anything else.
Read the uncommitted changes, compare them with Step 5 and the SPEC sections it lists, run make verify, and check it in the browser at 1920x1080.
Fix only what is missing or broken in Step 5. Point out any uncommitted change that doesn't belong to Step 5.
Then stop and report. Don't commit until I say the step is accepted.
```

## Round 1

### Step 6 (Opus 5.6, high)


```
Do Step 6 from PLAN.md. Follow CLAUDE.md. Build only this step.

Before any code:
- Check that git log shows Step 5 committed. If not, stop and tell me.
- If this is a worktree and data/ or docs/reference/ is missing, copy them from the main folder (copy, never move or link):
  cp -r /home/metamorphosis/tv-home/data .
  cp -r /home/metamorphosis/tv-home/docs/reference docs/
  npm --prefix web ci

Add the tests, run make verify, run the step's checks yourself (screenshot at 1920x1080 for anything visible).
Then stop and report what works, what doesn't, what you didn't check, any NOT CHECKED line, and your branch name.
Don't commit until I say the step is accepted.
```

## Round 2

### Step 7 (Opus 5.6, medium)


```
Do Step 7 from PLAN.md. Follow CLAUDE.md. Build only this step.

Before any code:
- Check that git log shows Step 6 committed. If not, stop and tell me.
- If this is a worktree and data/ or docs/reference/ is missing, copy them from the main folder (copy, never move or link):
  cp -r /home/metamorphosis/tv-home/data .
  cp -r /home/metamorphosis/tv-home/docs/reference docs/
  npm --prefix web ci

Another session is building Step 9 at the same time, in its own worktree.
- Don't build or prepare anything for Step 9.
- In files you both may touch (App.tsx, style.css, api.ts, Makefile, server routes), add small separate blocks. No reformatting, renaming or moving of existing code.

Add the tests, run make verify, run the step's checks yourself (screenshot at 1920x1080 for anything visible).
Then stop and report what works, what doesn't, what you didn't check, any NOT CHECKED line, and your branch name.
Don't commit until I say the step is accepted.
```

### Step 9 (Opus 5.6, high)


```
Do Step 9 from PLAN.md. Follow CLAUDE.md. Build only this step.

Before any code:
- Check that git log shows Step 6 committed. If not, stop and tell me.
- If this is a worktree and data/ or docs/reference/ is missing, copy them from the main folder (copy, never move or link):
  cp -r /home/metamorphosis/tv-home/data .
  cp -r /home/metamorphosis/tv-home/docs/reference docs/
  npm --prefix web ci

Another session is building Step 7 at the same time, in its own worktree.
- Don't build or prepare anything for Step 7.
- In files you both may touch (App.tsx, style.css, api.ts, Makefile, server routes), add small separate blocks. No reformatting, renaming or moving of existing code.

Add the tests, run make verify, run the step's checks yourself (screenshot at 1920x1080 for anything visible).
Then stop and report what works, what doesn't, what you didn't check, any NOT CHECKED line, and your branch name.
Don't commit until I say the step is accepted.
```

## Round 3

### Step 8 (Sonnet, medium)


```
Do Step 8 from PLAN.md. Follow CLAUDE.md. Build only this step.

Before any code:
- Check that git log shows Steps 7 and 9 committed. If not, stop and tell me.
- If this is a worktree and data/ or docs/reference/ is missing, copy them from the main folder (copy, never move or link):
  cp -r /home/metamorphosis/tv-home/data .
  cp -r /home/metamorphosis/tv-home/docs/reference docs/
  npm --prefix web ci

Another session is building Step 12 at the same time, in its own worktree.
- Don't build or prepare anything for Step 12.
- In files you both may touch (App.tsx, style.css, api.ts, Makefile, server routes), add small separate blocks. No reformatting, renaming or moving of existing code.

Add the tests, run make verify, run the step's checks yourself (screenshot at 1920x1080 for anything visible).
Then stop and report what works, what doesn't, what you didn't check, any NOT CHECKED line, and your branch name.
Don't commit until I say the step is accepted.
```

### Step 12 (Opus 5.6, high)


```
Do Step 12 from PLAN.md. Follow CLAUDE.md. Build only this step.

Before any code:
- Check that git log shows Steps 7 and 9 committed. If not, stop and tell me.
- If this is a worktree and data/ or docs/reference/ is missing, copy them from the main folder (copy, never move or link):
  cp -r /home/metamorphosis/tv-home/data .
  cp -r /home/metamorphosis/tv-home/docs/reference docs/
  npm --prefix web ci

Another session is building Step 8 at the same time, in its own worktree.
- Don't build or prepare anything for Step 8.
- In files you both may touch (App.tsx, style.css, api.ts, Makefile, server routes), add small separate blocks. No reformatting, renaming or moving of existing code.

Add the tests, run make verify, run the step's checks yourself (screenshot at 1920x1080 for anything visible).
Then stop and report what works, what doesn't, what you didn't check, any NOT CHECKED line, and your branch name.
Don't commit until I say the step is accepted.
```

## Round 4

### Step 10 (Opus 5.6, medium)


```
Do Step 10 from PLAN.md. Follow CLAUDE.md. Build only this step.

Before any code:
- Check that git log shows Steps 8 and 12 committed. If not, stop and tell me.
- If this is a worktree and data/ or docs/reference/ is missing, copy them from the main folder (copy, never move or link):
  cp -r /home/metamorphosis/tv-home/data .
  cp -r /home/metamorphosis/tv-home/docs/reference docs/
  npm --prefix web ci

Another session is building Step 15 at the same time, in its own worktree.
- Don't build or prepare anything for Step 15.
- In files you both may touch (App.tsx, style.css, api.ts, Makefile, server routes), add small separate blocks. No reformatting, renaming or moving of existing code.

Add the tests, run make verify, run the step's checks yourself (screenshot at 1920x1080 for anything visible).
Then stop and report what works, what doesn't, what you didn't check, any NOT CHECKED line, and your branch name.
Don't commit until I say the step is accepted.
```

### Step 15 (Sonnet, medium)


Attach screenshots and settings of your two timing indicators to this one.


```
Do Step 15 from PLAN.md. Follow CLAUDE.md. Build only this step.

Before any code:
- Check that git log shows Steps 8 and 12 committed. If not, stop and tell me.
- If this is a worktree and data/ or docs/reference/ is missing, copy them from the main folder (copy, never move or link):
  cp -r /home/metamorphosis/tv-home/data .
  cp -r /home/metamorphosis/tv-home/docs/reference docs/
  npm --prefix web ci

Another session is building Step 10 at the same time, in its own worktree.
- Don't build or prepare anything for Step 10.
- In files you both may touch (App.tsx, style.css, api.ts, Makefile, server routes), add small separate blocks. No reformatting, renaming or moving of existing code.

I attached screenshots and settings of my timing indicators. Build only what they show. If none are attached, ask me first.

Add the tests, run make verify, run the step's checks yourself (screenshot at 1920x1080 for anything visible).
Then stop and report what works, what doesn't, what you didn't check, any NOT CHECKED line, and your branch name.
Don't commit until I say the step is accepted.
```

## Round 5

### Step 11 (Sonnet, medium)


```
Do Step 11 from PLAN.md. Follow CLAUDE.md. Build only this step.

Before any code:
- Check that git log shows Steps 10 and 15 committed. If not, stop and tell me.
- If this is a worktree and data/ or docs/reference/ is missing, copy them from the main folder (copy, never move or link):
  cp -r /home/metamorphosis/tv-home/data .
  cp -r /home/metamorphosis/tv-home/docs/reference docs/
  npm --prefix web ci

Another session is building Step 13 at the same time, in its own worktree.
- Don't build or prepare anything for Step 13.
- In files you both may touch (App.tsx, style.css, api.ts, Makefile, server routes), add small separate blocks. No reformatting, renaming or moving of existing code.

Add the tests, run make verify, run the step's checks yourself (screenshot at 1920x1080 for anything visible).
Then stop and report what works, what doesn't, what you didn't check, any NOT CHECKED line, and your branch name.
Don't commit until I say the step is accepted.
```

### Step 13 (Sonnet, medium)


```
Do Step 13 from PLAN.md. Follow CLAUDE.md. Build only this step.

Before any code:
- Check that git log shows Steps 10 and 15 committed. If not, stop and tell me.
- If this is a worktree and data/ or docs/reference/ is missing, copy them from the main folder (copy, never move or link):
  cp -r /home/metamorphosis/tv-home/data .
  cp -r /home/metamorphosis/tv-home/docs/reference docs/
  npm --prefix web ci

Another session is building Step 11 at the same time, in its own worktree.
- Don't build or prepare anything for Step 11.
- In files you both may touch (App.tsx, style.css, api.ts, Makefile, server routes), add small separate blocks. No reformatting, renaming or moving of existing code.

Add the tests, run make verify, run the step's checks yourself (screenshot at 1920x1080 for anything visible).
Then stop and report what works, what doesn't, what you didn't check, any NOT CHECKED line, and your branch name.
Don't commit until I say the step is accepted.
```

## Round 6

### Step 14 (Sonnet, medium)


One group per session, one after another. Change the group number each time.


```
Do Step 14 from PLAN.md. Follow CLAUDE.md. Build only this step.

Before any code:
- Check that git log shows Steps 11 and 13 committed. If not, stop and tell me.
- If this is a worktree and data/ or docs/reference/ is missing, copy them from the main folder (copy, never move or link):
  cp -r /home/metamorphosis/tv-home/data .
  cp -r /home/metamorphosis/tv-home/docs/reference docs/
  npm --prefix web ci

Build group 1 only.

Add the tests, run make verify, run the step's checks yourself (screenshot at 1920x1080 for anything visible).
Then stop and report what works, what doesn't, what you didn't check, any NOT CHECKED line, and your branch name.
Don't commit until I say the step is accepted.
```

## Round 7

### Step 16 (Sonnet, low)


```
Do Step 16 from PLAN.md. Follow CLAUDE.md. Build only this step.

Before any code:
- Check that git log shows all of Step 14 committed. If not, stop and tell me.
- If this is a worktree and data/ or docs/reference/ is missing, copy them from the main folder (copy, never move or link):
  cp -r /home/metamorphosis/tv-home/data .
  cp -r /home/metamorphosis/tv-home/docs/reference docs/
  npm --prefix web ci

Add the tests, run make verify, run the step's checks yourself (screenshot at 1920x1080 for anything visible).
Then stop and report what works, what doesn't, what you didn't check, any NOT CHECKED line, and your branch name.
Don't commit until I say the step is accepted.
```

## Joining a pair

After you accept the first session of a pair, say this to it:

```
Step is accepted. Commit it on your branch and tell me the branch name.
```

Then in a session in the main folder:

```
Merge the branch BRANCH_NAME into main. Run make verify. If there is a conflict, keep both steps' behaviour. Don't push. Report the result.
```

Then say this to the second session, before you accept it:

```
Merge main into your branch, keeping both steps' behaviour. Run make verify and check your step again with the other one in place. Report, and don't commit your step until I accept it.
```

When you accept it, use the first two prompts again for that branch.
