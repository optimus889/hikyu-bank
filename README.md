English | [简体中文](README.zh-CN.md)

# Hikyu Bank

A full-stack online banking simulator built with Spring Boot and PostgreSQL. It covers accounts, transfers, peer-to-peer payments, bill pay, card controls, budgets and statement export, with a focus on transactional correctness and layered backend design.

> Team project for **ITC6670** at Northeastern University (three members). All money, accounts, SMS/email codes and billers are simulated.

---

## Contents

- [Features](#features)
- [Tech Stack](#tech-stack)
- [Architecture](#architecture)
- [Backend Design Highlights](#backend-design-highlights)
- [Project Structure](#project-structure)
- [Running Locally](#running-locally)
- [Configuration](#configuration)
- [API](#api)
- [Testing](#testing)
- [Screenshots](#screenshots)
- [Team](#team)
- [Versions](#versions)

## Features

| Area | What it does |
|---|---|
| **Sign-in & registration** | Username/password, then a simulated SMS or email one-time code **plus** a four-digit card PIN. Self-service registration opens Checking and Saving accounts with synthetic balances. |
| **Accounts** | Checking, Saving and Credit accounts; open additional products; account nicknames. |
| **Transfers** | Move money between your own Checking and Saving accounts. Each transfer writes one receipt and two linked ledger legs. |
| **Peer-to-peer payments** | Pay another Hikyu user by username after recipient lookup; requires PIN and a payment code. |
| **Payment verification** | Payment codes are bound to a SHA-256 hash of the exact request (accounts, amount, note, idempotency key) and expire after a short window. A login code cannot authorize a payment. |
| **Cards, bill pay & credit** | Debit/credit card purchases, card lock/unlock, credit-card repayment, and bill payment to saved billers (electric, internet, water, rent). |
| **Saved payees & budgets** | Manage saved peer and biller recipients; monthly category budgets with spent/remaining. |
| **Transaction history & export** | Server-side filters (date, amount, type, account, category, text), sorting and pagination; CSV statement export. |
| **Reminders & notifications** | Low-balance and large-transaction rules fire inside the same database transaction as the payment and land in an in-app inbox. |
| **Settings** | Notification preferences, password change, PIN change and "sign out of all sessions". |
| **Assistant** | A rule-based spending assistant that summarizes balances and spending. It is read-only and cannot move money or run SQL. See [Assistant](#assistant). |

## Tech Stack

| Layer | Technology |
|---|---|
| Language / runtime | Java 17 |
| Framework | Spring Boot 3.5 (`spring-boot-starter-web`, `spring-boot-starter-jdbc`, `spring-boot-starter-validation`), `spring-security-crypto` (BCrypt) |
| Data access | Spring `JdbcTemplate` with hand-written, parameterized SQL (no JPA/ORM) |
| Database | PostgreSQL 17, schema managed by Flyway (8 migrations) |
| Frontend | HTML, CSS and vanilla JavaScript ES modules, served by Spring Boot from the same origin |
| Build | Maven Wrapper (`./mvnw`) |
| Testing | JUnit 5, `@SpringBootTest`, MockMvc, real PostgreSQL; Node.js `node:test` for the frontend |
| Infrastructure | Docker Compose for local PostgreSQL; Supabase for a cloud PostgreSQL option |

## Architecture

The backend follows the four-layer structure described in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Each layer only calls the one below it, and authoritative financial rules live in the application and database layers, never in the UI.

```mermaid
flowchart TB
    subgraph UI["UI layer"]
        FE["Static HTML / CSS / ES modules<br/>(frontend/)"]
        CTRL["REST controllers<br/>web.controller"]
        SEC["ApiSessionInterceptor<br/>ApiExceptionHandler"]
    end
    subgraph APP["Application layer"]
        SVC["Services<br/>TransferService · PaymentService · BankingService<br/>PaymentAuthorizationService · SecurityService · AuthService ..."]
        GW["AssistantGateway<br/>(RuleBasedAssistantGateway)"]
    end
    subgraph DAL["Data access layer"]
        REPO["Repositories<br/>JdbcTemplate + parameterized SQL"]
    end
    subgraph DB["Database"]
        PG[("PostgreSQL · schema hikyu<br/>Flyway V1–V8")]
    end
    FE -- "JSON over HTTP<br/>session cookie" --> SEC --> CTRL
    CTRL --> SVC
    SVC --> GW
    SVC --> REPO
    REPO --> PG
```

### Data model

The `hikyu` schema has 18 tables. All primary keys are `UUID` and all money columns are `NUMERIC`. The diagram shows the core tables only.

```mermaid
erDiagram
    users ||--o{ accounts : owns
    users ||--o{ transfers : initiates
    users ||--o{ peer_payments : "sends / receives"
    users ||--o{ financial_operations : initiates
    users ||--o{ saved_payees : saves
    users ||--o{ budgets : sets
    users ||--o{ payment_verifications : requests
    accounts ||--o{ transactions : "ledger legs"
    accounts ||--o| card_controls : "card state"
    accounts ||--o{ alerts : watches
    transfers ||--|{ transactions : "2 legs"
    peer_payments ||--|{ transactions : "2 legs"
    financial_operations ||--|{ transactions : produces
    saved_payees ||--o{ financial_operations : "bill payee"
    alerts ||--o{ notifications : triggers

    users {
        uuid id PK
        varchar username UK
        varchar password_hash
        varchar pin_hash
        bigint auth_version
    }
    accounts {
        uuid id PK
        uuid user_id FK
        varchar type
        numeric balance
        numeric credit_limit
        varchar status
    }
    transactions {
        uuid id PK
        uuid account_id FK
        numeric amount
        varchar kind
        uuid transfer_id FK
        uuid peer_payment_id FK
        uuid operation_id FK
    }
    transfers {
        uuid id PK
        uuid user_id FK
        uuid source_account_id FK
        uuid target_account_id FK
        numeric amount
        uuid idempotency_key
    }
    peer_payments {
        uuid id PK
        uuid sender_id FK
        uuid recipient_id FK
        numeric amount
        uuid idempotency_key
    }
    financial_operations {
        uuid id PK
        uuid user_id FK
        varchar kind
        numeric amount
        uuid payee_id FK
        uuid idempotency_key
    }
```

Other tables: `user_preferences`, `alert_events`, `peer_alert_events`, `financial_alert_events`, `notification_recipients` and `notification_account_links`.

## Backend Design Highlights

### Layering
- **Controllers** (`web.controller`) only bind and validate requests (`@Valid`, Bean Validation) and take the user ID from the session. They contain no business rules.
- **Services** (`application.service`) own workflows: ownership checks, amount and PIN rules, idempotency and alert evaluation.
- **Repositories** (`dataaccess`) own every SQL statement and row mapping. Core entities are accessed through interfaces in `dataaccess.repository`, and the JDBC implementations live in `dataaccess.postgresql`. Services never build SQL themselves.

### Transactions and row locking
- Every money-moving operation is a single `@Transactional` unit. It writes the receipt, both ledger legs, balance updates and any triggered notifications. If any step fails, the whole operation rolls back. A test deliberately breaks the second ledger leg to prove this.
- Contention is serialized with **`SELECT ... FOR UPDATE`**:
  1. Lock the user row first, so idempotency checks are serialized even across app instances.
  2. Lock both account rows `ORDER BY id`, giving a consistent lock order that avoids deadlocks between concurrent transfers.
- **Idempotency**: each request carries an `idempotency_key` that is unique per user. Replaying the same key returns the original receipt. Reusing it with a different payload returns `409 IDEMPOTENCY_CONFLICT`.
- **Database-level integrity** backs up the service checks:
  - Composite foreign keys such as `(user_id, account_id)` make it impossible to record a transfer against someone else's account.
  - `CHECK` constraints enforce non-negative balances and valid operation kinds.
  - A dedicated test class verifies these constraints directly against PostgreSQL.
- CSV statement export runs in a read-only `REPEATABLE READ` transaction, so each file is a consistent snapshot.

### Authentication and session security
- **Two-step sign-in**: the password is checked first, then a simulated one-time code **and** the four-digit PIN are required. Failed logins and code attempts are rate-limited.
- **Server-side sessions**: `ApiSessionInterceptor` guards every `/api/v1/**` route except `/auth/**` and `/health`.
  - Cookies are `HttpOnly` and `SameSite=Strict`.
  - The session ID is rotated after verification (`changeSessionId`).
  - Sessions expire after 30 minutes.
- **Revocation via `auth_version`**: the session stores the user's credential generation at sign-in. Every protected request compares it with `users.auth_version`. Changing the password or PIN, or using "sign out everywhere", increments the value and invalidates all existing sessions at once.
- **Hashing**: passwords and PINs are hashed with BCrypt (`spring-security-crypto`). Payment codes are stored only as hashes.
- **CSRF defense**: every write request must carry an `X-Hikyu-Request: web` header. No permissive CORS is configured, so a cross-origin page cannot add it without a preflight.

### Error handling
`ApiExceptionHandler` (`@RestControllerAdvice`) maps every failure to a uniform `{code, message}` JSON body with the right HTTP status:

| Source | Result |
|---|---|
| Domain `BankException` | `400` / `401` / `404` / `409` / `429` as raised |
| Bean Validation failures | `400` with readable messages |
| Malformed JSON or unknown fields | `400` (unknown fields are rejected by configuration) |
| `DataIntegrityViolationException` | `409` |
| Other database errors | Generic `503`, with no SQL or stack traces leaked |

### Parameterized SQL
All SQL is written by hand and executed through `JdbcTemplate` with `?` placeholders. User input is never concatenated into a query. Every business query is scoped by an owner predicate (`WHERE user_id = ?`), so a missing or foreign resource returns `404`.

### Assistant
The assistant runs behind an `AssistantGateway` interface. The default and only deployed implementation is `RuleBasedAssistantGateway`, a local rule engine that answers from the user's own accounts and transactions with no network calls.

An `OpenAiAssistantGateway` adapter exists only as a conditionally-enabled interface implementation (`HIKYU_AI_MODE=openai`). It was never configured or deployed, and **the system does not call any AI model**. Either way, the assistant is read-only: it cannot write SQL, move money or call any banking operation.

## Project Structure

```text
hikyu-bank/
├── backend/
│   ├── pom.xml                       # Maven build; packages ../frontend as static resources
│   ├── mvnw                          # Maven Wrapper
│   └── src/
│       ├── main/hikyubank/           # Java sources (non-standard root, configured in pom.xml)
│       │   ├── web/                  # controller/, security/ (ApiSessionInterceptor), error/ (ApiExceptionHandler), session/
│       │   ├── application/          # service/, auth/, dto/, model/, exception/, integration/ (AssistantGateway)
│       │   ├── dataaccess/           # repository/ (interfaces), postgresql/ (JdbcTemplate implementations)
│       │   ├── config/               # Spring configuration, migration guards
│       │   └── storage/              # Demo data seeder
│       ├── main/resources/
│       │   ├── application.yml
│       │   └── db/migration/         # Flyway V1__ … V8__
│       └── test/                     # JUnit 5 integration, constraint and adapter tests
├── frontend/                         # HTML pages, css/, js/ (api/, auth/, components/, views/), tests/
├── docs/                             # ARCHITECTURE.md, API.md, postman/, TEST-RESULTS.md, MANUAL-TESTS.md
├── scripts/                          # database.sh (launcher helpers), test-databases.sql, tests/
├── compose.yaml                      # Local PostgreSQL (uses a pre-existing named volume)
├── compose.test.yaml                 # Fresh, isolated PostgreSQL for demo and tests (port 55432)
├── start.sh / start.cmd              # Launchers: ./start.sh [local|cloud]
└── .env*.example                     # Configuration templates (no secrets)
```

## Running Locally

### Requirements
- **JDK 17+** (`java -version`). Maven is downloaded by the wrapper on first run.
- **Docker** with Docker Compose v2, for the local PostgreSQL.
- **Node.js 18+**, only to run the frontend tests.

### Quick start: fresh demo database (recommended for a new clone)

```sh
git clone https://github.com/optimus889/hikyu-bank.git
cd hikyu-bank
chmod +x start.sh backend/mvnw

# 1. Start an isolated PostgreSQL 17 on 127.0.0.1:55432 (new volume)
docker compose -p hikyu-bank-test -f compose.test.yaml up -d --wait database

# 2. Run the app; Flyway applies V1–V8 and demo profiles are seeded
cd backend
HIKYU_DB_URL=jdbc:postgresql://127.0.0.1:55432/hikyu_extension_demo \
HIKYU_DB_USER=hikyu HIKYU_DB_PASSWORD=hikyu_test_only \
./mvnw spring-boot:run
```

When the log shows `Started HikyuBankApplication`, open **http://localhost:8080/login.html**. The UI and API share one origin, so no separate frontend server is needed. Health check: `curl http://localhost:8080/api/v1/health`.

### Using the launcher

```sh
./start.sh local    # Docker PostgreSQL via compose.yaml, then ./mvnw spring-boot:run
./start.sh cloud    # Supabase PostgreSQL from .env.supabase (no Docker needed)
```

`compose.yaml` mounts an existing external volume (`hikyu-bank-project_hikyu_postgres_data`) and fails if that volume doesn't exist. On a fresh machine, either use the quick start above or create the volume first:

```sh
docker volume create hikyu-bank-project_hikyu_postgres_data
```

For cloud mode, copy `.env.supabase.example` to `.env.supabase` and fill in your own database credentials. Windows users can run `start.cmd local` or `start.cmd cloud`.

### Demo accounts

| User | Username | Password | PIN |
|---|---|---|---|
| Mingyu Fan | `mingyu.fan` | `HikyuDemo2026!` | `9061` |
| Cheng-Yang Lee | `chengyang.lee` | `HikyuDemo2026!` | `1037` |
| Gospelhope David | `gospelhope.david` | `HikyuDemo2026!` | `5842` |

After the password step, choose SMS or email. The six-digit code is shown on the page because delivery is simulated. Then enter the code and PIN. You can also create a new account with **Create a demo account**.

To stop: press `Ctrl+C`, then run `docker compose -p hikyu-bank-test -f compose.test.yaml down` (add `-v` to delete the data).

## Configuration

Settings come from environment variables. The launchers read them from literal `KEY=VALUE` files that are git-ignored. Copy a template to get started:

| Template | Copy to | Used by |
|---|---|---|
| [`.env.local.example`](.env.local.example) | `.env.local` | `./start.sh local` |
| [`.env.supabase.example`](.env.supabase.example) | `.env.supabase` | `./start.sh cloud` |
| [`.env.extensions.example`](.env.extensions.example) | `.env.extensions` | Assistant and migration flags |
| [`.env.example`](.env.example) | `.env` | Fallback for local mode |

| Variable | Purpose | Required | Default / example |
|---|---|---|---|
| `HIKYU_DB_URL` | JDBC URL of the PostgreSQL database | Cloud mode / manual run | `jdbc:postgresql://localhost:5432/hikyu_bank` |
| `HIKYU_DB_USER` | Database user | Cloud mode | `hikyu` |
| `HIKYU_DB_PASSWORD` | Database password | Cloud mode | Local demo default only; set your own |
| `HIKYU_DB_NAME`, `HIKYU_DB_PORT` | Local Docker database name and port (launcher builds the URL) | No | `hikyu_bank`, `5432` |
| `SUPABASE_DB_HOST` / `_PORT` / `_NAME` / `_USER` / `_PASSWORD` | Alternative to `HIKYU_DB_URL` for Supabase | No | `YOUR_SESSION_POOLER_HOST` … |
| `PORT` | HTTP port | No | `8080` |
| `SERVER_ADDRESS` | Bind address | No | `127.0.0.1` |
| `HIKYU_SEED_ENABLED` | Seed the three demo profiles on startup | No | `true` |
| `HIKYU_DEMO_PASSWORD` | Password for seeded demo profiles | No | `HikyuDemo2026!` |
| `HIKYU_EXTENSION_MIGRATION_APPROVED` | Allow upgrading an existing older database to the V5 schema | No | `false` |
| `HIKYU_UUID_MIGRATION_APPROVED` | Allow the one-time integer-to-UUID migration on an existing cloud database | No | `false` |
| `HIKYU_AI_MODE` | Assistant implementation; `demo` = rule engine | No | `demo` |
| `HIKYU_AI_KEY`, `HIKYU_AI_MODEL`, `HIKYU_AI_URL`, … | Reserved for the unused OpenAI adapter; leave blank | No | *(blank)* |
| `HIKYU_TEST_DB_URL` / `_USER` / `_PASSWORD` | Test database (must be named `hikyu_bank_test`) | For `./mvnw test` | See [Testing](#testing) |

Never commit real `.env*` files. `.gitignore` excludes everything except the `*.example` templates.

## API

Base path is `/api/v1`. Requests and responses are JSON (except the CSV export), and authentication uses the session cookie. All write requests need the header `X-Hikyu-Request: web`. Errors use the shape `{ "code": "...", "message": "..." }`.

| Method | Path | Description | Auth |
|---|---|---|---|
| GET | `/health` | Liveness and storage mode | No |
| POST | `/auth/register` | Register a user (password + PIN); opens demo accounts | No |
| POST | `/auth/login` | Verify username/password → challenge | No |
| POST | `/auth/code` | Issue a simulated SMS/email code | No |
| POST | `/auth/verify` | Verify code + PIN → session | No |
| GET | `/auth/session` | Current session profile | Session cookie |
| POST | `/auth/logout` | End current session | No |
| GET | `/auth/demo-profiles` | Public demo profile hints | No |
| GET | `/accounts` · `/accounts/{id}` | List / get own accounts | Yes |
| GET | `/accounts/products` | Products available to open | Yes |
| POST | `/accounts` | Open a new account | Yes |
| PATCH | `/accounts/{id}/nickname` | Rename an account | Yes |
| POST | `/payment-verifications` | Issue a payment code bound to a transfer or peer payment | Yes |
| POST | `/transfers` | Own-account transfer (requires payment code) | Yes |
| GET | `/transfers` | Recent transfer receipts | Yes |
| POST | `/payments/recipient` | Look up a peer recipient by username | Yes |
| POST | `/payments` | Peer-to-peer payment (PIN + payment code) | Yes |
| GET | `/payments` | Sent and received peer payments | Yes |
| GET | `/banking/catalog` | Spending categories and billers | Yes |
| POST | `/banking/verifications` | Issue a code for a purchase, repayment or bill | Yes |
| POST | `/banking/operations` | Execute purchase / credit repayment / bill payment | Yes |
| GET | `/banking/operations` | Recent operation receipts | Yes |
| GET · POST | `/payees` | List / create saved payees | Yes |
| PATCH · DELETE | `/payees/{id}` | Edit / soft-delete a payee | Yes |
| GET | `/cards` | Card controls | Yes |
| PATCH | `/cards/{id}` | Lock / unlock a card | Yes |
| GET · POST | `/budgets` | List (by month) / create budgets | Yes |
| PUT · DELETE | `/budgets/{id}` | Update / delete a budget | Yes |
| GET | `/statements.csv` | CSV statement export | Yes |
| GET | `/transactions` | Transactions (optional `accountId`) | Yes |
| GET | `/transactions/search` | Filtered, sorted, paginated search | Yes |
| GET | `/transactions/{id}` | Transaction detail | Yes |
| GET · POST | `/alerts` | List / create reminder rules | Yes |
| PATCH · PUT · DELETE | `/alerts/{id}` | Toggle / update / delete a rule | Yes |
| GET | `/notifications` | Inbox | Yes |
| PATCH | `/notifications/{id}` · `/notifications/read-all` | Mark read | Yes |
| DELETE | `/notifications/{id}` | Delete a notification | Yes |
| POST | `/notifications/test` | Create a test notification | Yes |
| GET · PUT | `/settings/preferences` | Notification preferences | Yes |
| POST | `/settings/password` | Change password (revokes sessions) | Yes |
| GET | `/settings/security` | PIN/session rules | Yes |
| POST | `/settings/security/pin` | Change PIN (revokes sessions) | Yes |
| POST | `/settings/security/logout-all` | Sign out all sessions | Yes |
| GET | `/assistant/status` | Assistant mode | Yes |
| POST | `/assistant/messages` | Ask the rule-based assistant | Yes |

Request and response contracts are in [docs/API.md](docs/API.md). A Postman collection and environment are in [docs/postman/](docs/postman/).

## Testing

The backend tests run against a **real PostgreSQL database**, not an in-memory substitute. To keep test data away from your app database, the tests refuse to run unless the database is named `hikyu_bank_test`.

```sh
# Test database (creates hikyu_bank_test on port 55432)
docker compose -p hikyu-bank-test -f compose.test.yaml up -d --wait database

# Backend: 93 tests
cd backend
HIKYU_TEST_DB_URL=jdbc:postgresql://127.0.0.1:55432/hikyu_bank_test \
HIKYU_TEST_DB_USER=hikyu HIKYU_TEST_DB_PASSWORD=hikyu_test_only \
./mvnw test

# Frontend: 18 tests
cd ../frontend
npm test

# Launcher script tests: 14 tests
cd ..
python3 scripts/tests/test_startup.py
```

| Suite | Tests | Scope |
|---|---|---|
| API integration (`BankApiIntegrationTest`, `ExtensionIntegrationTest`, `PaymentIntegrationTest`, `BankingBatchIntegrationTest`) | 74 | `@SpringBootTest` + MockMvc end-to-end through HTTP: auth flow, session revocation, ownership isolation, transfers, peer payments, payment codes, idempotent replay and conflicts, concurrent transfers and overdraw races, forced-failure rollback, card locks, credit limits, bill pay, budgets, CSV export |
| PostgreSQL constraints (`PostgresConstraintTest`) | 12 | Schema-level guarantees: foreign keys, `CHECK`s, uniqueness, non-negative balances |
| AI adapter (`OpenAiAdapterTest`) | 7 | Configuration guards and error mapping of the unused adapter, against a mocked HTTP client |
| Frontend (`node:test`) | 18 | API client, form validation, rendering and banking view logic |

Detailed results are in [docs/TEST-RESULTS.md](docs/TEST-RESULTS.md), and manual acceptance steps are in [docs/MANUAL-TESTS.md](docs/MANUAL-TESTS.md).

## Screenshots

| Sign-in | Overview |
|---|---|
| ![Sign-in page](docs/screenshots/sign-in.png) | ![Overview dashboard](docs/screenshots/overview.png) |

| Pay & Transfer | Transaction history |
|---|---|
| ![Pay & Transfer](docs/screenshots/pay-transfer.png) | ![Transaction history](docs/screenshots/transactions.png) |

## Team

| Member | Role |
|---|---|
| **Cheng-Yang Lee** | Frontend |
| **Mingyu Fan** | Backend |
| **Gospelhope David** | API and documentation |

## Versions

**V5 is the final version of the core system** and is what this branch contains. V6–V10 were course deliverables that deployed the system onto low-code platforms (Saltcorn, Flowable, Zapier, etc.). They are preserved on the [`course-deliverables`](https://github.com/optimus889/hikyu-bank/tree/course-deliverables) branch and the [`course-archive-v10`](https://github.com/optimus889/hikyu-bank/tree/course-archive-v10) tag.
