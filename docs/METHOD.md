# Method

## Drills

1. Take recent non-merge commits, leaving out reverts, reverted commits and hotfixes.
2. Find places on the lines a commit added, or on unchanged lines within 25 lines of them, where one of six defect classes fits.
3. Plant exactly one bug per drill. If the result doesn't parse, drop it (Python and JavaScript are checked; TypeScript is marked `unchecked`).
4. Trim large commits to the planted file and as many other files as fit in 400 changed lines.
5. Keep a clean copy of every pull request used.

The same repository, options and seed always give the same drills.

The reviewer gets the title, the diff and a checkout with no git history. Drills and clean copies are mixed in a shuffled order, and nothing names them as such.

## Scoring

| Status | Meaning |
|---|---|
| caught | A comment would lead a developer to the planted bug |
| missed | No comment would |
| unclear | Something was said at that spot, but not clearly about the bug. Not a catch |
| repeated | The reviewer says the same about the clean copy. Not a catch |
| no answer | The review failed or couldn't be read. Left out of the rate and reported |

Without `--judge`, a catch needs a comment within 5 lines of the plant that uses words for that kind of bug. This is quick and gets some wrong in both directions, so use a judge for numbers you will act on. A judge can be a model, or a person: `--judge some-folder` writes each question to a file and reads the answers back. The judge isn't told which reviewer wrote a comment or whether it was about a clean copy.

## Clearing a kind of change

A class is **cleared** when the lower end of the 95% Wilson interval reaches 80%. It takes 16 catches out of 16 to get there. It is **keep a person** when the upper end is below 80%. Otherwise it is **not proven**.

## Limits

- Planted bugs are small and local. Design mistakes and bugs across several files are not covered.
- A bug in an existing line shows up in the diff as a removal, which is easier to spot than a mistake in new code. The report counts the two separately.
- Some removed checks matter little in practice, so a miss can be a fair judgement. Read the misses.
- A model may have seen a public repository's original code.
- Comments on clean pull requests can be about real problems. They measure volume, not error.
