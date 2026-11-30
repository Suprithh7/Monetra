# ADR 003: Pessimistic vs Optimistic Locking vs Serializable Isolation

## Status
Proposed / Decided

## Context
Moneta requires high throughput and strict data integrity for financial transfers. We need to choose a concurrency control strategy to handle concurrent transfers between the same accounts and prevent race conditions on balances.

## Options Considered

### 1. Pessimistic Locking (`SELECT ... FOR UPDATE`)
*   **Mechanism**: Explicitly lock the rows (accounts) involved in a transaction at the start. Other transactions must wait.
*   **Pros**:
    *   Predictable performance under low-to-moderate contention.
    *   Easy to reason about; locks are held for the duration of the transaction.
    *   Works well with the `SERIALIZABLE` or `READ COMMITTED` isolation level if row-level locks are used.
*   **Cons**:
    *   Risk of deadlocks if multiple transactions lock rows in different orders.
    *   Requires careful ordering (sorting account IDs) to prevent deadlocks, as implemented in the `transfer` function.
*   **Verdict**: **CHOSEN**. We chose this because it integrates naturally with our existing `account_balances` cached projection and the `version` column update pattern. The deterministic ordering (smaller account ID first) tames the deadlock risk.

### 2. Optimistic Locking (Version Column)
*   **Mechanism**: Read the row, compute new values, and `UPDATE` only if the `version` matches the value read at the start. If it doesn't match, retry.
*   **Pros**:
    *   No deadlocks.
    *   Higher throughput under very low contention (no waiting).
*   **Cons**:
    *   **"Lost Update" risk on balance**: If two transfers read balance 100, both subtract 10, and both `UPDATE` where version=X, the final balance might be 80 instead of 90 (or 100 depending on order) depending on SQL semantics. We would need to ensure the `UPDATE` adds/subtracts from the current DB value rather than setting it, but that is error-prone.
    *   Retry loops can get complex when combining with zero-sum entry validation.
*   **Verdict**: Rejected for the core `account_balances` update because guaranteeing correctness with simple "set balance = X" updates is harder than the pessimistic approach with explicit locks and arithmetic.

### 3. SERIALIZABLE Isolation
*   **Mechanism**: Run all transactions under the `SERIALIZABLE` isolation level. PostgreSQL detects anomalies (phantoms, skew) and aborts the transaction with a `40001` error, forcing a retry.
*   **Pros**:
    *   Highest correctness guarantees.
    *   No need for explicit `FOR UPDATE` locks in many cases; the DB handles serialization.
*   **Cons**:
    *   Higher abort rates under contention. Retries are mandatory.
    *   Application logic must be idempotent and handle the `40001` error.
    *   Can still deadlock on retries.
*   **Verdict**: Used **in conjunction** with Pessimistic Locking. Our `withTransaction` helper sets `ISOLATION LEVEL SERIALIZABLE`. The `FOR UPDATE` locks ensure that the specific rows we care about are protected from *concurrent* modification even if the serialization layer detects a conflict later, providing a robust "belt and suspenders" approach.

## Decision
We will use **Pessimistic Locking with Deterministic Ordering** as the primary mechanism, running under **SERIALIZABLE** isolation.

*   **Why**: This gives us the best of both worlds. The `FOR UPDATE` locks prevent two concurrent transactions from even starting the balance calculation on the same accounts if they overlap, preventing the "read-modify-write" race condition. The `SERIALIZABLE` layer catches any edge cases or anomalies that row locks might miss (like phantom reads if we were querying ranges, though less relevant here). The deterministic ordering (`ORDER BY account_id` in the lock query) ensures that if Thread A locks Account 1 then 2, and Thread B also needs both, they will lock in the same order, preventing deadlocks.

## Consequences
*   **Latency**: Concurrent transfers between the same pair of accounts will be serialized (one waits for the other). This is acceptable for financial data.
*   **Complexity**: Added the ordering logic in `transfer()` and the retry loop in `withTransaction()`.
*   **Correctness**: Guarantees that balances are never corrupted by race conditions, and the ledger remains balanced.
