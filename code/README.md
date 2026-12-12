# Campaign allocation agent V4

Use Node.js 24 with its built-in SQLite module. Tested on Windows with Node 24.13. No package installation, API key, network call or model prompt is required. Keep the original dataset directory alongside code. Extract code.zip into code, then run from the repository root.

```sh
node code/main.js
```

This runs the agent for marketing_requests.csv, writes output.csv and code/evaluation/traces.jsonl, then checks both against the release inputs and generates evaluation.md and usage_report.md in code/evaluation. Node may emit an experimental SQLite warning. A nonzero exit signals validation failure.

```sh
node code/evaluate.js
node code/test.js
node code/stress.js
node code/regression.js
node code/benchmark.js
```

The stress command replays 30 scenarios per request and writes code/evaluation/stress.md. The first command repeats the evaluation. The mutation suite deliberately mutates copies of plans and traces in memory to check rejection of known errors. None of these checks changes the rollout CSV.

## Decision process

- data.js reads the 30 briefs and eight read-only SQLite archives. It joins case, scope, delivery, ad and report IDs. Only observations available by the request cutoff and effective approvals reach the planner. A named benchmark can also reference a peer scope outside the client case.
- creative.js matches signed requirements to catalog text, CTA, image details and served windows. The local annotations were prepared by reviewing supplied media, including frames sampled from original MP4 files during development. assets.json pins the files by SHA-256. Inspect new assets before updating annotations. No video decoder is needed for replay.
- agent.js selects the most recent applicable snapshots. Signed household reconciliations exclude rolling dashboard exports. Pending evidence stays unknown. A settled zero has a known count and undefined cost per outcome. Counts and spend are pooled before division for compatible batches. Full precision drives limit checks.
- Divisible inventory uses descending qualifying outcomes or net contribution per dollar, subject to local and shared limits. This assumes constant marginal performance within each cap. Fixed bookings use whole projected counts at quoted prices, subtracting incentives and media for net value. The overlapping bundle is evaluated separately from the standalone purchases. Incomplete routing reviews use the explicit worst-case rule when provided.
- experiments.js reconstructs reported arms, flags contaminated assignment, compares the served assets and distinguishes package changes from isolated edits. Proposed experiments are independent of current rollout spending. Feasibility accounts for both arms, one-time fees, daily enrollment, available subjects and reporting lag where specified.

## Evaluation and scope

Each scored JSONL record includes the request, retrieved brief and records, creative checks, candidate rankings and submitted output. evaluate.js reads the serialized CSV, matches coverage and trace content, recomputes metrics and cap-constrained decisions, checks arm membership, citations, playback bounds, timing and costs, and compares sample allocations to worked plans. Sample answers are read only during evaluation.

The pipeline is deterministic for this release. Local verdicts test internal consistency and published constraints. The trace evaluator shares creative metadata with the planner. A separate audit independently derives eligibility from the archive. It cannot independently verify visual meaning, predict market response or reproduce the private grader. Quote templates, fixed bundles and natural-language rules are specific to the supplied brief formats. New formats require review.



## V4 verification and assumptions

- optimizer.js extracts effective shared caps, exclusive quotes, portfolio options and secondary constraints. Dynamic programming optimizes the total expected outcomes or contribution at the applicable spend ceiling. It uses whole-dollar states because every signed cap and budget in the release is integral. The two-market contract is evaluated by subset enumeration with separate checks for overlapping inventory and local versus aggregate rates. The trace records the constraints, objective, search size or each booking combination.
- independent.js opens a second read-only SQL connection and reconstructs effective approvals, eligibility, qualifying snapshots, guardrails and marginal returns independently of the planning modules. It checks citation content, including arm spend. It uses asset names, time ranges, copy and buttons to cross-check placement decisions. It cannot certify every visual claim. For overlapping portfolios it parses prices and projected counts separately and enumerates feasible choices without relying on fixed expected totals.
- visual.js uses cached Windows English OCR text from 60 stills and 22 sampled frames. For each frame the suffix after @ is the timestamp in milliseconds. OCR overlap is supporting evidence only. Small text, non-English copy and visual details still rely on catalog and development-time visual review. No runtime service is required.
- review.js records Wilson 95% intervals and event margins for observed secondary proportions. The idealized independent-trial assumption may fail for repeated customers. Completed comparisons with positive settled outcome counts and compatible assignment include an approximate 95% rate-ratio interval from independent Poisson counts with fixed spend exposure. These diagnostics quantify sampling noise and do not override signed limits, imply causation or justify pooling incompatible audiences.
- test.js checks 23 deliberate corruptions, 64 equivalent phrasings and 30 distinct follow-up treatments. stress.js performs 15,000 in-memory perturbations of the decision layer using the original dataset. Its bounds assume the release's partitioned scope ceilings and one overall cap. It does not simulate real campaign demand or retest the language parser on new clients.
- treatments.js chooses copy based on the brand and the approved visual cue. These are hypotheses. For the signed creative pilots the proposed arm adds one sentence to the existing caption, preserving the approved media, CTA and destination. All test spend is separate from the chosen rollout.
- quotes.js extracts quoted enrollment, cost, start, capacity and reporting fields, then checks the budget, deadline and inventory separately. Where the only timely slot lacks people it reports a conditional readout and the number missing. claims.js verifies quote arithmetic, scope, copy, timestamps, changed buttons, required proposals, metric provenance and the rationale's links to actual allocations. These checks cannot judge every sentence.
- Score comparisons use raw rates. For display, integer-cent ratios and percentage ratios round exact midpoint ties to the even hundredth, consistent with the worked plans. The published schema does not explicitly specify midpoint handling. The sample checks compare 37 allocations and balances, 540 numeric or null metric values, status and pass fields, plus proposed and analyzed comparison counts. They do not imply a private score.

