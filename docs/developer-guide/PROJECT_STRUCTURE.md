# Project structure and migration index

## Directory tree

The tree shows maintained folders. The tables below identify every relocated file. The original reports remain under docs/scholarcamp. Use their recorded commit when replaying a historical shell command.

~~~text
ScholarCamp-cloud/
  src/
    app/                     server and route composition
    assets/                  public welcome markup
    config/                  development switches
    core/                    local request boundary
      auth/                  session policy
      database/              SQLite file protections
    fixtures/                fictional listings and transports
    integrations/            drafting and job-feeds
    shared/                  HTML shell and escaping
    workers/                 Node supervisor and Python parser
    modules/
      accounts/
      analytics/
      application-practice/
      applications/
      ats/
      candidate-fit/
      cover-letters/
      dashboard/
      interviews/
      jobs/
      learning/
      networking/
      offers/
      placement/
      profile/
      recommendations/
      referrals/
      resumes/
      scholarships/
      social/
      tailoring/
  scripts/                   local demo, test runner and packaging
  tests/
    unit/                    isolated computations and controlled fixtures
    integration/             HTTP and storage tests
    helpers/                 OS-specific permission assertions
    browser/                 journeys, accessibility, helper server and samples
  docs/
    getting-started/
    user-guide/
    architecture/
    developer-guide/
    testing/
    deployment/
    scholarcamp/phases/      P01 through P38
  .env.example
  .gitattributes
  .gitignore
  README.md
  package.json
  package-lock.json
  requirements-mvp.txt
  tsconfig.json
~~~

## Feature coverage

A test link identifies coverage in the repository. Consult [verification results](../testing/TESTING.md) for actual execution.

