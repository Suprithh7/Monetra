# Monetra

High-throughput double-entry ledger and wallet system.

## Stack
- **Runtime**: Node.js 22 (ES Modules)
- **Framework**: Fastify
- **Database**: PostgreSQL 16 (`pg` driver, raw SQL)
- **Cache/Queue**: Redis 7
- **Validation**: Zod
- **Testing**: Vitest
- **Tooling**: ESLint, Prettier, JSDoc + `// @ts-check`

## Project Structure
- `/apps/api`: Fastify HTTP + WebSocket server
- `/apps/worker`: Queue consumers
- `/apps/web`: Next.js frontend (placeholder)
- `/packages/ledger-core`: Pure ledger logic and SQL
- `/packages/shared`: Zod schemas, money utilities, event contracts
- `/docs/adr`: Architecture Decision Records
- `/scripts`: Load tests, chaos scripts, seed data

## Non-Negotiable Rules
1. **Money**: Use integer minor units (`BIGINT` in DB, `BigInt` in JS). Serialize as strings in API.
2. **Immutability**: Ledger is append-only. No `UPDATE` or `DELETE` on entries. Enforced by DB trigger.
3. **Balance**: Transaction entries must sum to zero per currency. Enforced by DB constraint/trigger.
4. **Idempotency**: All money-moving endpoints require an `Idempotency-Key` header.
5. **Testing**: Every phase must ship with tests.
6. **Documentation**: Every significant design decision requires an ADR.

## Commands
- `npm install`: Install dependencies
- `npm run typecheck`: Run TypeScript for type checking JS
- `npm run lint`: Run ESLint
- `npm run format`: Format code with Prettier
- `npm test`: Run all tests
