# Assisted application rehearsal

**Nothing was sent.** The headless Chromium rehearsal ends with one local receipt and a separate practice event. The private tracker stays at **Preparing**, with no Applied date. The dashboard shows zero submissions.

## Run the check

Use the [offline prerequisites](mvp-check.md) from the repository root, including the installed Chromium binary and the Python packages pinned in `requirements-mvp.txt`. With the locked Node dependencies already installed, run

```sh
python3 -B test/assisted_browser.py
```

The [runner](../../tests/browser/assisted_browser.py) needs no URL, login, personal documents, secrets or running service. It starts Node on an ephemeral loopback port and generates an original PDF in memory. Never use real data. Each width has its own temporary directory. Each run signs in two synthetic accounts in separate browser contexts, restarts Node using that run’s files, checks the result in a fresh session and removes its temporary files. The fixture deadline is three UTC days ahead.

## Observed results

Each row covers one 1280×800 and one 360×800 run. **Fixture** counts passed local checkpoints. **Live** counts verified external operations. All live capabilities are outside this check. Failures stop the run and mark later checkpoints skipped for that width. See the [phase evidence](phases/P23.md) for versions and regression commands.

| Checkpoint | Fixture | Live | Fail | Skip | What Chromium and the local checks established |
| --- | ---: | ---: | ---: | ---: | --- |
| 01 · Demo sign-in | 2 | 0 | 0 | 0 | Student A began with empty cards. The account selector stands in for registration, which is unavailable. |
| 02 · Onboarding | 2 | 0 | 0 | 0 | Confirmed P1 retained 13/13 details, Sample Student, B.Tech, 2027, CGPA 8.40/10, Java and SQL, Hyderabad preference and no work history. |
| 03 · Synthetic upload | 2 | 0 | 0 | 0 | Sample.pdf downloaded as the byte-identical original. |
| 04 · Parse and facts | 2 | 0 | 0 | 0 | Local extraction yielded Library inventory from PDF line 2. The review kept manual degree and skills and rejected the uncertain internship. |
| 05 · Version edit | 2 | 0 | 0 | 0 | Moving Projects to second position created V1 with the profile project and confirmed PDF project. |
| 06 · Manual import | 2 | 0 | 0 | 0 | Two imports without a source URL resolved to one Catalogue developer listing. Java, Hyderabad, company, graduation and fresher filters found it. Saving survived reload. |
| 07 · Coverage | 2 | 0 | 0 | 0 | R1 showed 100% required and 0% preferred keyword coverage. |
| 08 · Evidence gaps | 2 | 0 | 0 | 0 | Docker was missing. Graduation and minimum experience rules were met. The separate fit estimate was 75 of 85 known points, or 88.2%. |
| 09 · Tailored A4 | 2 | 0 | 0 | 0 | V2 reordered existing sections. Extracted text from one Chromium PDF page matched the preview without a Docker claim. A4 dimensions were within one point of 595 × 842. |
| 10 · Letter | 2 | 0 | 0 | 0 | Saved local template L1 cited P1, PDF line 2 and V2. It used the two confirmed projects and added no internship or Docker claim. |
| 11 · Preparation | 2 | 0 | 0 | 0 | Attempt 1 progressed from Saved to Preparing with V2. Student A explicitly linked L1 and saved a private note and a reference to the original. |
| 12 · Typed mapping | 2 | 0 | 0 | 0 | The fixed local form populated the confirmed name, role and year. City stayed unknown. Missing group blocked review with HTTP 409. Cancelling removed the draft with zero reservations, receipts or events. |
| 13 · Review and confirmation | 2 | 0 | 0 | 0 | Student A changed Blue to Green. The server rejected the old review. A explicitly confirmed revision 2 with V2. Each run produced one receipt and one practice event. |
| 14 · Tracker and CSV | 2 | 0 | 0 | 0 | Table and board showed one separate practice event. Timeline remained Saved → Preparing. The Preparing filter returned one row and Applied returned none. |
| 15 · Dashboard and isolation | 2 | 0 | 0 | 0 | After reload and restart A saw 13/13, V2, one save, one assessment, zero submissions and one deadline. B remained empty. |
| **Total** | **30** | **0** | **0** | **0** | **Zero external requests and zero external actions.** |

## Reconciliation and privacy

- **Desktop** issued one browser confirmation. A separate exact duplicate HTTP probe returned 303 to the same draft. Comparing the stored snapshot and receipt before and after the probe found one unchanged pair. The confirmation probe statuses were 409 for the edited draft, 303 for the duplicate, 404 for B and 409 for a review copied into A’s new session.
- **Mobile** forwarded one local confirmation with retries and redirects disabled. The harness checked the committed SQLite pair before dropping the response. Student A reopened the opportunity and recovered the same receipt using GET only. The two confirmation probes were 409 for the edited draft and 404 for B. Student A never repeated the lost POST.
- **Both widths** verified one reservation, one receipt and one linked practice event with P1, V2, the pinned job, Green and the fixed ScholarCamp practice desk. SQLite also contained exactly one Preparing tracker attempt, two status events and a null Applied date. The original PDF, letter text and evidence link, receipt ID, response snapshot and timeline survived restart.
- **CSV** was read as UTF-8 with 24 columns. The private note plus Preparing filter produced the same bytes as the unfiltered export in this one-attempt fixture. The row retained the note, Sample.pdf reference, V2 and an empty Applied date. The receipt ID, draft ID, synthetic name and practice group were absent. The Applied export and B’s export contained headers only. The old filtered link expired with the session.
- **Isolation** used simultaneous A and B contexts with different HttpOnly, SameSite Strict cookies compared only in memory. B received 404 on 15 copied reads and two writes per run, including receipt, review, document and filter paths. Signing B out left A signed in. Each new context began without cookies.
- **Network checks** blocked off-origin browser requests and sockets and counted attempted external requests, navigation, writes, sockets and popups across the run, including failure paths. Browser confirmations and deliberate local HTTP probes are counted separately. The local probes use a fixed loopback origin and follow no redirects. This is browser-level observation, with no host-wide packet capture.

## Scope

The opening steps use Playwright form controls and the browser file-input API. The rehearsal exercises visible keyboard focus, Tab, Enter, Space and select navigation for letter, preparation, mapping, cancellation, review, tracker, CSV and dashboard controls. Trying to confirm without acknowledgement returned focus to the required checkbox. The shared onboarding check briefly tests 320 px and restores the requested width.

This is typed mapping for one local form. Production registration, general autofill, real applications, portal access, message delivery, hosted AI, physical printing, other browsers, assistive technology and physical devices remain unverified. The original [P16 gate](mvp-check.md) separately exercises a deliberately recorded synthetic Applied action in a different fixture.