| Phase | Responsibility | Entry point | Representative check |
| --- | --- | --- | --- |
| [P01](../scholarcamp/phases/P01.md) | Welcome and health | [server.ts](../../src/app/server.ts) | [smoke.test.mjs](../../tests/integration/smoke.test.mjs) |
| [P02](../scholarcamp/phases/P02.md) | Demo identities | [session.ts](../../src/core/auth/session.ts) | [accounts.test.mjs](../../tests/integration/accounts.test.mjs) |
| [P03](../scholarcamp/phases/P03.md) | Student profile | [profile.ts](../../src/modules/profile/profile.ts) | [profile.test.mjs](../../tests/integration/profile.test.mjs) |
| [P04](../scholarcamp/phases/P04.md) | File intake | [resume-routes.ts](../../src/modules/resumes/resume-routes.ts) | [resumes.test.mjs](../../tests/integration/resumes.test.mjs) |
| [P05](../scholarcamp/phases/P05.md) | Document evidence | [resume-facts.ts](../../src/modules/resumes/resume-facts.ts) | [review_browser.py](../../tests/browser/review_browser.py) |
| [P06](../scholarcamp/phases/P06.md) | Version history | [version-store.ts](../../src/modules/resumes/version-store.ts) | [versions.test.mjs](../../tests/integration/versions.test.mjs) |
| [P07](../scholarcamp/phases/P07.md) | A4 export | [export-page.ts](../../src/modules/resumes/export-page.ts) | [export_browser.py](../../tests/browser/export_browser.py) |
| [P08](../scholarcamp/phases/P08.md) | Job import | [job.ts](../../src/modules/jobs/job.ts) | [jobs.test.mjs](../../tests/integration/jobs.test.mjs) |
| [P09](../scholarcamp/phases/P09.md) | Opportunity discovery | [discovery.ts](../../src/modules/jobs/discovery.ts) | [discovery_browser.py](../../tests/browser/discovery_browser.py) |
| [P10](../scholarcamp/phases/P10.md) | Coverage | [coverage.ts](../../src/modules/ats/coverage.ts) | [coverage_browser.py](../../tests/browser/coverage_browser.py) |
| [P11](../scholarcamp/phases/P11.md) | Candidate fit | [fit.ts](../../src/modules/candidate-fit/fit.ts) | [fit.test.mjs](../../tests/unit/fit.test.mjs) |
| [P12](../scholarcamp/phases/P12.md) | Tailoring | [tailoring.ts](../../src/modules/tailoring/tailoring.ts) | [tailoring_browser.py](../../tests/browser/tailoring_browser.py) |
| [P13](../scholarcamp/phases/P13.md) | Application events | [application.ts](../../src/modules/applications/application.ts) | [application_browser.py](../../tests/browser/application_browser.py) |
| [P14](../scholarcamp/phases/P14.md) | Student dashboard | [dashboard.ts](../../src/modules/dashboard/dashboard.ts) | [dashboard_browser.py](../../tests/browser/dashboard_browser.py) |
| [P15](../scholarcamp/phases/P15.md) | Responsive access | [account-pages.ts](../../src/shared/account-pages.ts) | [accessibility_browser.py](../../tests/browser/accessibility_browser.py) |
| [P16](../scholarcamp/phases/P16.md) | Offline package | [server.ts](../../src/app/server.ts) | [verify_mvp.py](../../scripts/verify_mvp.py) |
| [P17](../scholarcamp/phases/P17.md) | Local drafting | [drafting.ts](../../src/integrations/drafting/drafting.ts) | [drafting_browser.py](../../tests/browser/drafting_browser.py) |
| [P18](../scholarcamp/phases/P18.md) | Letter revisions | [letter.ts](../../src/modules/cover-letters/letter.ts) | [letters_browser.py](../../tests/browser/letters_browser.py) |
| [P19](../scholarcamp/phases/P19.md) | Synthetic board | [feed.ts](../../src/integrations/job-feeds/feed.ts) | [feed.test.mjs](../../tests/integration/feed.test.mjs) |
| [P20](../scholarcamp/phases/P20.md) | Private details and export | [attempt-notes.ts](../../src/modules/applications/attempt-notes.ts) | [notes_browser.py](../../tests/browser/notes_browser.py) |
| [P21](../scholarcamp/phases/P21.md) | Preview | [preview.ts](../../src/modules/application-practice/preview.ts) | [preview_browser.py](../../tests/browser/preview_browser.py) |
| [P22](../scholarcamp/phases/P22.md) | Practice receipts | [practice.ts](../../src/modules/application-practice/practice.ts) | [practice_browser.py](../../tests/browser/practice_browser.py) |
| [P23](../scholarcamp/phases/P23.md) | Rehearsal | [practice-store.ts](../../src/modules/application-practice/practice-store.ts) | [assisted_browser.py](../../tests/browser/assisted_browser.py) |
| [P24](../scholarcamp/phases/P24.md) | Profile audit | [social.ts](../../src/modules/social/social.ts) | [social_browser.py](../../tests/browser/social_browser.py) |
| [P25](../scholarcamp/phases/P25.md) | Contact drafts | [network.ts](../../src/modules/networking/network.ts) | [network_browser.py](../../tests/browser/network_browser.py) |
| [P26](../scholarcamp/phases/P26.md) | Weekly plan | [study.ts](../../src/modules/learning/study.ts) | [study_browser.py](../../tests/browser/study_browser.py) |
| [P27](../scholarcamp/phases/P27.md) | Question bank | [placement.ts](../../src/modules/placement/placement.ts) | [placement_browser.py](../../tests/browser/placement_browser.py) |
| [P28](../scholarcamp/phases/P28.md) | Text interviews | [interview.ts](../../src/modules/interviews/interview.ts) | [interview_browser.py](../../tests/browser/interview_browser.py) |
| [P29](../scholarcamp/phases/P29.md) | Conversion and progress | [progress.ts](../../src/modules/analytics/progress.ts) | [progress_browser.py](../../tests/browser/progress_browser.py) |
| [P30](../scholarcamp/phases/P30.md) | Lever and saved searches | [lever.ts](../../src/integrations/job-feeds/lever.ts) | [lever_browser.py](../../tests/browser/lever_browser.py) |
| [P31](../scholarcamp/phases/P31.md) | Controlled form fixtures | [preview.ts](../../src/modules/application-practice/preview.ts) | [form_evaluation_browser.py](../../tests/browser/form_evaluation_browser.py) |
| [P32](../scholarcamp/phases/P32.md) | Referral plans | [referral.ts](../../src/modules/referrals/referral.ts) | [referral_browser.py](../../tests/browser/referral_browser.py) |
| [P33](../scholarcamp/phases/P33.md) | Company track | [prep-track.ts](../../src/modules/placement/prep-track.ts) | [prep_browser.py](../../tests/browser/prep_browser.py) |
| [P34](../scholarcamp/phases/P34.md) | Voice simulation | [voice.js](../../src/modules/interviews/voice.js) | [voice_browser.py](../../tests/browser/voice_browser.py) |
| [P35](../scholarcamp/phases/P35.md) | Offers | [offers.ts](../../src/modules/offers/offers.ts) | [offers_browser.py](../../tests/browser/offers_browser.py) |
| [P36](../scholarcamp/phases/P36.md) | Scholarships | [scholarship.ts](../../src/modules/scholarships/scholarship.ts) | [scholarship_browser.py](../../tests/browser/scholarship_browser.py) |
| [P37](../scholarcamp/phases/P37.md) | Next action | [next-action.ts](../../src/modules/recommendations/next-action.ts) | [next_action_browser.py](../../tests/browser/next_action_browser.py) |
| [P38](../scholarcamp/phases/P38.md) | Release evidence | [runtime.ts](../../src/config/runtime.ts) | [closed_routes.py](../../tests/browser/closed_routes.py) |

