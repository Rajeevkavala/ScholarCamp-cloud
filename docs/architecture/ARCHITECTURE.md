# Architecture

## Component boundaries

ScholarCamp is a single-process Express application. Node runs erasable TypeScript modules directly. Server-rendered HTML carries forms and local scripts. The app owns six SQLite databases and starts Python only for document operations. There is no background queue or hosted provider.

```mermaid
flowchart LR
  Browser -->|HTTP loopback| Server["src/app/server.ts"]
  Server --> Public["Welcome and health"]
  Server -->|Development opt-in| Router["src/app/accounts.ts"]
  Router --> Core["Origin checks and sessions"]
  Core --> Modules["Feature routes and pages"]
  Modules --> Stores["Owner-scoped stores"]
  Stores --> DB[(SQLite)]
  Modules --> Worker["Python document worker"]
  Modules --> Adapters["Synthetic feeds and local drafting"]
```

## Request and response

The composition root constructs stores with one data root. The account router mounts feature routers after host and request checks. Forms use bounded parsers. Résumé intake has its own byte limit. Pages escape user text with the shared HTML helper. Scripts are served by explicit routes rather than a public source directory.

```mermaid
sequenceDiagram
  participant B as Browser
  participant M as Local middleware
  participant R as Feature route
  participant D as Store
  B->>M: POST from same origin
  M->>M: Check host, media type and session
  M->>R: Owner and bounded input
  R->>R: Validate fields and revision
  R->>D: Write for owner
  D-->>R: Saved or stale
  R-->>B: Redirect or review conflict
  B->>M: GET current version
  M->>R: Authenticated read
  R-->>B: Private HTML with no-store
```

## Session lifecycle

```mermaid
flowchart TD
  A[Request] --> B{Development and opt-in?}
  B -->|No| C[Only public routes]
  B -->|Yes| D{Local request allowed?}
  D -->|No| E[Reject]
  D -->|Yes| F{Valid identity?}
  F -->|No GET| G[Sign-in form]
  F -->|No POST to private route| H[401]
  G --> I[Choose sample student]
  I --> J[Regenerate session and set owner]
  J --> K[Private dashboard]
  F -->|Yes| K
  K --> L[Logout or expiry]
  L --> G
```

The identity expires after 30 minutes. The signing secret and memory store are per process. Cookies are HttpOnly and SameSite Strict. A server restart clears sessions. Owner checks prevent ordinary cross-session reads, but anyone at the selector can choose either identity. Production ignores the demo flag.

## Document pipeline

```mermaid
flowchart LR
  U[Upload] --> V[Validate size and container]
  V --> W[Isolated Python process]
  W -->|Valid| O[(Original BLOB)]
  O -->|Explicit extraction| X[Bounded text]
  X --> R[Review cited lines]
  R --> F[Confirmed facts]
  F --> E[Editable sections]
  E --> S[Immutable versions]
  S --> PDF[A4 print page]
```

Two subprocesses may run concurrently. Input is capped at 4 MiB, output at 64 KiB and elapsed time at five seconds. Python enforces three CPU seconds and a 256 MiB process budget using POSIX resource limits or a Windows Job Object. POSIX also caps file size. The Python audit hook rejects file creation, writes, sockets and subprocess attempts during parsing. Windows uses a committed-memory limit, distinct from POSIX address-space accounting. This is defense in depth for test documents, not certification for hostile input.

## Discovery and matching

```mermaid
flowchart TD
  A[Manual import] --> C[Listing and evidence]
  B[Synthetic board transport] --> D[Validated snapshots]
  C --> E[Discovery and saved searches]
  D --> E
  E --> F[Review terms]
  F --> G[Keyword coverage against version]
  F --> H[Fit against confirmed profile]
  G --> I[Tailor and compare]
  H --> J[Recorded assessment]
```

Adapters accept injected transports or local suggestion functions. Entry points never select a live provider. The fit rubric reports known points and missing evidence separately. Source snapshots and revision IDs keep comparisons reproducible.

## Application history

```mermaid
flowchart LR
  Bookmark -->|Explicit track| Saved
  Saved --> Preparing
  Preparing -->|Record Applied| Applied
  Applied --> Interview
  Interview --> Offer
  Applied --> Rejected
  Preparing --> Preview
  Preview --> Review
  Review --> Receipt
  Receipt --> PracticeEvent
  Saved --> Timeline
  Applied --> Timeline
  Timeline --> Analytics
```

These are example transitions. The store validates permitted changes and idempotent retries. Corrections add history. Practice receipts remain separate from application stages and conversion analytics.

## Study and recommendations

```mermaid
flowchart LR
  Skills --> Gaps[Student-approved gaps]
  Gaps --> Plan[Seven UTC days and time budgets]
  Plan --> Work[Unfinished work]
  Reviews[Placement reviews in India time] --> Choice
  Deadlines[Tracker deadlines] --> Choice
  Work --> Choice[Affordable next action]
  Choice --> Dashboard
  Dashboard -->|Dismiss or defer| History[Dashboard choices]
  History --> Choice
  Dashboard -->|Open source| Work
```

The dashboard reads current revisions and remaining minutes. The store rechecks the recommendation basis before recording a dismissal or reschedule. A stale choice cannot silently complete work.

## Dependency rules

Keep HTTP wiring in app or feature routes, domain calculations in feature modules and SQL in stores. The jobs store composes child stores over a common database. The study store composes placement and dashboard decisions. Type-only imports describe shared contracts and disappear at runtime. Keep integration implementations behind injected interfaces. See the [schema inventory](DATABASE.md) and [file map](../developer-guide/PROJECT_STRUCTURE.md).
