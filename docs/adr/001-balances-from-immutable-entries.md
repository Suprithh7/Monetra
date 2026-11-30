# ADR 001: Balances Derived from Immutable Entries

## Status
Proposed

## Context
We need to track user balances and transaction history for the Monetra ledger system. In financial systems, the history of events (entries) is the ultimate source of truth, but we also need fast access to current balances.

## Decision
We will treat the `entries` table as an immutable, append-only source of truth. 
1. The balance of an account at any point in time is the sum of its credits minus the sum of its debits (or vice versa depending on account type).
2. We will maintain a `account_balances` table as a materialized projection of these entries for performance.
3. Immutability will be enforced at the database level to prevent historical record tampering.

## Consequences
- **Auditability**: We can always reconstruct the balance from the ledger history.
- **Performance**: Reads are O(1) from the balance table, while the ledger provides the audit trail.
- **Complexity**: We must ensure the `account_balances` table stays in sync with `entries` via atomic transactions or triggers.
