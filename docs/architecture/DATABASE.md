# SQLite storage and recovery

The application uses six files, opened lazily below SCHOLARCAMP_DEMO_DATA_DIR. Session identity, the signing secret and the welcome note live in memory. SQLite rows, source blobs and approved versions persist across restarts. Keep the entire directory together.

~~~mermaid
erDiagram
    OWNER ||--o{ MANUAL_PROFILES : revises
    OWNER ||--o{ RESUMES : uploads
    RESUMES ||--o| RESUME_REVIEWS : supports
    OWNER ||--o{ VERSIONS : saves
    VERSIONS ||--o| TAILORING : records
    OWNER ||--o{ JOBS : imports
    JOBS ||--|{ EVIDENCE : retains
    OWNER ||--o{ APPLICATIONS : tracks
    APPLICATIONS ||--o{ APPLICATION_EVENTS : records
    APPLICATIONS ||--o| APPLICATION_NOTES : annotates
    OWNER ||--o{ SOCIAL_VERSIONS : edits
    OWNER ||--o{ STUDY_VERSIONS : plans
    OWNER ||--o{ PLACEMENT_ANSWERS : attempts
    OWNER ||--o{ DASHBOARD_CHOICES : defers
~~~

OWNER is a logical session identity. This diagram shows principal relationships, including logical links across files. Jobs can also come from fixtures and source snapshots. Never infer access from an identifier alone.

## File inventory

| File | Stored content |
| --- | --- |
| profiles.sqlite | Manual snapshots, revision numbers and confirmation flags |
| intake/resumes.sqlite | Exact original bytes, name, media format, byte length and reviewed evidence |
| versions/history.sqlite | Saved section order, wording, evidence and tailoring references |
| jobs/imports.sqlite | Listings, feeds, saves, reviews, attempts, letters, practice, contacts, interviews, referral plans, offers and awards |
| social/profiles.sqlite | Role-specific social drafts and version history |
| study/weeks.sqlite | Weekly plans, attempts, reviews, prep revisions and next-action decisions |

## Tables by adapter

The key column lists the primary key declared in the table definition. Consult each linked adapter for checks, indexes, composite foreign keys and transaction boundaries. Where a key is a generated ID, owner checks are still required.

| File | Table | Declared key | Adapter |
| --- | --- | --- | --- |
| intake/resumes.sqlite | resume_reviews | owner, document | [resume-store.ts](../../src/modules/resumes/resume-store.ts) |
| intake/resumes.sqlite | resumes | id | [resume-store.ts](../../src/modules/resumes/resume-store.ts) |
| jobs/imports.sqlite | application_events | owner, application, revision | [application-store.ts](../../src/modules/applications/application-store.ts) |
| jobs/imports.sqlite | application_notes | owner, application | [application-store.ts](../../src/modules/applications/application-store.ts) |
| jobs/imports.sqlite | applications | owner, id | [application-store.ts](../../src/modules/applications/application-store.ts) |
| jobs/imports.sqlite | demo_jobs | id | [discovery-store.ts](../../src/modules/jobs/discovery-store.ts) |
| jobs/imports.sqlite | evidence | owner, job_id, fingerprint | [job-store.ts](../../src/modules/jobs/job-store.ts) |
| jobs/imports.sqlite | feed_aliases | owner,post | [feed-store.ts](../../src/integrations/job-feeds/feed-store.ts) |
| jobs/imports.sqlite | feed_posts | owner, source, external | [feed-store.ts](../../src/integrations/job-feeds/feed-store.ts) |
| jobs/imports.sqlite | feed_snapshots | owner, id | [feed-store.ts](../../src/integrations/job-feeds/feed-store.ts) |
| jobs/imports.sqlite | feed_status | owner, source | [feed-store.ts](../../src/integrations/job-feeds/feed-store.ts) |
| jobs/imports.sqlite | interview_turns | owner,round,ordinal | [interview-store.ts](../../src/modules/interviews/interview-store.ts) |
| jobs/imports.sqlite | interviews | owner,id | [interview-store.ts](../../src/modules/interviews/interview-store.ts) |
| jobs/imports.sqlite | job_reviews | owner, job_id, revision | [coverage-store.ts](../../src/modules/ats/coverage-store.ts) |
| jobs/imports.sqlite | jobs | owner, id | [job-store.ts](../../src/modules/jobs/job-store.ts) |
| jobs/imports.sqlite | letter_approvals | owner, attempt, sequence | [letter-store.ts](../../src/modules/cover-letters/letter-store.ts) |
| jobs/imports.sqlite | letters | owner, id | [letter-store.ts](../../src/modules/cover-letters/letter-store.ts) |
| jobs/imports.sqlite | lever_snapshots | owner,id | [feed-store.ts](../../src/integrations/job-feeds/feed-store.ts) |
| jobs/imports.sqlite | local_previews | owner,job | [preview-store.ts](../../src/modules/application-practice/preview-store.ts) |
| jobs/imports.sqlite | network_contacts | owner,id | [network-store.ts](../../src/modules/networking/network-store.ts) |
| jobs/imports.sqlite | network_requests | owner,request | [network-store.ts](../../src/modules/networking/network-store.ts) |
| jobs/imports.sqlite | offer_pairs | owner | [offer-store.ts](../../src/modules/offers/offer-store.ts) |
| jobs/imports.sqlite | offer_requests | owner, request | [offer-store.ts](../../src/modules/offers/offer-store.ts) |
| jobs/imports.sqlite | practice_attempts | owner,attempt | [practice-store.ts](../../src/modules/application-practice/practice-store.ts) |
| jobs/imports.sqlite | practice_events | owner,attempt | [practice-store.ts](../../src/modules/application-practice/practice-store.ts) |
| jobs/imports.sqlite | practice_receipts | owner,attempt | [practice-store.ts](../../src/modules/application-practice/practice-store.ts) |
| jobs/imports.sqlite | recorded_fits | owner, job_id | [coverage-store.ts](../../src/modules/ats/coverage-store.ts) |
| jobs/imports.sqlite | referral_requests | owner,request | [referral-store.ts](../../src/modules/referrals/referral-store.ts) |
| jobs/imports.sqlite | referrals | owner,id | [referral-store.ts](../../src/modules/referrals/referral-store.ts) |
| jobs/imports.sqlite | saved_jobs | owner, job_id | [discovery-store.ts](../../src/modules/jobs/discovery-store.ts) |
| jobs/imports.sqlite | saved_searches | owner, id | [search-store.ts](../../src/modules/jobs/search-store.ts) |
| jobs/imports.sqlite | scholarship_entries | owner,id | [scholarship-store.ts](../../src/modules/scholarships/scholarship-store.ts) |
| jobs/imports.sqlite | scholarship_requests | owner,request | [scholarship-store.ts](../../src/modules/scholarships/scholarship-store.ts) |
| jobs/imports.sqlite | search_matches | owner, search, canonical | [search-store.ts](../../src/modules/jobs/search-store.ts) |
| profiles.sqlite | manual_profiles | owner, revision | [profile-store.ts](../../src/modules/profile/profile-store.ts) |
| social/profiles.sqlite | social_versions | owner,role,revision | [social-store.ts](../../src/modules/social/social-store.ts) |
| study/weeks.sqlite | dashboard_choices | seq | [next-store.ts](../../src/modules/recommendations/next-store.ts) |
| study/weeks.sqlite | placement_answers | owner,question,ordinal | [placement-store.ts](../../src/modules/placement/placement-store.ts) |
| study/weeks.sqlite | placement_requests | owner,request | [placement-store.ts](../../src/modules/placement/placement-store.ts) |
| study/weeks.sqlite | placement_state | owner,question | [placement-store.ts](../../src/modules/placement/placement-store.ts) |
| study/weeks.sqlite | prep_versions | owner,revision | [prep-store.ts](../../src/modules/placement/prep-store.ts) |
| study/weeks.sqlite | study_requests | owner,request | [study-store.ts](../../src/modules/learning/study-store.ts) |
| study/weeks.sqlite | study_versions | owner,revision | [study-store.ts](../../src/modules/learning/study-store.ts) |
| versions/history.sqlite | tailoring | owner, version | [version-store.ts](../../src/modules/resumes/version-store.ts) |
| versions/history.sqlite | versions | owner, revision | [version-store.ts](../../src/modules/resumes/version-store.ts) |

## Lifecycle and ownership

The router resolves the owner from a live session. Queries scope by that owner or an already-authorized parent. Job history uses attempts and append-only events. Dashboard suggestions recheck profile and job state before committing a decision. Some writes attach sibling databases for the transaction. A stale revision should trigger review, never a blind overwrite.

The data root holds plaintext, including uploads. POSIX uses restricted mode bits and no-follow opens. On Windows the database adapter expects a single full-control entry for the current user, validates owner and DACL via native APIs and rejects linked database files. Use a local NTFS directory owned by the person running the server. A hosting service or shared drive does not satisfy the design assumptions.

## Cold backup and restore

1. Stop all Node processes using this directory. Record the code revision, runtime versions and file inventory. Choose a fresh private backup destination.
2. Copy the complete directory, including sidecars and subfolders. Preserve permissions or create a fresh owner-only destination. Compare SHA-256 per relative path. Open only the copy read-only for each SQLite integrity check.
3. Restore to a third folder. Set the data directory to that path, start the matching app revision and sign in again. Confirm original bytes, latest profile and résumé, event counts and Student B denials.
4. If checks fail, stop and leave both originals untouched. Resume with the earlier runtime and a fresh copy of its own pre-change backup. Never downgrade a live file in place.

There is no automatic retention policy or general schema migration service. Signing out, removing a bookmark or restoring an older résumé does not erase every related record. Downloads and exports outside the database folder require separate handling.
