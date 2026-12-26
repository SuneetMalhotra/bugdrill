# First run, 24 December 2026

**Code under review:** [Postorius](https://gitlab.com/mailman/postorius), the web interface of GNU Mailman (Python, Django). 24 drills and 21 clean copies, seed 1, 700 commits.

**Reviewers:** two Claude models, Sonnet and Haiku, each run as Claude Code agents that could read the repository. Each agent reviewed 7 or 8 pull requests in one sitting, and never a drill together with its clean copy.

**Judge:** a separate Claude agent marked the first 46 questions without knowing which reviewer wrote what. The 20 follow-up questions about clean copies were marked by the Claude session that built the tool; none of those comments mentioned the planted bug.

| | Sonnet | Haiku |
|---|---:|---:|
| Caught | 21 of 24 | 22 of 24 |
| Likely range (95%) | 69 to 96% | 74 to 98% |
| Caught when the diff shows the change | 15 of 16 | 16 of 16 |
| Caught when hidden in new code | 6 of 8 | 6 of 8 |
| Comments per clean pull request | 1.1 | 0.6 |

Both missed the same two, each hidden in new code: a debug setting that turns on with `or` where it needed `and`, and a missing check for an empty email. Sonnet also missed a weakened status check in a test.

**What this doesn't show.** The two reviewers can't be ranked: a one-drill difference is well within chance. No kind of change is cleared, because 4 or 5 drills each is too few. The judge and the reviewers are models from the same company. No commercial review bot was tested.

Quick scoring by place and keywords gave 20 and 21. It credited one comment about a different problem on the same line, and missed credit for both reviewers on a removed permission check they had reported at another line.

**Raw data.** The drills, reviews and scores are in [first-run/](first-run/). The text of five comments per reviewer is withheld until the Postorius maintainers have been asked about it. The scores are unchanged.
