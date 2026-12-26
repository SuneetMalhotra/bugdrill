---
name: verify
description: Prove that a change to BugDrill works before calling it done. Use after any change to bin, src, scripts or test, and before opening or updating a pull request.
---

# Verify a BugDrill change

Goal: evidence that BugDrill still plants, reviews and scores correctly. Run the parts yourself and report what they printed. "It should work" is not a result. No part needs a model or costs money.

1. **Tests:** `npm test`. Everything passes, with nothing newly skipped.
2. **The command line, end to end,** on this repository, from its root:

   ```bash
   out=$(mktemp -d)
   bd="node bin/bugdrill.js"
   $bd plant --repo . --dir "$out" --count 6
   $bd run --repo . --dir "$out" --name silent --reviewer 'cmd:cat >/dev/null; echo "[]"'
   $bd score --dir "$out" --name silent
   $bd report --dir "$out" --name silent
   $bd run --repo . --dir "$out" --name broken --reviewer 'cmd:cat >/dev/null; echo oops'; echo "exit $?"
   $bd score --dir "$out" --name broken
   ```

   The silent reviewer catches 0 of the drills. The broken one exits 2, and its drills are reported as having no answer, not as misses. `report.html` is written to `$out`.
3. **Same seed, same drills:** if `src/plants.js`, `src/drill.js` or `src/git.js` changed, plant with the old and the new code on the same repository and compare:

   ```bash
   old=$(mktemp -d)
   git worktree add --detach "$old/code" origin/main
   node "$old/code/bin/bugdrill.js" plant --repo . --dir "$old/drills"
   node bin/bugdrill.js plant --repo . --dir "$old/new"
   diff "$old/drills/drills.json" "$old/new/drills.json" && echo same
   git worktree remove "$old/code"
   ```

   This repository is small and has only some kinds of bug, so also compare on a larger one when you have a clone (change `--repo`). A difference means that the change moves the drills. Explain it in the pull request.
4. **The record:** `git diff --stat origin/main -- docs/first-run` prints nothing.
5. **The change itself:** exercise the exact behaviour you changed, the way a user would reach it, and show the output before and after. For a bug fix, show that the new test fails without the fix.

If a part can't run, say which and why; don't count it as passed.

Report in a few lines: what ran, the counts, whether the drills moved, and what was not checked. Don't publish, tag or release: that is a separate step that Suneet approves.
