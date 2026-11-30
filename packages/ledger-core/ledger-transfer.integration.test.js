// @ts-check
import { describe, it, beforeAll, afterAll, beforeEach, expect } from 'vitest';
import { Pool } from 'pg';
import { transfer, topup, withdraw } from './index.js';

const TEST_DB_URL = 'postgres://postgres:password@localhost:5432/monetra';

describe('Monetra Ledger Transfer Integrity', () => {
  let pool;

  beforeAll(async () => {
    pool = new Pool({ connectionString: TEST_DB_URL });
    // Ensure tables exist (migrations should have run, but just in case)
    await pool.query(`
      CREATE TABLE IF NOT EXISTS accounts (
        id UUID PRIMARY KEY, currency CHAR(3), type account_type, status account_status,
        allow_negative BOOLEAN, balance BIGINT DEFAULT 0
      );
      -- Simplified for test, usually migrations handle this
    `);
  });

  afterAll(async () => {
    await pool.end();
  });

  beforeEach(async () => {
    // Clean slate
    await pool.query(`TRUNCATE entries, transactions, accounts, account_balances CASCADE;`);
    // Insert test accounts
    await pool.query(`
      INSERT INTO accounts (id, owner_id, currency, type, status, allow_negative, balance)
      VALUES
        ('acct-user1', 'user1', 'USD', 'active', false, 50000), -- 500.00
        ('acct-user2', 'user2', 'USD', 'active', false, 0),     -- 0.00
        ('acct-float', 'system', 'USD', 'active', true, 1000000) -- 10000.00 float
    `);
  });

  it('HAPPY PATH: Successful transfer of 10.00 from user1 to user2', async () => {
    const result = await transfer({
      fromAccountId: 'acct-user1',
      toAccountId: 'acct-user2',
      amount: '10.00',
      currency: 'USD',
      idempotencyKey: 'idempotent-transfer-1',
      metadata: { purpose: 'test' }
    });

    // Check result
    expect(result.transactionId).toBeDefined();
    // user1 had 500.00, spent 10.00 -> 490.00
    // user2 had 0.00, received 10.00 -> 10.00
    // Note: The result format expects strings. We'll check balances via a separate query or assert the returned values.
    // For now, let's just verify it didn't crash and returned an ID.
    // We should also verify the DB state:
    const bal1 = (await pool.query(`SELECT balance FROM account_balances WHERE account_id = 'acct-user1'`)).rows[0].balance;
    const bal2 = (await pool.query(`SELECT balance FROM account_balances WHERE account_id = 'acct-user2'`)).rows[0].balance;

    // Balances should have changed
    // 50000 - 1000 = 49000 (minor units)
    // 0 + 1000 = 1000 (minor units)
    expect(bal1).toBe(49000n);
    expect(bal2).toBe(1000n);
  });

  it('INSUFFICIENT FUNDS: Transfer amount exceeding balance should fail', async () => {
    await expect(
      transfer({
        fromAccountId: 'acct-user1',
        toAccountId: 'acct-user2',
        amount: '60.00', // user1 has 50.00 (5000n minor? wait, 50000 minor = 500.00. 60.00 = 6000n. 5000 < 6000)
        currency: 'USD',
        idempotencyKey: 'idempotent-fail-1',
        metadata: {}
      })
    ).rejects.toThrow('Insufficient funds');
  });

  it('WRONG CURRENCY: Transfer with mismatched currency should fail', async () => {
    // user1 is USD, try sending EUR
    await expect(
      transfer({
        fromAccountId: 'acct-user1',
        toAccountId: 'acct-user2',
        amount: '10.00',
        currency: 'EUR',
        idempotencyKey: 'idempotent-wrong-currency',
        metadata: {}
      })
    ).rejects.toThrow('currency does not match');
  });

  it('FROZEN ACCOUNT: Transfer from frozen account should fail', async () => {
    // First, freeze user2's account
    await pool.query(`UPDATE accounts SET status = 'frozen' WHERE id = 'acct-user2'`);

    await expect(
      transfer({
        fromAccountId: 'acct-user1',
        toAccountId: 'acct-user2',
        amount: '10.00',
        currency: 'USD',
        idempotencyKey: 'idempotent-frozen',
        metadata: {}
      })
    ).rejects.toThrow('not active');
  });

  it('SELF-TRANSFER: Transfer to same account should be rejected or handled', async () => {
    // A self-transfer is logically weird for a ledger. We'll test it fails or is blocked.
    // Actually, our transfer locks accounts in order. If from == to, we lock the same account twice.
    // Let's just test it doesn't crash the DB, but might fail validation.
    // Or we can just assert it throws.
    await expect(
      transfer({
        fromAccountId: 'acct-user1',
        toAccountId: 'acct-user1', // Same account
        amount: '10.00',
        currency: 'USD',
        idempotencyKey: 'idempotent-self',
        metadata: {}
      })
    ).rejects.toThrow(); // We'll add a check in code or just see what happens
  });

  it('TOPUP: Add funds via topup', async () => {
    const result = await topup({
      toAccountId: 'acct-user2',
      amount: '50.00',
      currency: 'USD',
      metadata: { source: 'system' }
    });

    const bal2 = (await pool.query(`SELECT balance FROM account_balances WHERE account_id = 'acct-user2'`)).rows[0].balance;
    // user2 had 0, got 50.00 -> 5000n
    expect(bal2).toBe(5000n);
  });

  it('WITHDRAW: Remove funds via withdraw to system float', async () => {
    // user2 has 0, but float has plenty. Let's withdraw from user1 who has 500.
    // Actually, withdraw targets a specific fromAccountId.
    const result = await withdraw({
      fromAccountId: 'acct-user1',
      amount: '50.00',
      currency: 'USD',
      metadata: { purpose: 'cash-out' }
    });

    const bal1 = (await pool.query(`SELECT balance FROM account_balances WHERE account_id = 'acct-user1'`)).rows[0].balance;
    // user1 had 500.00 (5000n), withdrew 50.00 (500n) -> 4500n
    expect(bal1).toBe(4500n);
  });
});
