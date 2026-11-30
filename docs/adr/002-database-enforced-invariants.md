# ADR 002: Invariants Enforced in Database

## Status
Proposed

## Context
A financial ledger must maintain strict invariants:
- Transactions must balance (sum to zero).
- Ledger entries must never be modified or deleted.
- Non-negative accounts must not overdraft.

## Decision
We will enforce these invariants using PostgreSQL features:
1. **Triggers**: To block `UPDATE` and `DELETE` on entries.
2. **Deferred Constraint Triggers**: To verify that the sum of entries for a transaction equals zero across all involved currencies before a commit.
3. **Check Constraints**: To ensure amounts are always positive.
4. **Transactions**: To ensure balance updates and entry insertions happen atomically.

## Rationale
Application code can have bugs, race conditions, or be bypassed by direct database access. By enforcing these rules at the schema level, the database acts as a final "safety net" that guarantees data integrity regardless of the client connecting to it.

## Consequences
- **Correctness**: Higher confidence in financial data integrity.
- **Performance**: Minor overhead for trigger execution on writes.
- **Portability**: The logic is tied to PostgreSQL, but for a high-integrity ledger, this is an acceptable trade-off.
