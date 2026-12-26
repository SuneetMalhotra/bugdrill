# BugDrill

Read `README.md` for what it does and `docs/METHOD.md` for how drills are made and scored.

## Commands

- `npm test`: run the tests (Node 20 or later and git; there is nothing to install)
- `node bin/bugdrill.js --help`: the commands and their options
- `node scripts/healguard-check.js HEALGUARD REPO`: repeat the healguard check in the README (build healguard first)

## Standing rules

- **Prove a change before calling it done.** Use the `verify` skill, and show its output.
- **Never make a check pass by checking less.** Don't delete or skip a test, or edit a test's expected value to get green.
- **A bug fix starts with a test that fails without it.**
- **No answer is not a clean review.** A reviewer or judge that fails, times out or can't be read is an error or `no-answer`. It never becomes "no comments", a catch or a miss.
- **Keep the reviewer blind.** Nothing a reviewer sees (folder and branch names, order, commit messages, the request) may say that a bug was planted. `drills.json` is the answer key.
- **`src/plants.js` and `src/drill.js` decide which drills a seed gives.** The same repository, options and seed must give the same drills. If a change moves them, say so in the pull request: scores from before and after can't be compared with `gate`.
- **`src/score.js` and `src/stats.js` decide the published numbers.** If a rule changes, update `docs/METHOD.md` in the same change.
- **Never edit `docs/first-run/` by hand.** It is the record behind `docs/FIRST_RUN.md`. Every result in the docs must come from a recorded run, with its limits stated.
- **Some comments in the first run are withheld on purpose.** Don't restore, guess or describe them in code, commits, issues or pull requests.
- **No dependencies.** Node's standard library and git only.
- **Model runs cost money.** Don't start `run` or `score --judge` with a model unless asked. A `cmd:` reviewer is enough to test the tool.
- Changes go through a pull request that Suneet merges. Publishing to npm, tags and releases are Suneet's call each time.
