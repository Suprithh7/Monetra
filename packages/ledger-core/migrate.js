// @ts-check
import fs from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';

/**
 * A simple migration runner that applies .sql files in order.
 * @param {pg.Pool} pool
 * @param {string} migrationsDir
 */
export async function runMigrations(pool, migrationsDir) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Create migrations table if not exists
    await client.query(`
      CREATE TABLE IF NOT EXISTS _migrations (
        name TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);

    const files = (await fs.readdir(migrationsDir))
      .filter(f => f.endsWith('.sql'))
      .sort();

    const { rows } = await client.query('SELECT name FROM _migrations');
    const applied = new Set(rows.map(r => r.name));

    for (const file of files) {
      if (!applied.has(file)) {
        console.log(`Applying migration: ${file}`);
        const sql = await fs.readFile(path.join(migrationsDir, file), 'utf8');
        await client.query(sql);
        await client.query('INSERT INTO _migrations (name) VALUES ($1)', [file]);
      }
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