## Old and new paths

The sign-in form was extracted into [sign-in.ts](../../src/modules/accounts/sign-in.ts), the host guard into [local-request.ts](../../src/core/local-request.ts) and feed normalization into [field.ts](../../src/integrations/job-feeds/field.ts). The common SQLite helper now handles profile and document storage as well.

| Original | Current |
| --- | --- |
| `src/account-pages.ts` | [src/shared/account-pages.ts](../../src/shared/account-pages.ts) |
| `src/accounts.ts` | [src/app/accounts.ts](../../src/app/accounts.ts) |
| `src/application-page.ts` | [src/modules/applications/application-page.ts](../../src/modules/applications/application-page.ts) |
| `src/application-routes.ts` | [src/modules/applications/application-routes.ts](../../src/modules/applications/application-routes.ts) |
| `src/application-store.ts` | [src/modules/applications/application-store.ts](../../src/modules/applications/application-store.ts) |
| `src/application.ts` | [src/modules/applications/application.ts](../../src/modules/applications/application.ts) |
| `src/attempt-notes.ts` | [src/modules/applications/attempt-notes.ts](../../src/modules/applications/attempt-notes.ts) |
| `src/check_resume.py` | [src/workers/check_resume.py](../../src/workers/check_resume.py) |
| `src/coverage-page.ts` | [src/modules/ats/coverage-page.ts](../../src/modules/ats/coverage-page.ts) |
| `src/coverage-routes.ts` | [src/modules/ats/coverage-routes.ts](../../src/modules/ats/coverage-routes.ts) |
| `src/coverage-store.ts` | [src/modules/ats/coverage-store.ts](../../src/modules/ats/coverage-store.ts) |
| `src/coverage.ts` | [src/modules/ats/coverage.ts](../../src/modules/ats/coverage.ts) |
| `src/dashboard-page.ts` | [src/modules/dashboard/dashboard-page.ts](../../src/modules/dashboard/dashboard-page.ts) |
| `src/dashboard-refresh.js` | [src/modules/dashboard/dashboard-refresh.js](../../src/modules/dashboard/dashboard-refresh.js) |
| `src/dashboard.ts` | [src/modules/dashboard/dashboard.ts](../../src/modules/dashboard/dashboard.ts) |
| `src/demo-feed.ts` | [src/fixtures/demo-feed.ts](../../src/fixtures/demo-feed.ts) |
| `src/demo-jobs.ts` | [src/fixtures/demo-jobs.ts](../../src/fixtures/demo-jobs.ts) |
| `src/discovery-page.ts` | [src/modules/jobs/discovery-page.ts](../../src/modules/jobs/discovery-page.ts) |
| `src/discovery-routes.ts` | [src/modules/jobs/discovery-routes.ts](../../src/modules/jobs/discovery-routes.ts) |
| `src/discovery-status.js` | [src/modules/jobs/discovery-status.js](../../src/modules/jobs/discovery-status.js) |
| `src/discovery-store.ts` | [src/modules/jobs/discovery-store.ts](../../src/modules/jobs/discovery-store.ts) |
| `src/discovery.ts` | [src/modules/jobs/discovery.ts](../../src/modules/jobs/discovery.ts) |
| `src/draft.ts` | [src/modules/resumes/draft.ts](../../src/modules/resumes/draft.ts) |
| `src/drafting.ts` | [src/integrations/drafting/drafting.ts](../../src/integrations/drafting/drafting.ts) |
| `src/editor-page.ts` | [src/modules/resumes/editor-page.ts](../../src/modules/resumes/editor-page.ts) |
| `src/editor-routes.ts` | [src/modules/resumes/editor-routes.ts](../../src/modules/resumes/editor-routes.ts) |
| `src/export-page.ts` | [src/modules/resumes/export-page.ts](../../src/modules/resumes/export-page.ts) |
| `src/feed-routes.ts` | [src/integrations/job-feeds/feed-routes.ts](../../src/integrations/job-feeds/feed-routes.ts) |
| `src/feed-store.ts` | [src/integrations/job-feeds/feed-store.ts](../../src/integrations/job-feeds/feed-store.ts) |
| `src/feed.ts` | [src/integrations/job-feeds/feed.ts](../../src/integrations/job-feeds/feed.ts) |
| `src/fit-page.ts` | [src/modules/candidate-fit/fit-page.ts](../../src/modules/candidate-fit/fit-page.ts) |
| `src/fit.ts` | [src/modules/candidate-fit/fit.ts](../../src/modules/candidate-fit/fit.ts) |
| `src/interview-page.ts` | [src/modules/interviews/interview-page.ts](../../src/modules/interviews/interview-page.ts) |
| `src/interview-routes.ts` | [src/modules/interviews/interview-routes.ts](../../src/modules/interviews/interview-routes.ts) |
| `src/interview-store.ts` | [src/modules/interviews/interview-store.ts](../../src/modules/interviews/interview-store.ts) |
| `src/interview.ts` | [src/modules/interviews/interview.ts](../../src/modules/interviews/interview.ts) |
| `src/job-page.ts` | [src/modules/jobs/job-page.ts](../../src/modules/jobs/job-page.ts) |
| `src/job-routes.ts` | [src/modules/jobs/job-routes.ts](../../src/modules/jobs/job-routes.ts) |
| `src/job-store.ts` | [src/modules/jobs/job-store.ts](../../src/modules/jobs/job-store.ts) |
| `src/job.ts` | [src/modules/jobs/job.ts](../../src/modules/jobs/job.ts) |
| `src/letter-editor.js` | [src/modules/cover-letters/letter-editor.js](../../src/modules/cover-letters/letter-editor.js) |
| `src/letter-page.ts` | [src/modules/cover-letters/letter-page.ts](../../src/modules/cover-letters/letter-page.ts) |
| `src/letter-routes.ts` | [src/modules/cover-letters/letter-routes.ts](../../src/modules/cover-letters/letter-routes.ts) |
| `src/letter-store.ts` | [src/modules/cover-letters/letter-store.ts](../../src/modules/cover-letters/letter-store.ts) |
| `src/letter.ts` | [src/modules/cover-letters/letter.ts](../../src/modules/cover-letters/letter.ts) |
| `src/lever.ts` | [src/integrations/job-feeds/lever.ts](../../src/integrations/job-feeds/lever.ts) |
| `src/network-editor.js` | [src/modules/networking/network-editor.js](../../src/modules/networking/network-editor.js) |
| `src/network-page.ts` | [src/modules/networking/network-page.ts](../../src/modules/networking/network-page.ts) |
| `src/network-routes.ts` | [src/modules/networking/network-routes.ts](../../src/modules/networking/network-routes.ts) |
| `src/network-store.ts` | [src/modules/networking/network-store.ts](../../src/modules/networking/network-store.ts) |
| `src/network.ts` | [src/modules/networking/network.ts](../../src/modules/networking/network.ts) |
| `src/next-action.ts` | [src/modules/recommendations/next-action.ts](../../src/modules/recommendations/next-action.ts) |
| `src/next-store.ts` | [src/modules/recommendations/next-store.ts](../../src/modules/recommendations/next-store.ts) |
| `src/notes-page.ts` | [src/modules/applications/notes-page.ts](../../src/modules/applications/notes-page.ts) |
| `src/offer-page.ts` | [src/modules/offers/offer-page.ts](../../src/modules/offers/offer-page.ts) |
| `src/offer-routes.ts` | [src/modules/offers/offer-routes.ts](../../src/modules/offers/offer-routes.ts) |
| `src/offer-store.ts` | [src/modules/offers/offer-store.ts](../../src/modules/offers/offer-store.ts) |
| `src/offers.ts` | [src/modules/offers/offers.ts](../../src/modules/offers/offers.ts) |
| `src/placement-keys.ts` | [src/modules/placement/placement-keys.ts](../../src/modules/placement/placement-keys.ts) |
| `src/placement-page.ts` | [src/modules/placement/placement-page.ts](../../src/modules/placement/placement-page.ts) |
| `src/placement-routes.ts` | [src/modules/placement/placement-routes.ts](../../src/modules/placement/placement-routes.ts) |
| `src/placement-store.ts` | [src/modules/placement/placement-store.ts](../../src/modules/placement/placement-store.ts) |
| `src/placement.ts` | [src/modules/placement/placement.ts](../../src/modules/placement/placement.ts) |
| `src/practice-store.ts` | [src/modules/application-practice/practice-store.ts](../../src/modules/application-practice/practice-store.ts) |
| `src/practice.ts` | [src/modules/application-practice/practice.ts](../../src/modules/application-practice/practice.ts) |
| `src/prep-page.ts` | [src/modules/placement/prep-page.ts](../../src/modules/placement/prep-page.ts) |
| `src/prep-routes.ts` | [src/modules/placement/prep-routes.ts](../../src/modules/placement/prep-routes.ts) |
| `src/prep-store.ts` | [src/modules/placement/prep-store.ts](../../src/modules/placement/prep-store.ts) |
| `src/prep-track.ts` | [src/modules/placement/prep-track.ts](../../src/modules/placement/prep-track.ts) |
| `src/preview-page.ts` | [src/modules/application-practice/preview-page.ts](../../src/modules/application-practice/preview-page.ts) |
| `src/preview-routes.ts` | [src/modules/application-practice/preview-routes.ts](../../src/modules/application-practice/preview-routes.ts) |
| `src/preview-store.ts` | [src/modules/application-practice/preview-store.ts](../../src/modules/application-practice/preview-store.ts) |
| `src/preview.ts` | [src/modules/application-practice/preview.ts](../../src/modules/application-practice/preview.ts) |
| `src/private-database.ts` | [src/core/database/private-database.ts](../../src/core/database/private-database.ts) |
| `src/profile-page.ts` | [src/modules/profile/profile-page.ts](../../src/modules/profile/profile-page.ts) |
| `src/profile-routes.ts` | [src/modules/profile/profile-routes.ts](../../src/modules/profile/profile-routes.ts) |
| `src/profile-store.ts` | [src/modules/profile/profile-store.ts](../../src/modules/profile/profile-store.ts) |
| `src/profile.ts` | [src/modules/profile/profile.ts](../../src/modules/profile/profile.ts) |
| `src/progress-page.ts` | [src/modules/analytics/progress-page.ts](../../src/modules/analytics/progress-page.ts) |
| `src/progress-routes.ts` | [src/modules/analytics/progress-routes.ts](../../src/modules/analytics/progress-routes.ts) |
| `src/progress.ts` | [src/modules/analytics/progress.ts](../../src/modules/analytics/progress.ts) |
| `src/referral-page.ts` | [src/modules/referrals/referral-page.ts](../../src/modules/referrals/referral-page.ts) |
| `src/referral-routes.ts` | [src/modules/referrals/referral-routes.ts](../../src/modules/referrals/referral-routes.ts) |
| `src/referral-store.ts` | [src/modules/referrals/referral-store.ts](../../src/modules/referrals/referral-store.ts) |
| `src/referral.ts` | [src/modules/referrals/referral.ts](../../src/modules/referrals/referral.ts) |
| `src/resume-facts.ts` | [src/modules/resumes/resume-facts.ts](../../src/modules/resumes/resume-facts.ts) |
| `src/resume-page.ts` | [src/modules/resumes/resume-page.ts](../../src/modules/resumes/resume-page.ts) |
| `src/resume-routes.ts` | [src/modules/resumes/resume-routes.ts](../../src/modules/resumes/resume-routes.ts) |
| `src/resume-store.ts` | [src/modules/resumes/resume-store.ts](../../src/modules/resumes/resume-store.ts) |
| `src/resume-worker.ts` | [src/workers/resume-worker.ts](../../src/workers/resume-worker.ts) |
| `src/review-page.ts` | [src/modules/resumes/review-page.ts](../../src/modules/resumes/review-page.ts) |
| `src/review-routes.ts` | [src/modules/resumes/review-routes.ts](../../src/modules/resumes/review-routes.ts) |
| `src/scholarship-page.ts` | [src/modules/scholarships/scholarship-page.ts](../../src/modules/scholarships/scholarship-page.ts) |
| `src/scholarship-routes.ts` | [src/modules/scholarships/scholarship-routes.ts](../../src/modules/scholarships/scholarship-routes.ts) |
| `src/scholarship-store.ts` | [src/modules/scholarships/scholarship-store.ts](../../src/modules/scholarships/scholarship-store.ts) |
| `src/scholarship.ts` | [src/modules/scholarships/scholarship.ts](../../src/modules/scholarships/scholarship.ts) |
| `src/search-routes.ts` | [src/modules/jobs/search-routes.ts](../../src/modules/jobs/search-routes.ts) |
| `src/search-store.ts` | [src/modules/jobs/search-store.ts](../../src/modules/jobs/search-store.ts) |
| `src/server.ts` | [src/app/server.ts](../../src/app/server.ts) |
| `src/session.ts` | [src/core/auth/session.ts](../../src/core/auth/session.ts) |
| `src/social-copy.js` | [src/modules/social/social-copy.js](../../src/modules/social/social-copy.js) |
| `src/social-page.ts` | [src/modules/social/social-page.ts](../../src/modules/social/social-page.ts) |
| `src/social-routes.ts` | [src/modules/social/social-routes.ts](../../src/modules/social/social-routes.ts) |
| `src/social-store.ts` | [src/modules/social/social-store.ts](../../src/modules/social/social-store.ts) |
| `src/social.ts` | [src/modules/social/social.ts](../../src/modules/social/social.ts) |
| `src/study-catalog.ts` | [src/modules/learning/study-catalog.ts](../../src/modules/learning/study-catalog.ts) |
| `src/study-page.ts` | [src/modules/learning/study-page.ts](../../src/modules/learning/study-page.ts) |
| `src/study-routes.ts` | [src/modules/learning/study-routes.ts](../../src/modules/learning/study-routes.ts) |
| `src/study-store.ts` | [src/modules/learning/study-store.ts](../../src/modules/learning/study-store.ts) |
| `src/study.ts` | [src/modules/learning/study.ts](../../src/modules/learning/study.ts) |
| `src/tailoring-page.ts` | [src/modules/tailoring/tailoring-page.ts](../../src/modules/tailoring/tailoring-page.ts) |
| `src/tailoring-route.ts` | [src/modules/tailoring/tailoring-route.ts](../../src/modules/tailoring/tailoring-route.ts) |
| `src/tailoring.ts` | [src/modules/tailoring/tailoring.ts](../../src/modules/tailoring/tailoring.ts) |
| `src/tracker.ts` | [src/modules/applications/tracker.ts](../../src/modules/applications/tracker.ts) |
| `src/version-store.ts` | [src/modules/resumes/version-store.ts](../../src/modules/resumes/version-store.ts) |
| `src/voice-session.js` | [src/modules/interviews/voice-session.js](../../src/modules/interviews/voice-session.js) |
| `src/voice.js` | [src/modules/interviews/voice.js](../../src/modules/interviews/voice.js) |
| `src/welcome.html` | [src/assets/welcome.html](../../src/assets/welcome.html) |
| `test/accessibility_browser.py` | [tests/browser/accessibility_browser.py](../../tests/browser/accessibility_browser.py) |
| `test/accounts.test.mjs` | [tests/integration/accounts.test.mjs](../../tests/integration/accounts.test.mjs) |
| `test/accounts_browser.py` | [tests/browser/accounts_browser.py](../../tests/browser/accounts_browser.py) |
| `test/application_browser.py` | [tests/browser/application_browser.py](../../tests/browser/application_browser.py) |
| `test/application_concurrency.py` | [tests/browser/application_concurrency.py](../../tests/browser/application_concurrency.py) |
| `test/assisted_browser.py` | [tests/browser/assisted_browser.py](../../tests/browser/assisted_browser.py) |
| `test/coverage_browser.py` | [tests/browser/coverage_browser.py](../../tests/browser/coverage_browser.py) |
| `test/dashboard_browser.py` | [tests/browser/dashboard_browser.py](../../tests/browser/dashboard_browser.py) |
| `test/demo_server.py` | [tests/browser/demo_server.py](../../tests/browser/demo_server.py) |
| `test/discovery_browser.py` | [tests/browser/discovery_browser.py](../../tests/browser/discovery_browser.py) |
| `test/drafting_browser.py` | [tests/browser/drafting_browser.py](../../tests/browser/drafting_browser.py) |
| `test/export_browser.py` | [tests/browser/export_browser.py](../../tests/browser/export_browser.py) |
| `test/feed.test.mjs` | [tests/integration/feed.test.mjs](../../tests/integration/feed.test.mjs) |
| `test/feed_browser.py` | [tests/browser/feed_browser.py](../../tests/browser/feed_browser.py) |
| `test/fit.test.mjs` | [tests/unit/fit.test.mjs](../../tests/unit/fit.test.mjs) |
| `test/fit_browser.py` | [tests/browser/fit_browser.py](../../tests/browser/fit_browser.py) |
| `test/form-evaluation.test.ts` | [tests/unit/form-evaluation.test.ts](../../tests/unit/form-evaluation.test.ts) |
| `test/form_evaluation_browser.py` | [tests/browser/form_evaluation_browser.py](../../tests/browser/form_evaluation_browser.py) |
| `test/interview.test.mjs` | [tests/integration/interview.test.mjs](../../tests/integration/interview.test.mjs) |
| `test/interview_browser.py` | [tests/browser/interview_browser.py](../../tests/browser/interview_browser.py) |
| `test/jobs.test.mjs` | [tests/integration/jobs.test.mjs](../../tests/integration/jobs.test.mjs) |
| `test/jobs_browser.py` | [tests/browser/jobs_browser.py](../../tests/browser/jobs_browser.py) |
| `test/letters_browser.py` | [tests/browser/letters_browser.py](../../tests/browser/letters_browser.py) |
| `test/lever.test.mjs` | [tests/integration/lever.test.mjs](../../tests/integration/lever.test.mjs) |
| `test/lever_browser.py` | [tests/browser/lever_browser.py](../../tests/browser/lever_browser.py) |
| `test/mvp_browser.py` | [tests/browser/mvp_browser.py](../../tests/browser/mvp_browser.py) |
| `test/network_browser.py` | [tests/browser/network_browser.py](../../tests/browser/network_browser.py) |
| `test/next-action.test.mjs` | [tests/integration/next-action.test.mjs](../../tests/integration/next-action.test.mjs) |
| `test/next_action_browser.py` | [tests/browser/next_action_browser.py](../../tests/browser/next_action_browser.py) |
| `test/notes_browser.py` | [tests/browser/notes_browser.py](../../tests/browser/notes_browser.py) |
| `test/offers.test.mjs` | [tests/integration/offers.test.mjs](../../tests/integration/offers.test.mjs) |
| `test/offers_browser.py` | [tests/browser/offers_browser.py](../../tests/browser/offers_browser.py) |
| `test/placement.test.mjs` | [tests/unit/placement.test.mjs](../../tests/unit/placement.test.mjs) |
| `test/placement_browser.py` | [tests/browser/placement_browser.py](../../tests/browser/placement_browser.py) |
| `test/practice_browser.py` | [tests/browser/practice_browser.py](../../tests/browser/practice_browser.py) |
| `test/prep.test.mjs` | [tests/unit/prep.test.mjs](../../tests/unit/prep.test.mjs) |
| `test/prep_browser.py` | [tests/browser/prep_browser.py](../../tests/browser/prep_browser.py) |
| `test/preview_browser.py` | [tests/browser/preview_browser.py](../../tests/browser/preview_browser.py) |
| `test/profile.test.mjs` | [tests/integration/profile.test.mjs](../../tests/integration/profile.test.mjs) |
| `test/profile_browser.py` | [tests/browser/profile_browser.py](../../tests/browser/profile_browser.py) |
| `test/progress.test.mjs` | [tests/unit/progress.test.mjs](../../tests/unit/progress.test.mjs) |
| `test/progress_browser.py` | [tests/browser/progress_browser.py](../../tests/browser/progress_browser.py) |
| `test/referral_browser.py` | [tests/browser/referral_browser.py](../../tests/browser/referral_browser.py) |
| `test/resume_browser.py` | [tests/browser/resume_browser.py](../../tests/browser/resume_browser.py) |
| `test/resume_fixtures.py` | [tests/browser/resume_fixtures.py](../../tests/browser/resume_fixtures.py) |
| `test/resumes.test.mjs` | [tests/integration/resumes.test.mjs](../../tests/integration/resumes.test.mjs) |
| `test/review_browser.py` | [tests/browser/review_browser.py](../../tests/browser/review_browser.py) |
| `test/scholarship.test.mjs` | [tests/integration/scholarship.test.mjs](../../tests/integration/scholarship.test.mjs) |
| `test/scholarship_browser.py` | [tests/browser/scholarship_browser.py](../../tests/browser/scholarship_browser.py) |
| `test/smoke.test.mjs` | [tests/integration/smoke.test.mjs](../../tests/integration/smoke.test.mjs) |
| `test/social_browser.py` | [tests/browser/social_browser.py](../../tests/browser/social_browser.py) |
| `test/study.test.mjs` | [tests/unit/study.test.mjs](../../tests/unit/study.test.mjs) |
| `test/study_browser.py` | [tests/browser/study_browser.py](../../tests/browser/study_browser.py) |
| `test/tailoring_browser.py` | [tests/browser/tailoring_browser.py](../../tests/browser/tailoring_browser.py) |
| `test/verify_mvp.py` | [scripts/verify_mvp.py](../../scripts/verify_mvp.py) |
| `test/version_browser.py` | [tests/browser/version_browser.py](../../tests/browser/version_browser.py) |
| `test/versions.test.mjs` | [tests/integration/versions.test.mjs](../../tests/integration/versions.test.mjs) |
| `test/voice.test.mjs` | [tests/unit/voice.test.mjs](../../tests/unit/voice.test.mjs) |
| `test/voice_browser.py` | [tests/browser/voice_browser.py](../../tests/browser/voice_browser.py) |
