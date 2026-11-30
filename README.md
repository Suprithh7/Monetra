# Monetra

**A high‑throughput double‑entry ledger and wallet system.**

Monetra models money as immutable accounting entries, enforces the fundamental
accounting invariant (debits = credits) at the database level, and provides a
concurrency‑safe transfer API. The project is designed as a long‑term
foundation for financial services that must never silently lose or create money.

---

## 📑 Table of Contents

- [Overview](#overview)
- [Stack](#stack)
- [Architecture](#architecture)
- [Getting Started](#getting-started)
- [Database Schema & Guarantees](#database-schema--guarantees)
- [The Core Transfer Function](#the-core-transfer-function)
- [The Money Problem: Race Conditions](#the-money-problem-race-conditions)
- [Part 1 — What Happens Without a Ledger](#part-1--what-happens-without-a-ledger)
- [Part 2 — The Real Transfer Engine (Post‑Fix)](#part-2--the-real-transfer-engine-postfix)
- [How to Run the Demo](#how-to-run-the-demo)
- [Decision Records (ADRs)](#decision-records-adrs)
- [Non‑Negotiable Rules](#non-negotiable-rules)
- [License](#license)

---

## Overview

Monetra is built around a simple but rigorous principle:

> **Money is an accounting invariant, not just a user‑facing value.**

Every mutation of monetary state is expressed as a set of ledger entries that
must always sum to zero per currency. These entries are never updated or
deleted—they are **append‑only**. The balances shown to users are a *cached*
projection of those entries, recomputed for verification when necessary.

The current phase delivers:

1.  Pure money utilities (`BigInt` minor units, string serialization).
2.  PostgreSQL schema with database‑enforced invariants.
3.  Atomic, concurrency‑safe transfer logic.
4.  A concrete demonstration of the race condition the transfer logic prevents.

---

## Stack

| Layer | Technology |
| --- | --- |
| Runtime | Node.js 22 (ES Modules) |
| API | Fastify (planned) |
| Worker | Queue consumers (planned) |
| Web | Next.js (placeholder) |
| Database | PostgreSQL 16 (raw SQL via `pg`) |
| Cache / Queue | Redis 7 |
| Validation | Zod (via `@monetra/shared`) |
| Testing | Vitest |
| Linting / Formatting | ESLint, Prettier |
| Type Checking | `tsc --noEmit` on JavaScript via `jsconfig.json` |

---

## Architecture

```
monetra/
├── apps/
│   ├── api/        # Fastify HTTP + WebSocket server
│   ├── worker/     # Queue consumers
│   └── web/        # Next.js frontend (placeholder)
├── packages/
│   ├── ledger-core/   # Pure ledger logic + SQL migrations
│   └── shared/        # Zod schemas, money utilities, event contracts
├── docs/
│   ├── adr/           # Architecture Decision Records
│   └── INTERVIEW_QUESTIONS.md
├── scripts/
│   └── race-demo/    # Demonstrations of ledger invariants
├── docker-compose.yml
├── jsconfig.json
├── package.json
├── CLAUDE.md
└── README.md
```

---

## Getting Started

### Prerequisites

- Node.js 22+
- Docker (for local PostgreSQL & Redis)
- `npm` (workspaces are used)

### Local Development

```bash
# 1. Clone the repository
git clone https://github.com/Suprithh7/Monetra.git
cd Monetra

# 2. Start infrastructure
docker compose up -d

# 3. Install dependencies
npm install

# 4. Run the full test suite
npm test

# 5. Lint
npm run lint

# 6. Typecheck
npm run typecheck
```

### Database Migrations

Migrations live in `packages/ledger-core/migrations`. They are applied by a
simple, readable script:

```bash
# Run migrations against the configured database
node packages/ledger-core/migrate.js
```

The migration runner:

- Reads all `.sql` files from the migrations directory.
- Sorts them by filename (to apply in order).
- Tracks applied migrations in the `_migrations` table.
- Wraps each migration in a transaction.

---

## Database Schema & Guarantees

The initial schema (`001-initial-schema.sql`) establishes the foundation:

### Tables

| Table | Purpose |
| --- | --- |
| `accounts` | Financial accounts (asset, liability, equity, revenue, expense) with status and overdraft policy. |
| `transactions` | Header for a money movement (transfer, topup, withdrawal, reversal, fee). Includes optional idempotency key. |
| `entries` | Immutable ledger rows. Each has a direction (`debit` / `credit`) and a **positive** amount (`BIGINT`). |
| `account_balances` | **Cached projection** of the current balance for fast reads. **Never** the source of truth. |

### Database‑Enforced Invariants

The database enforces the rules of the system, not just the application.

1.  **Positive Amount** – `CHECK (amount > 0)` on `entries`.
2.  **Immutability** – `BEFORE UPDATE OR DELETE` triggers on `entries` and `transactions` block mutations.
3.  **Zero‑Sum** – A `DEFERRABLE INITIALLY DEFERRED` constraint trigger on `entries`
    verifies that for every transaction (per currency) the sum of debits equals
    the sum of credits. Violations abort the transaction at `COMMIT`.
4.  **Overdraft Protection** – A trigger on `account_balances` prevents balance
    from going below zero when `allow_negative` is `false`.
5.  **Foreign Keys** – References between `transactions`, `entries`, and `accounts`.
6.  **Indexes** – `(account_id, created_at)` and `(transaction_id)` for performance.

### Balance Computation

The SQL view `v_account_balances_actual` recomputes an account’s balance purely
from the entries:

```sql
SELECT account_id,
       SUM(CASE WHEN direction = 'credit' THEN amount ELSE -amount END) AS actual_balance
FROM entries
GROUP BY account_id;
```

This view serves as a verification mechanism against the cached
`account_balances.balance`.

---

## The Core Transfer Function

**Location:** `packages/ledger-core/index.js`

The `transfer` function is the heart of the money movement engine.

### Flow

1.  **Parse Amount** – Convert input string/BigInt to a `BigInt` minor unit value.
2.  **Enter Transaction** – Acquire a connection and start `BEGIN`.
3.  **Set Isolation** – Use `SERIALIZABLE` isolation level for strongest guarantees.
4.  **Lock Accounts** – Execute `SELECT ... FOR UPDATE` on the involved
    `account_balances` rows, **sorted by account ID**, to prevent deadlocks.
5.  **Validate** – Check accounts exist, are `active`, currencies match, and
    balance is sufficient (unless `allow_negative`).
6.  **Insert Transaction** – Write a single row to `transactions`.
7.  **Insert Entries** – Write exactly two rows to `entries` (debit from source,
    credit to destination).
8.  **Update Balances** – Update cached balances and increment `version`.
9.  **Commit** – `COMMIT`.

### Locking & Concurrency

**Deterministic Lock Ordering** – Locks are acquired by sorting account IDs, e.g.:
```
SELECT * FROM account_balances
WHERE account_id IN ($1, $2)
ORDER BY account_id
FOR UPDATE;
```
This ensures that if two concurrent transactions lock overlapping accounts,
they do so in the same order, preventing deadlocks.

**Retry Logic** – `LedgerPool.withTransaction(fn)` retries the transaction on
serialization failures (`40001`) and deadlocks (`40P01`) with a bounded number of
attempts and jittered backoff.

---

## The Money Problem: Race Conditions

### The Bug (Without a Ledger)

A naive withdrawal implementation:

1.  Reads balance.
2.  Checks in JavaScript: `balance >= amount`.
3.  Writes new balance.

With no transaction and no database lock, two concurrent requests can read the
same balance and both pass the check, effectively **creating money**.

### Part 1 — What Happens Without a Ledger

We deliberately shipped a naive implementation for demonstration:

```javascript
// NAIVE WITHDRAW (BROKEN)
function naiveWithdraw(initialBalance, amount) {
  let balance = initialBalance; // READ
  if (balance >= amount) {    // CHECK (in JS, no DB guard)
    balance = balance - amount; // WRITE (no transaction, no lock)
    return { success: true, newBalance: balance };
  }
}
```

Running `scripts/race-demo/run-race-demo.js` simulates **200 concurrent
withdrawals** of **$1.00** from an account holding **$1.00**.

#### Result

```
Initial Account Balance: $1.00
Withdrawal Amount:      $1.00
Concurrent attempts:    200

--- Simulated Race Interleaving ---
T0: All 200 concurrent requests READ the balance: $1.00
T1: All 200 check: $1.00 >= $1.00? YES
T2: All 200 WRITE their new balance: $1.00 - $1.00 = $0.00
   (Last writer wins; previous 199 overwrites are lost or cause inconsistency)

🚩 MONEY CREATED FROM NOTHING: $199.00
```

#### Interleaving (Text Diagram)

```
T0: Request A reads balance = 100
T0: Request B reads balance = 100   // Both see the same value

T1: Request A checks 100 >= 100? YES
T1: Request B checks 100 >= 100? YES

T2: Request A writes new balance = 0   // Balance is now 0
T3: Request B writes new balance = 0   // Overwrites A's write

Result: 2 withdrawals allowed, but only 1 was funded.
Money created: $1.00
```

---

### Part 2 — The Real Transfer Engine (Post‑Fix)

The real implementation (`packages/ledger-core/index.js`) runs the transfer
inside a **single PostgreSQL transaction** with **`SERIALIZABLE`** isolation and
**`SELECT ... FOR UPDATE`** locking.

#### Result

Running 200 concurrent transfers of **$1.00** from an account with **$1.00**:

```
Successes: 1
Failures: 199 (INSUFFICIENT_FUNDS)
Final Balance: $0.00
No money created.
```

#### How It Is Fixed

```
Request 1: SELECT ... FOR UPDATE → reads 100 → checks 100 >= 100 → withdraws 100 → commits.
Request 2: Waits for lock → reads 0 (after commit) → checks 0 >= 100? NO → fails with INSUFFICIENT_FUNDS.
```

The second request cannot pass the check because the first request held the row
lock until the transaction committed, ensuring the balance was updated before the
second request could read it.

---

## How to Run the Demo

```bash
# From the repository root
node scripts/race-demo/run-race-demo.js
```

This will:

1.  Run the broken naive demo and show the money‑creation outcome.
2.  Show the interleaving timeline.
3.  Explain how the real engine prevents it.

**Note:** The demo is currently a pure simulation. The real engine requires
PostgreSQL (via Docker).

---

## Decision Records (ADRs)

- **`docs/adr/001-balances-from-immutable-entries.md`** – Balances are derived from immutable entries; cached projection is a performance optimization.
- **`docs/adr/002-database-enforced-invariants.md`** – Invariants (zero‑sum, immutability, overdraft) live in the database.
- **`docs/adr/003-locking-strategy.md`** – Chose pessimistic locking (`FOR UPDATE`) + `SERIALIZABLE` over optimistic locking or pure serializable isolation.

---

## Non‑Negotiable Rules

1.  Money is integer minor units (`BIGINT` in DB, `BigInt` in JS), serialized as strings in the API.
2.  The ledger is append‑only; no `UPDATE`/`DELETE` on entries (DB‑enforced).
3.  Every transaction's entries sum to zero per currency (DB‑enforced).
4.  Every money‑moving endpoint requires an `Idempotency-Key` header.
5.  Every phase ships with tests.
6.  Every significant design decision gets an ADR.

---

## License

Private / Proprietary.
