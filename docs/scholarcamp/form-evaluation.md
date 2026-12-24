# P31 · Offline evaluation of fixed practice fields

**Decision — keep fallback off.** The typed path supplied all eight supported values. It left ten positions blank, including the ambiguous optional year. A deterministic test double proposed one interpretation for review. It changed zero fields. No independent mapper was available for a genuine comparison. These results give no basis for enabling a fallback or claiming it improves speed or accuracy.

## What was evaluated

The [test harness](../../tests/unit/form-evaluation.test.ts) calls the existing [P21 mapper](../../src/modules/application-practice/preview.ts) with one in-memory, fictional confirmed profile and a fixed synthetic job. It binds values only for known combinations of stable control ID, exact label and type. That binding check belongs to the experiment. The app's production and demo routes are unchanged.

Three static layouts use the same evidence. The original follows P21 field order. The reordered version puts group first and name last. The ambiguous version changes just **Graduation year** to **Year**, keeping the number control and the same ID. A confirmed 2027 alone cannot resolve the label.

### Fixture truth table

| Control | Original | Reordered | Ambiguous | Reason |
| --- | --- | --- | --- | --- |
| Name | Sample Student | Sample Student | Sample Student | Confirmed synthetic name |
| Role | Java graduate engineer · R&D "Lab" | Java graduate engineer · R&D "Lab" | Java graduate engineer · R&D "Lab" | Exact job title with literal punctuation |
| Graduation year | 2027 | 2027 | Blank | Only the first two explicitly identify graduation |
| Current city | Blank | Blank | Blank | Pune is a preference |
| Synthetic résumé version | Blank | Blank | Blank | Requires a deliberate selection |
| Practice group | Blank | Blank | Blank | The example mentions Blue as a colour. It supplies no choice |

### Observed decisions

Each of the six controls counts once per layout. An exact nonblank value is correct. A blank is an abstention, including when required by the truth table. Any other nonblank value is wrong. The harness separately checks that each expected blank stays blank and every supported value is present. A control test deliberately changes two in-memory answers and detects both errors. It also detects a missing field.

| Layout | Positions | Correct | Abstained | Wrong | Simulated hints | Changes from hints |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Original | 6 | 3 | 3 | 0 | 0 | 0 |
| Reordered | 6 | 3 | 3 | 0 | 0 | 0 |
| Ambiguous | 6 | 2 | 4 | 0 | 1 | 0 |
| Total | 18 | 8 | 10 | 0 | 1 | 0 |

The same counts held before and after inspecting the simulated hint. **8/8** supported values matched, **10/10** intentional blanks remained empty and **8/18** positions were filled. The screen sizes and timing repeats reuse the same three cases. They add no independent accuracy samples.

### Deferred suggestion interface

The repository supplied no approved, independent offline field mapper. The only simulated input is a frozen pair containing the label **Year** and type **number**. The double receives no profile values, document references, cookies, URLs, DOM handles or action channel. Only the ambiguous case reaches it. City and the two manual choices are outside its scope.

The proposed field enum includes `demoName`, `jobTitle` and `graduationYear`. For this fixture the validator accepts only `graduationYear`, confidence `low` and the reason “Year could mean graduation or another date. Ask the student.” Confidence is a fixed label with no statistical meaning. Null, array, extra value, unknown field, high confidence and changed explanation examples produced no hint. There is no apply function. The source objects, decisions, score and rendered HTML stayed unchanged. P21 still requires the student's choices. P22 still requires explicit review and local acknowledgement.

## Measurements

Run from the checkout root using the [existing offline prerequisites](mvp-check.md).

```sh
node --test test/form-evaluation.test.ts
node test/form-evaluation.test.ts --measure
python3 -B test/form_evaluation_browser.py
```

One Node 24.22.3 process ran the typed path first, then the same path with the simulated interface. Each used one excluded warm-up batch and 11 measured batches of 100 cycles. Each cycle covered the three layouts in the same order. That is **300 layout evaluations per batch and 3,300 per path**. The double ran once per ambiguous layout. Wall times below are milliseconds per batch. CPU is summed user and system time in milliseconds across all 11 measured batches for each path.

| Local work | Minimum wall | Median wall | Maximum wall | Total CPU |
| --- | ---: | ---: | ---: | ---: |
| Typed mapping | 0.954 | 1.232 | 2.765 | 23.631 |
| Typed mapping with simulated hint inspection | 1.030 | 1.263 | 2.025 | 21.120 |

Wall timing uses `process.hrtime.bigint()` and CPU timing uses `process.cpuUsage()`. Both include P21 mapping, the listing digest, fixed-layout binding and counters. The second also includes checking eligibility, creating and validating the simulated hint. Scoring, HTML generation, server startup, browser work and app storage are outside the timed loop. The process high-water RSS was **66,148 KiB** from `process.resourceUsage().maxRSS`, including Node, imports and both paths. There is no per-path memory attribution. Execution order, warm-up, garbage collection and shared host load can affect these short measurements. No browser agent, provider or alternative algorithm was timed.

## Isolation evidence

The [headless Chromium check](../../tests/browser/form_evaluation_browser.py) served only three in-memory documents on an ephemeral IPv4 loopback port. Each layout was viewed in a fresh context at 1280×800 and 360×800. All six contexts closed. The browser and server agreed on exactly six bodyless local GETs and no other requests. The harness observed zero off-list requests, redirect hops, external actions, socket attempts, popups, dialogs, downloads or page errors on the passing run.

- JavaScript and service workers were disabled. The server exposes only GET and each context permits only its exact top-level document. CSP blocks resources and form actions. The documents contain four read-only inputs and two disabled selectors with single empty options. There are no forms, submission handlers, files, links, scripts, frames or action targets. Tab and Enter left the URL and markup unchanged.
- Cookie jars were empty before and after each view. Requests with cookie, authorization, body, upgrade or referrer headers fail the fixture checks. Responses set no cookie. There was no account sign-in, application database or document in this experiment. The mapper returned a null document reference and empty group. No cookie or document was copied.
- During the Node mapping and simulated checks, diagnostics reported zero HTTP client starts, Undici request creations or TCP client socket events. The observation scope was limited to the tested code and browser contexts.

The [P31 handoff](phases/P31.md) separates this static evaluation from the existing authenticated practice and MVP regression tests. No live forms, real candidates, browser agents, on-device models, assistive technology or provider integrations were evaluated.
