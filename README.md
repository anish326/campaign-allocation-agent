# Campaign Allocation Agent V4

A Node.js and SQLite planner for marketing teams deciding which ads to fund, where to run them and how much to spend. It checks evidence available at the decision cutoff, applies creative and financial constraints, and leaves unsupported spend unallocated.

Built for [HackerRank Orchestrate, December 2026](https://github.com/interviewstreet/hackerrank-orchestrate-december26).

## Run locally

Use Node.js 24. Place the original challenge dataset in `dataset/` alongside `code/`. The repository excludes the input archives, media, generated predictions and personal development logs.

```sh
node code/main.js
node code/test.js
node code/regression.js
node code/stress.js
node code/benchmark.js
```

The first command generates `output.csv` and the audit files under `code/evaluation/`. The default run requires no package installation, network calls or model credentials.

## How the planner works

1. Retrieve applicable reports and approvals from eight SQLite archives. Withhold decisions on conflicting snapshots and recheck unresolved evidence.
2. Check current creative copy, calls to action, asset fingerprints and served video intervals.
3. Rank eligible options and optimize spend with dynamic programming or portfolio enumeration. Apply account and market limits at their respective levels.
4. Verify tentative placements and replan when a check fails. A separate audit reconstructs the evidence and checks the serialized output.

## Local validation

| Check | Result |
| --- | ---: |
| Requests passing the local evaluator | 500 / 500 |
| Worked allocations matched | 37 / 37 |
| Sample metric values matched | 540 |
| Synthetic constraint and evidence checks | 15,000 |
| Deliberate corruptions rejected | 23 |

V4 preserved all 584 funded placements from V3 on the release inputs. The improvements cover handling conflicting evidence, changed creatives and independent review. These checks do not establish higher predictive accuracy or a private leaderboard score.

See the [technical guide](code/README.md) for assumptions, test coverage and the optional local vision-model diagnostic. The model adapter was tested with simulated responses. Live model quality remains unmeasured.