## Reviewing a decision

Read the trace record whose request.case_id matches the row. Check rules for the cutoff and effective limits, rows for observed evidence, ranking for exclusion reasons, optimization for feasible combinations and output for the plan. For example, the two US guide quotes illustrate the difference between time and inventory. The accelerated quote requires 16 unique participants per arm. With only 13, a nominally timely result depends on three more people per arm. The standard quote takes another delivery day and misses the review.

## V4 evidence and decision controls

- The planner reads the current copy and CTA. Calendar-first placements reject checklist language. Scheduled-post previews require a checklist. Caption-only pickup placements require pickup timing, the Install Now button and no media. These checks support the release phrasing and are not general natural-language entailment.
- The reviewed catalog in annotations.json uses a SHA-256 fingerprint of the JSON array containing original copy, CTA and ordered media digests. Each annotation includes a placement pattern and observed description. The original annotations came from human-guided review of release assets. Reusing an ad ID cannot authorize changed media. The digest identifies content and does not prove its meaning. Some distinct video cuts share an asset, so timestamps must fall inside a served segment to support a mandatory cue.
- evidence.js compares the most recent applicable reports at equal reporting and effective dates. It records differing facts and their source IDs, then blocks the whole affected ad and scope. Equivalent records use the ascending source ID. controller.js re-queries SQLite for unresolved deliveries, stops on unchanged evidence and allows up to three refreshes. It checks tentative picks against the independent placement function, removes rejected candidates and permits up to three replans. Exhaustion with unresolved violations withholds remaining funding. The full post-run audit still fails the run on unrelated errors.
- quality.js reports the Jeffreys posterior mean and an adverse Wilson endpoint for the observed secondary proportion. Sensitivity flags identify cases for review. They leave contractual decisions unchanged. The statistical approximation assumes independent observations. Historical rates cannot guarantee future response.
- Run node code/benchmark.js with a V3 traces.jsonl path as its optional argument to compare funding. The greedy comparison applies only to the two signed bundle requests. regression.js exercises changed copy, missing and contradictory evidence, vetoes, recovery, cached responses and malformed model evidence. Set FFMPEG to an executable path to include real video frame extraction.

## Optional local model review

The scored run is offline. An optional separate diagnostic uses a locally configured vision model with the Ollama generate interface on 127.0.0.1 port 11434. No model is bundled or downloaded. Set V4_MODEL to an installed vision model name and FFMPEG to the FFmpeg executable for video. Run the following command from the same working directory as the scored run.

```sh
node code/hybrid.js case_599
```

The diagnostic writes review-case_599.json outside the code folder. It requests structured required and prohibited elements, a quoted substring or an indexed image, a verdict, observations and confidence. It samples the midpoint of each served segment. Short-lived details can be missed. Responses are cached within the process by prompt, model and image bytes. Usage includes reported token counts for successful responses. An unavailable or unsupported input causes a hold. An ungrounded response cannot approve spend. A model pass alone cannot clear an unknown asset or override a signed requirement. Review new media and update the approved asset manifest and applicable annotations before funding it.

Tests used simulated inference and real frame extraction. No live model accuracy, latency or cost was measured. The optional diagnostic is separate from the audited CSV and never overwrites it.


