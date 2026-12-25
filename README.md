# BugDrill

**A fire drill for your AI code reviewer.** BugDrill takes pull requests your team already merged, adds one realistic bug to each copy, and has your reviewer review them without being told. You learn what it catches, what it misses, and which kinds of change still need a person.

Status: first version. Tested on one application with two reviewers ([results](docs/FIRST_RUN.md)).

## Try it

Needs Node.js 20 or later and git. No packages to install.

```bash
bugdrill=/path/to/bugdrill/bin/bugdrill.js

node $bugdrill plant --repo . --count 24                 # build drills from your past commits
node $bugdrill run --repo . --reviewer claude:sonnet     # review each one and its clean copy
node $bugdrill score --name claude:sonnet --judge claude # decide what was caught
node $bugdrill report --name claude:sonnet               # write .bugdrill/report.html
```

`--reviewer 'cmd:...'` runs any command that reads the request on stdin and prints a JSON list of comments. The command runs inside a checkout of the pull request.

`.bugdrill/drills.json` is the answer key. Don't commit it to the repository under review.

### Reviewers that live on GitHub (CodeRabbit, Copilot and others)

1. `bugdrill export --branches --repo . --to ../sandbox` writes a new git repository with a pair of branches for each pull request: `pr-01-base` and `pr-01`, and so on. Names and order are neutral.
2. Push it to a **private** sandbox repository with the bot installed, and open one pull request per pair.
3. Save each one's comments, for example with `gh api repos/OWNER/SANDBOX/pulls/N/comments > reviews/pr-01.json`.
4. `bugdrill import --from reviews --name coderabbit`, then `score` and `report`.

The export and the import are tested; no live bot has been run through them yet.

### As a regression check

Rerun the same drills when the vendor changes its model or you change your rules, then:

```bash
node $bugdrill gate --baseline before.score.json --name claude:sonnet --max-lost 1
```

It exits 1 when more than that many earlier catches were lost. Model reviewers vary between runs, so allow for a drill or two.

## What it plants

| Class | Example |
|---|---|
| `guard-removed` | `if x is None: return` is gone |
| `condition-flipped` | `<` became `<=`, `and` became `or` |
| `auth-removed` | `@login_required` is gone |
| `error-swallowed` | `raise` in an `except` became `pass` |
| `await-missing` | `await save()` became `save()` |
| `test-weakened` | `assertEqual(status, 302)` became `assertTrue(status)` |

It works on JavaScript, TypeScript and Python. [docs/METHOD.md](docs/METHOD.md) explains the scoring and its limits.

## Related

[healguard](https://github.com/SuneetMalhotra/healguard) asks the same question about test repairs: did the AI's fix make a UI test pass by checking the wrong thing, or by checking less? BugDrill measures the reviewer; healguard checks each repair.

The two were checked against each other on one kind of weakening. BugDrill's `test-weakened` plant was applied, one at a time, to every place it fits in the tests of Mailman, Postorius and healguard. healguard 1.0's diff audit flagged all 2,853 as high severity. That shows it handles this simple change, not every way a test can be weakened, and it says nothing about false alarms. To repeat it: `node scripts/healguard-check.js path/to/healguard path/to/repo` (build healguard first).

## Develop

`npm test` runs the tests.

## License

MIT. The excerpts of Postorius in `docs/first-run/` belong to its authors and stay under its license (GPLv3, according to its package metadata).
