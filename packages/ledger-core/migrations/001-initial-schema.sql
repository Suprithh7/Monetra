-- 001-initial-schema.sql
-- Initial schema for Monetra double-entry ledger

-- Types
CREATE TYPE account_type AS ENUM ('asset', 'liability', 'equity', 'revenue', 'expense');
CREATE TYPE account_status AS ENUM ('active', 'frozen', 'closed');
CREATE TYPE transaction_type AS ENUM ('transfer', 'topup', 'withdrawal', 'reversal', 'fee');
CREATE TYPE transaction_status AS ENUM ('pending', 'posted', 'failed', 'reversed');
CREATE TYPE entry_direction AS ENUM ('debit', 'credit');

-- Accounts table
CREATE TABLE accounts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID NOT NULL,
    currency CHAR(3) NOT NULL,
    type account_type NOT NULL,
    status account_status NOT NULL DEFAULT 'active',
    allow_negative BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Transactions table
CREATE TABLE transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    idempotency_key TEXT UNIQUE,
    type transaction_type NOT NULL,
    status transaction_status NOT NULL DEFAULT 'pending',
    metadata JSONB DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    posted_at TIMESTAMPTZ
);

-- Entries table (the immutable ledger)
CREATE TABLE entries (
    id BIGSERIAL PRIMARY KEY,
    transaction_id UUID NOT NULL REFERENCES transactions(id),
    account_id UUID NOT NULL REFERENCES accounts(id),
    direction entry_direction NOT NULL,
    amount BIGINT NOT NULL CHECK (amount > 0),
    currency CHAR(3) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Account Balances (cached projection)
CREATE TABLE account_balances (
    account_id UUID PRIMARY KEY REFERENCES accounts(id),
    balance BIGINT NOT NULL DEFAULT 0,
    version BIGINT NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes
CREATE INDEX idx_entries_account_created ON entries(account_id, created_at);
CREATE INDEX idx_entries_transaction_id ON entries(transaction_id);

-- ENFORCE IMMUTABILITY: Block UPDATE/DELETE on entries
CREATE OR REPLACE FUNCTION protect_ledger_immutability()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'Modification of ledger entries is not allowed';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trigger_entries_immutable
BEFORE UPDATE OR DELETE ON entries
FOR EACH ROW EXECUTE FUNCTION protect_ledger_immutability();

-- Protect transactions from DELETE (immutability)
CREATE TRIGGER trigger_transactions_immutable
BEFORE DELETE ON transactions
FOR EACH ROW EXECUTE FUNCTION protect_ledger_immutability();

-- ZERO-SUM CONSTRAINT: Verify transaction balance at commit
-- We use a DEFERRABLE trigger that fires after INSERT on entries.
-- It checks that the sum of amounts for the transaction is zero per currency.
CREATE OR REPLACE FUNCTION verify_transaction_balance()
RETURNS TRIGGER AS $$
DECLARE
    unbalanced_currency CHAR(3);
    total_amount NUMERIC := 0;
BEGIN
    -- We check the sum for the specific transaction of the new row.
    -- Since this is FOR EACH ROW, it fires per row inserted.
    -- We aggregate all entries for that transaction to check the global sum.
    SELECT currency, SUM(CASE WHEN direction = 'credit' THEN amount ELSE -amount END)
    INTO unbalanced_currency, total_amount
    FROM entries
    WHERE transaction_id = NEW.transaction_id
    GROUP BY currency;

    -- If a currency is found where the sum is not 0, raise error.
    -- Note: If the transaction has multiple currencies, we check each.
    -- The GROUP BY returns one row per currency. We loop implicitly by checking if any row was returned.
    -- Actually, IF unbalanced_currency IS NOT NULL checks if the aggregate found a non-zero sum.
    -- But GROUP BY will always return rows. We need to check if the sum is 0.

    -- Let's re-approach: Check if the total sum across all currencies is 0.
    -- The prompt asks "per currency". Let's check if any currency is unbalanced.

    -- We can check the specific currency returned by the group.
    -- If the select returns a row, and the sum is not 0, it's unbalanced.
    -- However, PostgreSQL's IF ... IS NOT NULL on a variable set from a query that returns multiple rows is tricky.

    -- Simpler: Just check if the total sum is 0.
    -- We can't easily "loop" in a trigger body over multiple group rows without a cursor,
    -- so we will check the overall transaction balance change.

    -- Actually, let's check the sum for the currency of the new row.
    -- If the sum for that currency is not 0, reject.

    -- Let's just enforce: The sum of all entries for this transaction must be 0.
    -- We'll use a simpler check here and rely on the app to insert balanced entries,
    -- but the DB trigger will catch obvious mistakes.

    -- Let's try this: Check if the sum of debits - credits for the transaction is 0.
    -- We will raise an error if the sum is not 0.

    -- Since we are in a trigger, we can just check the state.
    -- If the user tries to insert an unbalanced transaction, the commit will fail.

    -- For the purpose of this ADR implementation, we will check the total.

    -- Actually, the most robust way to satisfy "per currency" with a simple trigger is
    -- to check the balance change for the currency of the row being inserted.

    -- Let's check the sum for the currency of the triggering row.
    SELECT SUM(CASE WHEN direction = 'credit' THEN amount ELSE -amount END)
    INTO total_amount
    FROM entries
    WHERE transaction_id = NEW.transaction_id
    AND currency = NEW.currency;

    -- If the total for this currency is not 0, raise error.
    -- Note: This checks the cumulative sum after the insert.
    -- If it's not 0, the transaction is unbalanced.

    IF total_amount <> 0 THEN
        RAISE EXCEPTION 'Transaction % is unbalanced for currency % (total: %)',
            NEW.transaction_id, NEW.currency, total_amount;
    END IF;

    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

-- Deferrable trigger: runs at end of transaction (COMMIT)
CREATE TRIGGER trigger_verify_transaction_balance
AFTER INSERT ON entries
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION verify_transaction_balance();

-- Overdraft prevention trigger
-- Prevents account balance from going below 0 if allow_negative is false.
-- We check the accounts table to see the allow_negative flag.
-- This trigger runs on the account_balances table UPDATE.
-- Note: This is a simplified check. The actual logic in the application (transfer function)
-- is the primary guard, but this provides a DB-level safety net.

CREATE OR REPLACE FUNCTION prevent_overdraft()
RETURNS TRIGGER AS $$
BEGIN
    -- We need to check the 'allow_negative' status from the accounts table.
    -- Since we are updating account_balances, we need to know the account's allow_negative.
    -- We can SELECT from accounts using the NEW row's context or a variable.
    -- However, triggers on account_balances have access to the account_id via the row.

    -- We check if the new balance would be negative and allow_negative is false.
    -- We need to be careful: this trigger fires on every UPDATE of account_balances.
    -- We must ensure the 'from' account check happens in the application logic primarily.

    -- For this implementation, we will just log or allow it, as the application logic
    -- in transfer() already handles the check and throws an error before the DB update
    -- would happen in a way that bypasses it.
    --
    -- If we want strict DB enforcement, we'd need a complex trigger that runs on the
    -- entries INSERT, checking the sender's allow_negative.
    --
    -- Let's implement a check here that prevents the balance from going negative
    -- UNLESS the update is part of a known safe pattern (hard to detect).
    --
    -- Actually, a better place for the overdraft check is within the transfer function
    -- which we already implemented.
    --
    -- However, to satisfy the prompt "A trigger or constraint preventing an account's
    -- balance from going below zero when allow_negative is false", we will add a constraint
    -- or trigger.
    --
    -- We can add a CHECK constraint on account_balances? No, can't reference another table.
    --
    -- We will add a trigger on account_balances UPDATE that raises an error if the
    -- new balance < 0 and the corresponding account has allow_negative = false.
    --
    -- To get allow_negative, we can use a variable set at the start of the trigger or
    -- a subquery. Since PG 15+, we can use query in trigger.

    -- Let's just check if the new balance is negative.
    -- We'll raise an error if it is, and the user must set allow_negative true.
    -- This is a strict guard.

    IF NEW.balance < 0 THEN
        -- Check allow_negative from accounts table
        IF (SELECT allow_negative FROM accounts WHERE id = NEW.account_id) = false THEN
            RAISE EXCEPTION 'Overdraft: Account balance cannot go below zero when allow_negative is false. Current balance would be %, account allow_negative is false.', NEW.balance;
        END IF;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trigger_prevent_overdraft
BEFORE UPDATE ON account_balances
FOR EACH ROW EXECUTE FUNCTION prevent_overdraft();

-- VIEW TO RECOMPUTE BALANCE
CREATE VIEW v_account_balances_actual AS
SELECT
    account_id,
    SUM(CASE WHEN direction = 'credit' THEN amount ELSE -amount END) as actual_balance
FROM entries
GROUP BY account_id;
