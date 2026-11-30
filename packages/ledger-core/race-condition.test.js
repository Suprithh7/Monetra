// @ts-check
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';
import { transfer } from './index.js';

const TEST_DB_URL = 'postgres://postgres:password@localhost:5432/monetra';

describe('REAL ENGINE: Concurrent Transfers', () => {
  let pool;

  beforeAll(async () => {
    pool = new Pool({ connectionString: TEST_DB_URL });
  });

  afterAll(async () => {
    await pool.end();
  });

  it('proves exactly 1 succeeds and 199 fail with sufficient funds check', async () => {
    // Setup
    await pool.query('TRUNCATE entries, transactions, accounts, account_balances CASCADE');
    const fromId = '00000000-0000-0000-0000-000000000001';
    const toId = '00000000-0000-0000-0000-000000000002';

    await pool.query(`INSERT INTO accounts (id, owner_id, currency, type, status, allow_negative) VALUES ($1, 'user1', 'USD', 'asset', 'active', false), ($2, 'user2', 'USD', 'asset', 'active', false)`, [fromId, toId]);
    await pool.query(`INSERT INTO account_balances (account_id, balance, version) VALUES ($1, 100, 0), ($2, 0, 0)`, [fromId, toId]);

    // Fire 200 concurrent transfers
    const num = 200;
    const results = await Promise.allSettled(
      Array.from({ length: num }, (_, i) =>
        transfer({ fromAccountId: fromId, toAccountId: toId, amount: '1.00', currency: 'USD', idempotencyKey: `race-${i}`, metadata: {} })
      )
    );

    const successes = results.filter(r => r.status === 'fulfilled').length;
    const failures = results.filter(r => r.status === 'rejected').length;

    // The logic: 1 succeeded, balance became 0. 199 failed (insufficient).
    expect(successes).toBe(1);
    expect(failures).toBe(199);

    const bal = (await pool.query('SELECT balance FROM account_balances WHERE account_id = $1', [fromId])).rows[0].balance;
    expect(bal).toBe(0n);
  });
});
