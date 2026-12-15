English | [简体中文](README.zh-CN.md)

# Hikyu Bank

A simulated online banking system with a Java Spring Boot REST API, a PostgreSQL ledger, and a vanilla HTML/CSS/JavaScript (ES modules) web client.

> Group project for **ITC6670** at Northeastern University. All money, users, codes and payments are simulated. No real SMS, email, card network or bank is involved.

## Contents

- [Features](#features)
- [Tech stack](#tech-stack)
- [Architecture](#architecture)
- [Backend design](#backend-design)
- [Project structure](#project-structure)
- [Run locally](#run-locally)
- [Configuration](#configuration)
- [API](#api)
- [Demo accounts](#demo-accounts)
- [Testing](#testing)
- [Screenshots](#screenshots)
- [Team](#team)
- [Version history](#version-history)
- [About](#about)

## Features

**Sign-in and security**
- Two-step login: username + password, then a six-digit SMS or email code **and** a permanent four-digit card PIN.
- Codes are simulated and shown on the page. Nothing is sent.
- Registration with a chosen username, password (12–72 characters) and card PIN. New users get a Checking ($1,000) and an Everyday Saving ($200) account with synthetic opening balances.
- Change password, change PIN, and sign out of all sessions. Each of these invalidates every existing session.
- Lockouts and limits: 5 failed logins → 30 s lock; 5 wrong codes end the challenge; 20 registrations per IP per hour.

**Accounts and cards**
- List accounts (Checking, Savings, Credit, Loan, Investment) with balances, credit limit and minimum due.
- Open accounts. Checking and Savings open immediately (one of each per user). Credit, Loan and Investment are recorded as `pending` applications.
- Rename an account (nickname).
- Lock or unlock the simulated debit/credit card. A locked card rejects new purchases.

**Pay and transfer**
- Transfer between your own accounts. Requires an SMS/email payment code.
- Pay another Hikyu user by username. Requires recipient verification, your card PIN and a payment code.
- Bill Pay to saved demo billers (immediate, simulated). Requires PIN and payment code.
- Credit card repayment from Checking or Saving. Overpayment is blocked.
- Saved recipients (people and billers): create, edit, delete.
- Every money movement writes two linked ledger legs, is idempotent per request key, and produces a receipt.

**Transactions**
- Server-side search: date range, amount range, type, account, category, keyword, sort and pagination.
- Transaction detail view.
- CSV statement export (max 367 days / 10,000 rows; text cells are escaped against spreadsheet formula injection).

**Insights**
- Monthly category budgets with spend, remaining amount and over-budget status.
- Assistant that answers questions about your balances and spending. Rule-based by default; an OpenAI adapter exists but is **off** unless configured.

**Alerts and notifications**
- Alert rules: low balance, large transaction, savings goal, payment due, scheduled.
- Notification inbox: read, resolve, mark all read, delete.
- Automatic, de-duplicated reminders after transfers, payments and purchases, controlled by user preferences.

**Demo tools**
- Simulate a debit or credit card purchase (merchant, category, amount), with PIN + code confirmation.

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | HTML5, CSS, vanilla JavaScript (ES modules), `fetch` API. No framework, no build step. |
| Backend | Java 17, Spring Boot 3.5.16 (Spring Web MVC, Spring JDBC `JdbcTemplate`, Bean Validation), `spring-security-crypto` (BCrypt only), Maven Wrapper (Maven 3.9.11) |
| Database | PostgreSQL (Docker image `postgres:17`, or Supabase), schema managed by Flyway (`V1`–`V8`) |
| Testing | JUnit 5, Spring Boot Test, MockMvc, Mockito (backend); Node.js built-in test runner (frontend); Python `unittest` (launcher scripts) |
| Tooling | Docker Compose v2, shell / PowerShell launchers, Postman collection |
| Optional | OpenAI Chat Completions adapter for the assistant (disabled by default) |

Not used: Spring Data JPA / Hibernate, the Spring Security filter chain, JWT, Swagger/OpenAPI.

## Architecture

Spring Boot serves both the web pages and the REST API from one origin (`http://localhost:8080`). At build time Maven copies `frontend/` into the JAR's `static/` folder, so there is no separate frontend server.

```mermaid
flowchart LR
    subgraph Browser
        P["HTML pages<br/>login · verify · register · index"]
        JS["ES modules<br/>js/api/client.js → /api/v1"]
        P --> JS
    end

    subgraph SB["Spring Boot app (port 8080)"]
        ST["Static resources<br/>(copied from frontend/)"]
        IC["ApiSessionInterceptor<br/>session + header check"]
        C["Controllers<br/>web/controller"]
        S["Services<br/>application/service · auth"]
        R["Repositories<br/>dataaccess (JDBC)"]
        EH["ApiExceptionHandler<br/>{code, message}"]
        IC --> C --> S --> R
        C -.errors.-> EH
    end

    DB[("PostgreSQL<br/>schema hikyu<br/>Flyway V1–V8")]

    P -- "GET pages" --> ST
    JS -- "JSON + session cookie" --> IC
    R --> DB

    AI["OpenAI Chat Completions<br/>(optional, off by default)"]
    EXT["Bubble / Zapier / WordPress<br/>(reserved, not implemented)"]
    S -.-> AI
    S -.-> EXT
```

Dashed lines are optional or reserved integrations. Only the OpenAI adapter has code; Bubble, Zapier and WordPress are documented extension points only (see `backend/src/main/hikyubank/dataaccess/integration/README.md`).

More detail: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Backend design

### Layers

| Layer | Package | Responsibility |
|---|---|---|
| Web | `hikyubank.web` | REST controllers, session interceptor, error mapping. No business rules. |
| Application | `hikyubank.application` | Services, DTOs (Java records with Bean Validation), domain records, auth workflow. |
| Data access | `hikyubank.dataaccess` | Repository interfaces plus PostgreSQL implementations using `JdbcTemplate` and bound parameters. |
| Storage | `hikyubank.storage` | One-time demo data seeding and PIN initialization. |
| Schema | `resources/db/migration` | Flyway SQL migrations. The database schema is authoritative; nothing is auto-generated. |

### Authentication and sessions

- **Server-side HTTP session**, not tokens. The session cookie is `HttpOnly` and `SameSite=Strict`; the session times out after 30 minutes.
- `ApiSessionInterceptor` guards every `/api/v1/**` route:
  - `/api/v1/auth/**` and `/api/v1/health` are public; everything else needs a verified session (`401 SESSION_REQUIRED`).
  - Every write (non-GET/HEAD/OPTIONS) must send `X-Hikyu-Request: web`. No CORS is configured, so a cross-site page cannot add this header. This is the CSRF defence.
  - Adds `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`.
- Passwords and PINs are hashed with **BCrypt**. They are never returned by the API.
- Each user has an `auth_version`. Changing the password or PIN, or "sign out everywhere", increments it, and every older session is rejected on its next request.
- The session ID is rotated after successful verification (`changeSessionId`).

### Payment step-up verification

- Money movements need a one-time **payment code**, separate from the login code.
- The code is bound to the user, the session and a SHA-256 hash of the exact payload (type, accounts, amount, note, idempotency key). Changing any field needs a new code.
- Codes expire after 5 minutes, lock after 5 wrong attempts, and are limited to 10 per user per 10 minutes.
- Only hashes are stored (`payment_verifications`). A failed attempt is recorded in its own transaction (`REQUIRES_NEW`) so the counter survives the rollback of the payment.

### Money-movement integrity

- `@Transactional` / `TransactionTemplate` boundaries around every financial operation.
- Row locks (`SELECT … FOR UPDATE`) on the user and account rows, taken in a stable order to prevent deadlocks between opposing payments.
- Idempotency: `UNIQUE (user_id, idempotency_key)` on `transfers`, `peer_payments` and `financial_operations`. A replay returns the original receipt; the same key with a different payload returns `IDEMPOTENCY_CONFLICT`.
- Database constraints back up the service rules: non-negative balances, `NUMERIC(19,2)` money, one open Checking/Savings per user, one ledger leg per account per transfer, and composite `(account_id, user_id)` foreign keys so a record cannot point at another user's account.
- Integration tests cover concurrent duplicates, concurrent overdraw attempts and forced failure of the second ledger leg (full rollback).

### Error handling

`ApiExceptionHandler` (`@RestControllerAdvice`) returns every error as `{"code": "...", "message": "..."}`:

| Source | HTTP | Code |
|---|---|---|
| `BankException` (business rule) | as thrown (400/401/403/404/409/429/503…) | e.g. `INSUFFICIENT_FUNDS`, `SESSION_REQUIRED` |
| Bean Validation failure | 400 | `VALIDATION_ERROR` (fixed English message per field) |
| Malformed JSON / unknown field | 400 | `INVALID_JSON` |
| Invalid UUID in path/query | 400 | `INVALID_RESOURCE_ID` |
| Constraint violation | 409 | `ACCOUNT_ALREADY_OPEN` or `DATA_CONFLICT` |
| Other database error | 503 | `DATABASE_UNAVAILABLE` |

### Data model

All tables live in the `hikyu` schema and use UUID primary keys.

| Table | Purpose |
|---|---|
| `users` | Credentials (BCrypt hashes), masked phone/email, `auth_version` |
| `accounts` | Checking, savings, credit, loan, investment; balance, status, credit fields |
| `transactions` | Ledger lines. `kind` = income, expense, transfer, peer_transfer, credit_payment |
| `transfers` | Own-account transfers (two legs each) |
| `peer_payments` | User-to-user payments (two legs, one per user) |
| `financial_operations` | Purchases, credit repayments, bill payments |
| `payment_verifications` | Hashed payment codes bound to session + payload |
| `saved_payees` | Saved people and billers (soft delete keeps history) |
| `card_controls` | Lock flag per checking/credit account |
| `budgets` | Monthly category limits |
| `alerts` | Alert rules per account |
| `notifications`, `notification_recipients`, `notification_account_links` | Inbox messages and per-user read/resolved state |
| `user_preferences` | Automatic low-balance / large-transaction reminders on or off |
| `alert_events`, `peer_alert_events`, `financial_alert_events` | De-duplication of automatic reminders |

```mermaid
erDiagram
    USERS ||--o{ ACCOUNTS : owns
    USERS ||--o| USER_PREFERENCES : has
    USERS ||--o{ SAVED_PAYEES : saves
    USERS ||--o{ BUDGETS : plans
    USERS ||--o{ PAYMENT_VERIFICATIONS : requests
    USERS ||--o{ TRANSFERS : makes
    USERS ||--o{ PEER_PAYMENTS : "sends / receives"
    USERS ||--o{ FINANCIAL_OPERATIONS : makes
    USERS ||--o{ NOTIFICATION_RECIPIENTS : receives
    ACCOUNTS ||--o{ TRANSACTIONS : records
    ACCOUNTS ||--o{ ALERTS : watches
    ACCOUNTS ||--o| CARD_CONTROLS : "card lock"
    TRANSFERS ||--|{ TRANSACTIONS : "2 legs"
    PEER_PAYMENTS ||--|{ TRANSACTIONS : "2 legs"
    FINANCIAL_OPERATIONS ||--|{ TRANSACTIONS : "1-2 legs"
    SAVED_PAYEES |o--o{ FINANCIAL_OPERATIONS : "bill payee"
    ALERTS |o--o{ NOTIFICATIONS : triggers
    NOTIFICATIONS ||--o{ NOTIFICATION_RECIPIENTS : "delivered to"
```

Migration history and compatibility rules: [docs/MIGRATION.md](docs/MIGRATION.md).

## Project structure

**Backend** (`backend/`)

```text
backend/
├── pom.xml                         # Spring Boot 3.5.16, Java 17; also copies ../frontend into static/
├── mvnw, mvnw.cmd                  # Maven Wrapper
├── src/main/                       # Non-standard source root (no java/ folder)
│   ├── hikyubank/
│   │   ├── HikyuBankApplication.java     # Entry point
│   │   ├── config/                 # BCrypt, Clock, interceptor registration, AI settings, guarded Flyway
│   │   ├── web/controller/         # 15 REST controllers under /api/v1
│   │   ├── web/security/           # ApiSessionInterceptor, RegistrationLimiter
│   │   ├── web/error/              # ApiExceptionHandler, validation messages
│   │   ├── application/service/    # Business services (transfer, payment, banking, alerts…)
│   │   ├── application/auth/       # Login, code and session rules
│   │   ├── application/dto/       # Request/response records with validation
│   │   ├── application/model/      # Domain records (Account, Transaction, Alert…)
│   │   ├── application/integration/# Assistant gateways (rule-based, OpenAI), rate limiter
│   │   ├── dataaccess/repository/  # Repository interfaces
│   │   ├── dataaccess/postgresql/  # JdbcTemplate implementations
│   │   └── storage/                # Demo data seeder, PIN initializer
│   └── resources/
│       ├── application.yml         # All settings, overridable by environment variables
│       ├── db/migration/           # Flyway V1–V8
│       └── seed/demo-data.json     # Demo accounts, transactions and alerts
├── src/test/                       # 6 JUnit test classes (integration tests use real PostgreSQL)
└── tests/packaged_smoke.py         # HTTP smoke test against the packaged JAR
```

**Frontend** (`frontend/`)

```text
frontend/
├── login.html, verify.html, register.html   # Sign-in, verification and registration pages
├── index.html                      # Single-page banking app (hash routes)
├── js/api/                         # REST clients; client.js sets base URL /api/v1
├── js/auth/                        # Login, verify and register page logic, demo hints
├── js/views/                       # Pay & Transfer, Banking, Transactions, Settings, Assistant
├── js/components/                  # Account cards, alerts, inbox, dialogs, validation
├── js/main.js, js/app.js           # App bootstrap and router
├── css/                            # Stylesheets per area
├── assets/hikyu-pixiu.png          # Logo
└── tests/                          # Node tests (*.test.js) and DOM/browser checks (*.cjs)
```

**Root**

```text
start.sh, start.cmd, scripts/       # Launchers (local Docker or Supabase) and their tests
compose.yaml                        # Local PostgreSQL (uses an existing external volume)
compose.test.yaml                   # Isolated PostgreSQL on port 55432 for demo and tests
.env.*.example                      # Configuration templates
docs/                               # API, architecture, migration, test results, Postman
deliverables/                       # Archived course deliveries V6–V10 (ZIPs + notes)
```

## Run locally

### Requirements

| Tool | Version | Needed for |
|---|---|---|
| JDK | 17 or later | Backend (`java` and `javac`) |
| Maven | none to install | The wrapper downloads Maven 3.9.11 |
| PostgreSQL | 17 via Docker (`postgres:17`), or an existing PostgreSQL/Supabase | Database |
| Docker + Compose v2 | recent | Local database |
| Node.js | 18 or later (tested with 22) | Frontend tests only |
| Python | 3 | Launcher and smoke tests only |

Internet access is needed on the first run to download Maven and dependencies.

### 1. Start the database

The simplest first run uses the isolated test database. It creates a new volume and listens on `127.0.0.1:55432`. It also creates the `hikyu_bank_test` database used by the automated tests.

```bash
docker compose -p hikyu-bank-batch2-test -f compose.test.yaml up -d --wait database
```

### 2. Start the backend

```bash
cd backend
chmod +x mvnw
HIKYU_DB_URL=jdbc:postgresql://127.0.0.1:55432/hikyu_extension_demo \
HIKYU_DB_USER=hikyu \
HIKYU_DB_PASSWORD=hikyu_test_only \
./mvnw spring-boot:run
```

On startup Flyway applies migrations V1–V8 and the seeder creates the three demo users. Wait for `Started HikyuBankApplication`. The app listens on **port 8080** (loopback only by default).

Check it:

```bash
curl http://localhost:8080/api/v1/health
```

Expected: `{"status":"UP","storage":"postgresql","demo":true}`

### 3. Open the frontend

There is no separate frontend server. Open:

**http://localhost:8080/login.html**

How the frontend finds the backend:
- `frontend/js/api/client.js` sets `baseURL: "/api/v1"`, a relative path. Requests go to the same origin that served the page.
- Requests use the session cookie (`credentials: "same-origin"`) and send `X-Hikyu-Request: web`.
- Opening the HTML files directly, or through Live Server or another static server, will not work: the API is not there and no CORS is configured.
- After editing files in `frontend/`, restart the backend so the files are copied again.

### Alternative: launcher scripts

The launchers read `.env.*` files, start the database and run Spring Boot.

```bash
chmod +x start.sh backend/mvnw
./start.sh local
```

```bash
./start.sh cloud
```

On Windows (Command Prompt):

```bat
start.cmd local
```

Notes:
- `local` mode uses `compose.yaml`, which mounts an **existing external volume** named `hikyu-bank-project_hikyu_postgres_data`. On a new machine, create it first with `docker volume create hikyu-bank-project_hikyu_postgres_data`, or use the isolated setup above.
- `cloud` mode connects to Supabase using `.env.supabase` (copy from `.env.supabase.example`). Docker is not needed.
- If an existing pre-V5 database is detected, startup stops until `HIKYU_EXTENSION_MIGRATION_APPROVED=true` is set. See [docs/MIGRATION.md](docs/MIGRATION.md).
- Use another port with `PORT=8081 ./start.sh local`.

### Stop

Press `Ctrl+C` to stop Spring Boot, then stop the database:

```bash
docker compose -p hikyu-bank-batch2-test -f compose.test.yaml stop database
```

## Configuration

All settings are in `backend/src/main/resources/application.yml` and can be overridden with environment variables. The launchers read them from `.env.local`, `.env.supabase` and `.env.extensions`. Templates are provided as `.env.local.example`, `.env.supabase.example`, `.env.extensions.example` and `.env.example`. Never commit the real `.env.*` files (they are git-ignored).

| Variable | Purpose | Required | Default / example |
|---|---|---|---|
| `HIKYU_DB_URL` | JDBC URL of the PostgreSQL database | Yes, unless the default fits | `jdbc:postgresql://localhost:5432/hikyu_bank` |
| `HIKYU_DB_USER` | Database user | Yes, unless the default fits | `hikyu` |
| `HIKYU_DB_PASSWORD` | Database password | Yes, unless the default fits | `hikyu_local_demo` (local demo only) |
| `PORT` | HTTP port | No | `8080` |
| `SERVER_ADDRESS` | Bind address | No | `127.0.0.1` |
| `HIKYU_DB_MODE` | `local` or `cloud`; set by the launchers | No | `local` |
| `HIKYU_SEED_ENABLED` | Seed the three demo users on startup | No | `true` |
| `HIKYU_DEMO_PASSWORD` | Initial password of the demo users | No | `HikyuDemo2026!` |
| `HIKYU_EXTENSION_MIGRATION_APPROVED` | Allow upgrading an existing pre-V5 database | No | `false` |
| `HIKYU_UUID_MIGRATION_APPROVED` | Allow the V2–V4 UUID migration on a cloud database | No | `false` |
| `HIKYU_AI_MODE` | `demo` (local rules) or `openai` | No | `demo` |
| `HIKYU_AI_KEY` | OpenAI API key, only for `openai` mode | Only for `openai` | empty |
| `HIKYU_AI_MODEL` | Chat Completions model name | Only for `openai` | empty |
| `HIKYU_AI_URL` | Chat Completions endpoint | No | `https://api.openai.com/v1/chat/completions` |
| `HIKYU_AI_TIMEOUT_SECONDS` | Provider timeout | No | `10` |
| `HIKYU_AI_MAX_TOKENS` | Output token budget | No | `512` |
| `HIKYU_AI_REQUESTS_PER_MINUTE` | Per-user assistant limit (1–60) | No | `10` |
| `HIKYU_AI_ALLOW_LOCAL_HTTP` | Allow a plain-HTTP AI URL (tests only) | No | `false` |
| `HIKYU_TEST_DB_URL` / `_USER` / `_PASSWORD` | Test database. The URL must end in `/hikyu_bank_test` | For backend tests | `jdbc:postgresql://127.0.0.1:55432/hikyu_bank_test` |

There are no Spring profiles and no JWT secret: sessions are server-side.

Example `.env.local` for `./start.sh local`:

```dotenv
HIKYU_DB_NAME=hikyu_bank
HIKYU_DB_PORT=5432
HIKYU_DB_USER=hikyu
HIKYU_DB_PASSWORD=change-me
```

## API

Base path `/api/v1`. JSON in and out. Errors are `{"code","message"}`. Unknown JSON fields are rejected.

- **Auth** column: *Public* = no session; *Session* = verified login required.
- Every write request (POST, PUT, PATCH, DELETE) also needs the header `X-Hikyu-Request: web`.
- No Swagger/OpenAPI UI is included. Request and response fields are in [docs/API.md](docs/API.md); a Postman collection is in [docs/postman/](docs/postman/).

**Auth and health**

| Method | Path | Description | Auth |
|---|---|---|---|
| GET | `/health` | Liveness + database check | Public |
| POST | `/auth/register` | Create a user with password and PIN | Public |
| POST | `/auth/login` | Check username/password, start a challenge | Public |
| POST | `/auth/code` | Issue a simulated SMS/email code | Public |
| POST | `/auth/verify` | Verify code + PIN, start the session | Public |
| GET | `/auth/session` | Current user and session expiry | Public (401 if none) |
| POST | `/auth/logout` | End the session | Public |
| GET | `/auth/demo-profiles` | Demo users and whether their default credentials still apply | Public |

**Accounts, cards and settings**

| Method | Path | Description | Auth |
|---|---|---|---|
| GET | `/accounts` | List my accounts | Session |
| GET | `/accounts/products` | Account types I can open | Session |
| GET | `/accounts/{id}` | One account | Session |
| POST | `/accounts` | Open an account or apply for one | Session |
| PATCH | `/accounts/{id}/nickname` | Rename an account | Session |
| GET | `/cards` | My cards and lock state | Session |
| PATCH | `/cards/{id}` | Lock or unlock a card | Session |
| GET / PUT | `/settings/preferences` | Automatic reminder preferences | Session |
| POST | `/settings/password` | Change password (signs out all sessions) | Session |
| GET | `/settings/security` | Security rules summary | Session |
| POST | `/settings/security/pin` | Change PIN (signs out all sessions) | Session |
| POST | `/settings/security/logout-all` | Sign out all sessions | Session |

**Payments and banking operations**

| Method | Path | Description | Auth |
|---|---|---|---|
| POST | `/payment-verifications` | Issue a payment code for a transfer or peer payment | Session |
| POST | `/transfers` | Transfer between my accounts (code required) | Session |
| GET | `/transfers` | My recent transfers | Session |
| POST | `/payments/recipient` | Verify a recipient by username | Session |
| POST | `/payments` | Pay another user (PIN + code required) | Session |
| GET | `/payments` | My sent and received payments | Session |
| GET | `/banking/catalog` | Purchase categories and demo billers | Session |
| POST | `/banking/verifications` | Issue a code for a purchase, repayment or bill | Session |
| POST | `/banking/operations` | Execute a purchase, repayment or bill (PIN + code) | Session |
| GET | `/banking/operations` | My operation receipts | Session |
| GET | `/payees` | Saved recipients and billers | Session |
| POST | `/payees` | Save a recipient or biller | Session |
| PATCH | `/payees/{id}` | Edit a saved payee | Session |
| DELETE | `/payees/{id}` | Delete a saved payee | Session |

**Transactions, budgets and statements**

| Method | Path | Description | Auth |
|---|---|---|---|
| GET | `/transactions` | My transactions, optional `accountId` | Session |
| GET | `/transactions/search` | Filter, sort and page transactions | Session |
| GET | `/transactions/{id}` | Transaction detail | Session |
| GET | `/budgets?month=YYYY-MM` | Budgets with actual spend | Session |
| POST | `/budgets` | Create a budget | Session |
| PUT | `/budgets/{id}` | Update a budget | Session |
| DELETE | `/budgets/{id}` | Delete a budget | Session |
| GET | `/statements.csv?from=&to=` | Download a CSV statement | Session |

**Alerts, notifications and assistant**

| Method | Path | Description | Auth |
|---|---|---|---|
| GET | `/alerts` | My alert rules | Session |
| POST | `/alerts` | Create an alert rule | Session |
| PUT | `/alerts/{id}` | Update an alert rule | Session |
| PATCH | `/alerts/{id}` | Enable or disable an alert | Session |
| DELETE | `/alerts/{id}` | Delete an alert rule | Session |
| GET | `/notifications` | My inbox | Session |
| PATCH | `/notifications/{id}` | Mark read / resolved | Session |
| PATCH | `/notifications/read-all` | Mark all as read | Session |
| DELETE | `/notifications/{id}` | Delete a notification | Session |
| POST | `/notifications/test` | Create a test notification for an alert | Session |
| GET | `/assistant/status` | Assistant mode and whether it is configured | Session |
| POST | `/assistant/messages` | Ask the assistant a question | Session |

## Demo accounts

> **Demo data only.** These users, balances and credentials are synthetic and exist only for local demonstration.

| Name | Username | Password | Card PIN |
|---|---|---|---|
| Cheng-Yang Lee | `chengyang.lee` | `HikyuDemo2026!` | `1037` |
| Gospelhope David | `gospelhope.david` | `HikyuDemo2026!` | `5842` |
| Mingyu Fan | `mingyu.fan` | `HikyuDemo2026!` | `9061` |

Sign-in steps:
1. Enter the username and password.
2. Choose SMS or email. The six-digit code is shown on the page.
3. Enter the code and the card PIN.

If a demo user's password or PIN was changed in Settings, the login page hides the old default. Built-in demo users have a credit account; newly registered users start with Checking and Saving only.

## Testing

### Backend

The tests are integration tests against real PostgreSQL. They refuse to run unless the database name is `hikyu_bank_test`, because they create users and temporarily install triggers.

```bash
docker compose -p hikyu-bank-batch2-test -f compose.test.yaml up -d --wait database
```

```bash
cd backend
HIKYU_TEST_DB_URL=jdbc:postgresql://127.0.0.1:55432/hikyu_bank_test \
HIKYU_TEST_DB_USER=hikyu \
HIKYU_TEST_DB_PASSWORD=hikyu_test_only \
./mvnw test
```

93 tests in 6 classes:

| Class | Tests | Covers |
|---|---|---|
| `BankApiIntegrationTest` | 22 | Login/MFA, session expiry, write header, owner isolation, alerts, inbox, account opening |
| `BankingBatchIntegrationTest` | 20 | Purchases, credit limit, card lock, repayment, Bill Pay, payees, budgets, CSV, concurrency, rollback |
| `ExtensionIntegrationTest` | 19 | Transfers, idempotency, concurrent overdraw, search/pagination, settings, password/PIN change |
| `PaymentIntegrationTest` | 13 | Peer payments, code binding, lockout, replay, lock ordering, rollback |
| `PostgresConstraintTest` | 12 | Schema constraints, UUID keys, hashing, exact decimals |
| `OpenAiAdapterTest` | 7 | OpenAI adapter against a local stub: privacy, timeouts, errors, rate limit |

Packaged-JAR smoke test (build first, same test database variables):

```bash
cd backend
HIKYU_TEST_DB_URL=jdbc:postgresql://127.0.0.1:55432/hikyu_bank_test \
HIKYU_TEST_DB_USER=hikyu \
HIKYU_TEST_DB_PASSWORD=hikyu_test_only \
./mvnw package
```

```bash
cd backend
HIKYU_TEST_DB_URL=jdbc:postgresql://127.0.0.1:55432/hikyu_bank_test \
HIKYU_TEST_DB_USER=hikyu \
HIKYU_TEST_DB_PASSWORD=hikyu_test_only \
python3 tests/packaged_smoke.py
```

### Frontend

```bash
cd frontend
npm test
```

18 tests with the Node.js test runner: API client, rendering/escaping, form validation, demo hints and banking helpers. No `npm install` is needed.

Extra checks with mocked HTTP: `npm run test:dom` and `npm run test:bill-pay` need `jsdom`; `npm run test:browser` needs Playwright.

### Launcher scripts

```bash
python3 scripts/tests/test_startup.py
```

14 tests with stubbed Docker and Maven.

Recorded results and the manual checklist: [docs/TEST-RESULTS.md](docs/TEST-RESULTS.md), [docs/MANUAL-TESTS.md](docs/MANUAL-TESTS.md).

## Screenshots

<!-- Add images to docs/screenshots/ -->

![Login](docs/screenshots/login.png)
![Verification](docs/screenshots/verify.png)
![Dashboard](docs/screenshots/dashboard.png)
![Pay & Transfer](docs/screenshots/pay-transfer.png)
![Transactions](docs/screenshots/transactions.png)
![Budgets](docs/screenshots/budgets.png)

## Team

| Member | Role |
|---|---|
| Cheng-Yang Lee | Frontend |
| Mingyu Fan | Backend (Spring Boot) |
| Gospelhope David | API and documentation |

## Version history

The code at the repository root is the Spring Boot application described above (Maven version `5.0.0`, "V5 Batch 2"). Later course deliveries were built as separate low-code / workflow projects and are archived as ZIPs under `deliverables/`.

| Version | Where | Summary |
|---|---|---|
| V4 | `docs/v4-reference/` | Baseline: UUID schema, login with simulated MFA, accounts, alerts, inbox |
| V5 (Batch 1–2) | Repository root | Transfers, peer payments, payment codes, settings, registration, assistant, purchases, credit repayment, Bill Pay, cards, budgets, saved recipients, CSV export |
| V6 | [deliverables/hikyu-v6](deliverables/hikyu-v6/README.md) | Saltcorn low-code app, Flowable workflow, local classifier |
| V7 | [deliverables/hikyu-v7](deliverables/hikyu-v7/README.md) | Saltcorn + Flowable + Zapier integration (live Zapier/Google acceptance not completed) |
| V8 | [deliverables/hikyu-v8](deliverables/hikyu-v8/README.md) | Prompt-engineered support UI on the V7 source |
| V9 | [deliverables/hikyu-v9](deliverables/hikyu-v9/README.md) | Transaction filters (date, type, keyword) |
| **V10** | [deliverables/hikyu-v10](deliverables/hikyu-v10/README.md) | See below |

**V10** (latest delivery, ZIP only):
- **UI redesign** (`Hikyu_Bank_V10_UI_Redesign.zip`): Payment Exception Review use case, redesigned Saltcorn banking interface, V9 transaction filters, paging and CSV export kept.
- **Part 2** (`Hikyu_Bank_V10_Part2_Source.zip`): HTTPS entry point, least-privilege database access, two Saltcorn web replicas, health and metrics endpoints, a PostgreSQL ledger index, and a verification script.
- Setup and tests are in the README inside each ZIP. V10 does not change the Spring Boot code in this repository.

## About

### Logo

The logo (`frontend/assets/hikyu-pixiu.png`) is a **Pixiu (貔貅)**. It is used only as the project's name and emblem and has no special meaning.

### License

No `LICENSE` file is included yet.
