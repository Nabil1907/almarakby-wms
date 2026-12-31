# Almarakby WMS

Warehouse management system for Almarakby, a men's suit manufacturer with two factories in Egypt.
**Sprint 0:** repo, tooling and the full database schema with seed data. No business screens yet.

## Quick start

Requirements: Node.js 20+ (developed on 22), pnpm 12, Docker.

```bash
pnpm i
pnpm db:up        # PostgreSQL 16 + Redis 7
# first time only: create the two .env files (see below)
pnpm db:migrate
pnpm db:seed
pnpm dev          # API on :3000 (Swagger at /docs), web on :5173
```

Open http://localhost:5173 (RTL, Arabic, shows API / DB / Redis status) and http://localhost:3000/docs.

### Files that are not in this repository

Env files and real business data are git-ignored. Get the data folders privately from the project owner.

| Path                                                  | Needed for                                                                                      |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `backend/.env`, `frontend/.env`                       | Running the app (create them as shown below)                                                    |
| `backend/.env.test`                                   | Backend e2e tests (see Tests)                                                                   |
| `backend/prisma/seed/`                                | Demo data only: `pnpm db:seed:demo`, `pnpm typecheck` and one unit test (`fabric-code.spec.ts`) |
| `docs/print-templates/samples/`, `preview/`           | `pnpm --filter backend print:check` and the print renderer unit test                            |
| `docs/print-templates/from-app/`, `docs/paper-forms/` | Reference only                                                                                  |

`backend/.env` (the database values match `docker-compose.yml`):

```dotenv
DATABASE_URL=postgresql://almarakby:almarakby@localhost:5432/almarakby?schema=public
REDIS_URL=redis://localhost:6379
# At least 16 characters each. Generate each one with: openssl rand -hex 32
JWT_ACCESS_SECRET=
JWT_REFRESH_SECRET=
PORT=3000
TZ=Africa/Cairo
# Comma-separated list of allowed browser origins
CORS_ORIGIN=http://localhost:5173
# Optional: where staff open the system, printed in the codes of the scan cards. Without it, the first CORS_ORIGIN.
# APP_URL=https://wms.example
# Optional, at least 8 characters: first password of the `admin` user. Without it the seed makes a random one and
# saves it in a private file in your home folder.
ADMIN_INITIAL_PASSWORD=
```

`frontend/.env`:

```dotenv
VITE_API_URL=http://localhost:3000
```

If port 5432 is already in use, create a `.env` in the project root with another port, for example `POSTGRES_PORT=5434`,
and use the same port in `DATABASE_URL` in `backend/.env`.

`pnpm db:seed` creates the system data and two users. Random first passwords are never printed: they are saved in
`~/almarakby-first-passwords-<time>.txt`, readable only by you, and the first login asks for a new one.

- `admin` (مدير النظام, super admin) sets the system up: users, roles, factories, warehouses, series prefix and next series
  number, items, settings, imports and the activity log.
- `owner` (المالك) runs the business: stock and its value, orders, prices, approvals, reversals, invoices, series, transfers,
  fabric, customers and suppliers. This account has no administration section and the API refuses it there.

Log in at http://localhost:5173/login. The sidebar shows only what the user's permissions allow.

## Scripts (run from the repo root)

| Script                             | What it does                                                                                                                                                                                         |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm db:up` / `db:down`           | Start / stop docker-compose (waits until healthy)                                                                                                                                                    |
| `pnpm db:migrate`                  | `prisma migrate deploy` (apply committed migrations)                                                                                                                                                 |
| `pnpm db:migrate:dev`              | `prisma migrate dev` (create a new migration while developing)                                                                                                                                       |
| `pnpm db:seed`                     | System data and the `admin` and `owner` users, nothing else. Safe to run twice                                                                                                                       |
| `pnpm db:grants`                   | Adds to a running system what a new version brought: permission keys, missing built-in roles, and the production stages with their steps. Changes nothing that is there. Safe to run twice           |
| `pnpm db:seed:demo`                | Adds the demo data (see "Demo data (optional)"). Never runs on its own                                                                                                                               |
| `pnpm db:reset`                    | Drop, migrate and `db:seed` (**destroys the dev database**)                                                                                                                                          |
| `pnpm db:reset:clean --yes`        | The same, but the owner keeps the same username and password; also clears `backend/uploads` and the app's own Redis keys. Refuses in production, or when the database or Redis is not on `localhost` |
| `pnpm dev`                         | Backend and frontend together (`dev:backend`, `dev:frontend` for one)                                                                                                                                |
| `pnpm lint` / `typecheck` / `test` | ESLint (0 warnings allowed), migration and layer checks / `tsc --noEmit` in both projects / Jest + Vitest. The backend e2e tests need `pnpm db:up` and `backend/.env.test` (see Tests).              |
| `pnpm test:e2e`                    | Backend e2e tests only, on their own database (see Tests)                                                                                                                                            |
| `pnpm format`                      | Prettier                                                                                                                                                                                             |

A Husky pre-commit hook runs lint-staged on staged files: ESLint + Prettier on backend and frontend code, Prettier on
JSON, Markdown, YAML, CSS and HTML. It skips `schema.prisma` (Prettier has no Prisma plugin here; use
`pnpm --filter backend exec prisma format`) and the scripts in `docs/print-templates/` (ignored by ESLint).

## Tests

The e2e tests never touch the development database. They read `backend/.env.test` (git-ignored, create it once):

```dotenv
# The database name must end in _test
DATABASE_URL=postgresql://almarakby:almarakby@localhost:5432/almarakby_test?schema=public
REDIS_URL=redis://localhost:6379/1
```

Use the same port as in `backend/.env`. `pnpm test:e2e` drops and recreates that database, migrates it, adds the bootstrap data
and the test rows in `backend/test/fixtures/` (never the demo seed), and gives each jest worker its own copy (`almarakby_w1_test`, …) and Redis database, so test files run side by side. Before every
file the worker's database is truncated back to the seeded rows (`test/reset-database.ts`). A guard (`assertTestDatabase` in `test/env.ts`) refuses to run when the database name does not end in `_test`;
the shared helpers call it too, so a single spec started with a hand-written jest config is also stopped.

## Running it for real

[docs/deployment.md](docs/deployment.md): one server with Docker, HTTPS, nightly backups that are restored to prove them, and
how to update and restore.

## Structure

```
almarakby-wms/
├─ backend/            NestJS 11 + Prisma 6 + PostgreSQL 16
│  ├─ prisma/          schema.prisma, migrations/, seed/
│  ├─ src/
│  │  ├─ common/       permissions.ts (catalog), enums.ts, labels.ar.ts, filter, middleware
│  │  ├─ config/       zod-validated env
│  │  ├─ prisma/       client, TransactionManager, BaseRepository, list of repositories
│  │  ├─ redis/ health/ meta/
│  │  └─ modules/      one folder per module: controller, service, repository, DTOs
│  └─ test/
├─ frontend/           React 18 + Vite + Mantine 8 (RTL) + TanStack Query + React Router
│  └─ src/             app/ routes/ features/ components/ lib/ i18n/ styles/
├─ docker-compose.yml
└─ pnpm-workspace.yaml (backend, frontend; no shared package)
```

The backend owns the permission catalog, the enums and their Arabic labels. The frontend never hardcodes
them: it reads `GET /meta/permissions` and `GET /meta/enums` (and, from Sprint 1, `GET /me/permissions`).
Both `/meta` endpoints are public in Sprint 0.

## Architecture: controller → service → repository

| Layer      | Does                                                                                         | Never does                                            |
| ---------- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Controller | Route, permission decorator, DTO validation, calls one service                               | Touch a repository or a transaction                   |
| Service    | Business rules, errors, audit, opens the transaction with `TransactionManager.run`           | Import Prisma, build a `where` / `include` / `select` |
| Repository | Every query of its module, raw SQL included (`<name>.repository.ts`), named by what is asked | Decide business rules, check permissions, hide prices |

Example, the color list in `modules/catalog`:

```ts
// color.repository.ts: the only file that knows how colors are stored
@Injectable()
export class ColorRepository extends BaseRepository {
  findByCode(code: string) {
    return this.db.color.findUnique({ where: { code } });
  }
  create(data: Prisma.ColorUncheckedCreateInput) {
    return this.db.color.create({ data });
  }
}

// master-lists.service.ts: the rules
createColor(dto: CreateColorDto) {
  return this.tx.run(async () => {
    if (await this.colors.findByCode(dto.code)) throw conflict('CODE_EXISTS', 'كود اللون مستخدم من قبل');
    const after = await this.colors.create(dto);
    await this.audit.record({ action: 'items.manage', entityType: 'Color', entityId: after.id, before: null, after });
    return after;
  });
}
```

- **Transactions.** Nobody passes a `tx` around. `run` keeps the active transaction in `AsyncLocalStorage` and
  `BaseRepository.db` picks it up, so document numbers, stock movements and the audit row of one call commit or roll
  back together. A `run` inside another joins it. `runSeparately` is for what must survive a rollback (denied and
  failed events in the audit log).
- **New repository.** Extend `BaseRepository` and add the class to `src/prisma/repositories.ts`. They are global, so any
  service can inject it.
- **Unit tests** mock the repository, not Prisma.
- **Enforced by `pnpm lint`.** ESLint refuses `PrismaService` and value imports from `@prisma/client` in services,
  controllers, guards, processors, jobs and task providers (`import type` is fine), and repositories in controllers.
  `backend/scripts/check-layers.ts` refuses the calls themselves anywhere outside a repository.

## Database rules

1. Primary keys are `uuid` (`@db.Uuid`), except `audit_log` and `stock_movements`, which use `BigInt` autoincrement.
2. Tables are `snake_case` plural (`@@map`), columns `snake_case` (`@map`), models PascalCase.
3. Quantities `Decimal(14,3)`, money and unit prices `Decimal(14,2)`, exchange rates `Decimal(14,6)`. **No Float anywhere.**
4. Business tables have `createdAt` and `createdById` (nullable only for seed rows), and `updatedAt` where rows can change.
5. Nothing is hard-deleted. Master data uses `isActive`; the ledger is append-only.
6. Every foreign key has an index, plus the filters listed per model.
7. User-facing names are Arabic in `nameAr`. Codes are ASCII.
8. All timestamps are `timestamptz`. The app runs with `TZ=Africa/Cairo`.

The document display number (`F1-R-26/4`) is built in the app (`common/document-number.ts`) and never stored.

## Append-only design

The stock is a ledger: `stock_movements` rows are only ever inserted, and `stock_balances` is a cached
projection that must always be rebuildable from the ledger. `audit_log` is append-only too, and so are the
production moves (`production_moves`, `production_move_lines`), whose projection is `production_balances`, and the
output of the machines (`production_outputs`). The codes of the scan cards (`production_tags`) are on paper in the
factory, so they never change either.

Craftsmen's pay is stricter than a normal table but not append-only: in `wage_advances`, `wage_settlements`,
`wage_settlement_outputs` and `wage_settlement_advances` a row can only be cancelled, once (`wages_only_cancel()` lets
nothing but the cancel columns and `is_live` change), and is never deleted.

Migration `20261204111100_append_only_and_constraints` (hand-written SQL) enforces this in the database:

- `forbid_update_delete()` trigger function, attached to `audit_log` and `stock_movements`
  (`BEFORE UPDATE OR DELETE`, plus a `BEFORE TRUNCATE` statement trigger, since TRUNCATE skips row triggers).
  Error: `table "audit_log" is append-only: UPDATE is not allowed`.
- `UNIQUE NULLS NOT DISTINCT` on `stock_balances (item_id, warehouse_id, owner_customer_id)`, and the same
  for `user_roles` and `item_min_levels` (their keys contain nullable columns).
- `CHECK`s: `rolls.remaining_length >= 0`, `rolls.remaining_length <= rolls.original_length`,
  `stock_balances.qty >= 0`, and a scope-consistency check on `user_roles`.

The three unique constraints are also declared in `schema.prisma` with the same constraint names, so that
Prisma does not see them as drift and try to drop them on the next `migrate dev`. Prisma cannot express
`NULLS NOT DISTINCT`, so the migration SQL is the source of truth for their exact definition.
`prisma migrate diff` against a migrated database reports "No difference detected".

Corrections are made with new rows (`REVERSAL` movements and documents, `reversesMovementId` is unique so a
movement can be reversed once), never by editing history.

### Production database role

Triggers stop everyone, including the owner, from changing those tables. In production the app should also
connect with a role that **cannot** even try. Run migrations with a separate owner role.

```sql
-- as the database owner / migration role
CREATE ROLE wms_app LOGIN PASSWORD 'change-me';
GRANT CONNECT ON DATABASE almarakby TO wms_app;
GRANT USAGE ON SCHEMA public TO wms_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO wms_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO wms_app;

-- the ledgers: insert and read only
REVOKE UPDATE, DELETE, TRUNCATE ON audit_log, stock_movements, production_moves, production_move_lines, production_outputs, production_tags FROM wms_app;
-- pay: a row is cancelled, never deleted
REVOKE DELETE, TRUNCATE ON wage_advances, wage_settlements, wage_settlement_outputs, wage_settlement_advances FROM wms_app;

-- tables created by future migrations get the same grants...
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO wms_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO wms_app;
-- ...so re-run the REVOKE above after any migration that creates or recreates one of these tables.
```

Point `DATABASE_URL` at `wms_app` for the running API and keep the owner URL for `prisma migrate deploy` only.

## Auth, permissions and audit (Sprint 1)

**Auth.** `POST /auth/login` returns a 15-minute access JWT in the body and sets a 7-day refresh token in an
`httpOnly; Secure; SameSite=Strict` cookie (path `/auth`). Only `sha256(refreshToken)` is stored in `sessions`.
`POST /auth/refresh` rotates it (`replacedById`); presenting an already-rotated token revokes every session of
that user and is audited as `auth.token_reuse`. Passwords are argon2id. 5 failed logins lock the account for
15 minutes; an unknown username costs the same time as a wrong password and gets the same message. A
deactivated user's sessions are revoked at once, and the guard re-checks the session and `isActive` on every
request, so a live access token dies immediately too. While `mustChangePassword` is true everything except
`/me`, `/me/password` and logout answers 403 `PASSWORD_CHANGE_REQUIRED`.

**Request context.** `nestjs-cls` keeps `userId`, `ip`, `userAgent`, `requestId` (and `viaDelegation`) for the
current request. Read them through `RequestContext`; never pass them by hand.

**Permissions engine** (`modules/rbac`). `resolver.ts` is a pure function (table-tested): super admin holds
every key in scope ALL; roles grant their keys in their scope; active ALLOW overrides add; active DENY overrides
remove the key in their scope and everything inside it, and always win (an ALL grant minus a factory DENY becomes
the other factories). `PermissionService.resolve(userId)` caches the result in Redis (`perm:{userId}`); the TTL is
the time to the next `validFrom` / `validTo` (max 10 min), so a delegation starts and ends on time with no job.
The cache is cleared when a user's roles, a role's keys or the user's overrides change.
A delegation is a `Delegation` row plus one ALLOW override per key and per scope the delegator holds it in.

**The guard.** `PermissionGuard` is global. Every route needs exactly one of `@RequirePermission(key, opts)`,
`@Public()`, `@Authenticated()` (any logged-in user) or `@SuperAdminOnly()`; `BootCheck` makes the app **fail to
start** if a route has none. A denial is 403 `{ code: 'FORBIDDEN', message: 'مش مسموح لك تعمل العملية دي' }` plus
a `DENIED` audit row. The matched grant is on `req.grant`, so `viaDelegation` is known.

**Prices.** Mark price/cost properties of response DTO _classes_ with `@PriceField()`. `PriceMaskInterceptor`
deletes them from the response unless the user holds `prices.view` in the object's scope (`factoryId` /
`warehouseId` on the object, else any scope). Responses must be class instances, not plain object literals.

**Audit.** `AuditService.record(tx, …)` writes inside the caller's transaction. Rows form a hash chain
(`hash = sha256(prevHash + canonicalJson(row))`, writes serialized with `pg_advisory_xact_lock`); `POST
/audit/verify` walks it. `before`/`after` keep only changed fields and a redaction list strips passwords, hashes
and tokens. The global `AuditErrorInterceptor` records errors raised inside handlers; the guard records 403s.

### Endpoints added in Sprint 1

| Endpoint                                                                                                                                                                                    | Permission                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `GET /health`                                                                                                                | public                                                   |
| `GET /me`, `POST /me/password`                                                                                                                                                              | any logged-in user (also while a password change is due) |
| `GET /me/permissions`, `GET /meta/permissions`, `/meta/scopes`, `/meta/roles`, `/meta/enums`                                                                                                | any logged-in user                                       |
| `GET /users`, `POST /users`, `GET/PATCH /users/:id`, `POST /users/:id/{activate,deactivate,reset-password,revoke-sessions}`, `POST /users/:id/roles`, `DELETE /users/:id/roles/:userRoleId` | `users.manage`                                           |
| `GET/POST /roles`, `PATCH /roles/:id`, `POST /roles/:id/clone`, `PUT /roles/:id/permissions`, `DELETE /roles/:id`                                                                           | `roles.manage`                                           |
| `GET/POST /users/:id/overrides`, `POST /overrides/:id/revoke`, `GET /users/:id/effective-permissions`                                                                                       | `permissions.grant`                                      |
| `GET /delegations`, `GET /delegations/candidates`, `POST /delegations`, `POST /delegations/:id/revoke`                                                                                      | `permissions.grant`                                      |
| `GET /audit`, `GET /audit/:id`, `GET /audit/actors`                                                                                                                                         | `audit.view`                                             |
| `GET /audit/export`                                                                                                                                                                         | `audit.view` + `export.excel`                            |
| `POST /audit/verify`                                                                                                                                                                        | super admin only                                         |
| `GET /rbac/_demo-price`, `/rbac/_demo-factory/:factoryId`, `/rbac/_demo-approve` (not registered when `NODE_ENV=production`)                                                                | `stock.view`, `stock.view` (scoped), `sales.approve`     |

## Master data (Sprint 2)

Backend only so far (the admin screens come next). Every write is audited in its own transaction, nothing is deleted
(`isActive`), codes are upper-case ASCII and never change, names are Arabic.

- **Locking:** `UsageService.isUsed(entity, id)` (`modules/usage`) is true when a row in `stock_movements`, `rolls`,
  `document_lines` or `documents` points at the record. Locked once used: a warehouse's `kind`/`factoryId`, a category's
  `trackingMode`, an item base's category / units / purchase factor. Editing them returns **409 `FIELD_LOCKED`**.
  `GET /usage/:entity/:id` lets a drawer show the lock icon.
- **Arabic search:** `searchText` (normalised name + code) with a `pg_trgm` GIN index; `common/arabic-search.ts` normalises
  both the stored text and the query (`أإآ→ا ة→ه ى→ي`, no diacritics/tatweel, lower case, Latin digits).
- **Lists:** `?q=`, `?active=true|false|all` (default `true`), `?page=` (50 per page), `?sort=&dir=`.
- **Variant codes:** `{base}-{NN}` (3 digits after 99), generated under `SELECT … FOR UPDATE` on the base row.
- **Units:** `common/units.ts` (`decimal.js`): `toStockUnits` / `toPurchaseUnits`.
- **Numbering:** `NumberingService.next(tx, factoryId, docType, date)` locks the `DocSequence` row for the Cairo-time year;
  call it only inside the posting transaction. `formatDocNo('F1','RECEIPT',2026,4)` → `F1-R-26/4`.
- **Scopes:** `GET /structure/tree` and `GET /items/:id` hide warehouses outside the caller's scopes. Routes whose scope is
  only known after loading the record use `AccessService` (service-level check, audited 403) behind `@Authenticated()`.
- **Duplicates:** creating or renaming a customer/supplier with a matching normalised name or phone returns
  **409 `POSSIBLE_DUPLICATE`** with `details.duplicates`; resend with `"force": true` to save anyway.
- **Excel import:** `GET /import/:type/template`, `POST /import/:type/validate` (multipart `file`), `POST /import/:jobId/commit`.
  `type` is `items | customers | suppliers | workshops`. Valid rows are kept in `import_jobs.payload`; commit re-checks them
  in one transaction (all or nothing) and writes one audit row with the row count.

### Endpoints added in Sprint 2

| Endpoint                                                                                                                   | Permission                                                          |
| -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `GET /structure/tree`                                                                                                      | logged in (filtered to scopes)                                      |
| `POST /factories`                                                                                                          | super admin                                                         |
| `PATCH /factories/:id`, `POST /factories/:id/(de)activate`                                                                 | `warehouses.manage` (that factory)                                  |
| `POST /warehouses`, `PATCH /warehouses/:id`, `POST /warehouses/:id/(de)activate`                                           | `warehouses.manage` (that factory)                                  |
| `POST /locations`, `PATCH /locations/:id`, `POST /locations/:id/(de)activate`                                              | `warehouses.manage` or `items.edit_location` (that warehouse)       |
| `GET /categories`, `/units`, `/item-bases`, `/item-bases/:id`, `/items`, `/items/:id`, `/usage/:entity/:id`                | logged in                                                           |
| `POST/PATCH /categories`, `/units`, `/item-bases`, `POST /item-bases/:id/items`, `PATCH /items/:id`, `POST …/(de)activate` | `items.manage`                                                      |
| `PUT /items/:id/min-levels`                                                                                                | `items.edit_min` (company-wide entry needs scope ALL)               |
| `PUT /items/:id/locations`                                                                                                 | `items.edit_location` (each location's warehouse)                   |
| `GET /customers`, `/suppliers`, `/workshops` (+ `/:id`)                                                                    | logged in                                                           |
| `POST/PATCH /customers`, `/suppliers`, `/workshops`, `POST …/(de)activate`                                                 | `parties.manage`                                                    |
| `GET /currencies`, `/currencies/:code/history`                                                                             | logged in                                                           |
| `POST/PATCH /currencies`, `POST /currencies/:code/(de)activate`, `GET/PUT /settings`                                       | `settings.manage`                                                   |
| `GET /import/:type/template`, `POST /import/:type/validate`, `POST /import/:jobId/commit`, `GET /import/jobs`              | `imports.run` + `items.manage` (items) / `parties.manage` (parties) |

### Endpoints for cartelas (fabric that arrives before its item exists)

| Endpoint                                                                         | Permission       |
| -------------------------------------------------------------------------------- | ---------------- |
| `POST /cartelas/matches`, `POST /cartelas`, `POST /items`                        | `items.add`      |
| `GET /cartelas?state=`, `POST /cartelas/:id/complete`, `POST /cartelas/:id/link` | `items.complete` |
| `GET /cartela-photos/:photoId`                                                   | logged in        |

The photo comparison only suggests; a person always chooses. After an upgrade, run `db:grants` so the roles get the two new keys.

## Arabic and English names (Sprint 3, Part A, backend)

Migration `20261206090000_sprint3_bilingual_names`: every person and master record has an Arabic **and** an English
name. It adds the columns as nullable, backfills them (English names for the seeded rows; an `[AR] <arabic>` placeholder
for any other required name, reported with `RAISE NOTICE` while migrating), then sets `NOT NULL`. On the dev database no
placeholder was needed. `users.full_name` became `full_name_ar`; `users.preferred_language` is `ar` or `en` (CHECK).

- **The server never picks a language.** Responses carry `nameAr` + `nameEn` (users: `fullNameAr` + `fullNameEn`,
  `preferredLanguage` on `/me` and in the login response; items: `variantNameAr` + `variantNameEn`). `nameEn` is nullable
  only for customers, suppliers and workshops.
- **Meta:** `GET /meta/permissions` modules have `labelAr`/`labelEn` and permissions `nameAr`/`nameEn`. `GET /meta/enums`
  keeps `labelAr` and adds `labelEn` next to it, in `enums.*`, `documentStatuses.*` and `auditEvents`. English labels live
  in `common/labels.en.ts` (a test checks every enum value, status, audit event and permission has one).
- **Errors:** `{ code, message, messageAr, messageEn, details? }`; `message` equals `messageAr`. Throw sites may pass an
  English text (`badRequest(code, ar, details, en)`); otherwise `common/errors.en.ts` has one per code.
- **Validation** (`common/names.ts`): Arabic names must contain Arabic letters; English names accept letters, digits,
  spaces and `- . , ( ) & /`; both are trimmed and have repeated spaces collapsed. Create endpoints require both names
  (customers, suppliers and workshops: English optional); PATCH validates whatever is sent.
- **Search:** `searchText` = normalised Arabic + lower-cased English + code, so "navy" and "كحلي" find the same items.
  Duplicate detection for parties compares the normalised Arabic part only.
- **Audit:** when either name of a pair (`nameAr/nameEn`, `fullNameAr/fullNameEn`, `variantNameAr/variantNameEn`)
  changes, both names appear in `before` and `after`.
- **`PATCH /me`** `{ "preferredLanguage": "ar" | "en" }` (any logged-in user, audited when it changes).
- **Excel import templates** have English name columns (`اسم الصنف الأساسي بالإنجليزي`, `اللون أو المقاس بالإنجليزي`
  required for items; `الاسم بالإنجليزي` optional for parties). Category, unit and customer-type cells also accept the
  English names.

## Stock engine (Sprint 3, Part B backend core)

`StockEngine` (`backend/src/modules/stock`) is the **only** writer of `stock_movements`, `stock_balances`, `rolls` and
`cost_layers`. Every method takes the caller's Prisma transaction (a rolled-back document leaves nothing behind), writes
its movements, keeps balances / layers / rolls in step and writes one audit row. Migration
`20261206090100_sprint3_stock_engine`.

**How the numbers are defined** (and what `StockIntegrityService` re-computes every night):

- balance(item, warehouse, owner) = sum of that key's movements;
- a roll's remaining length = sum of its movements; a transfer counts only once the roll arrived, and then only by
  what it came short (sent minus arrived);
- a layer's remaining quantity = sum of the movements that point at it (`cost_layer_id`);
- transit (whole-company runs): sent minus arrived per document and item = the open `transit_lots`.

**Rules, every call:** no negative stock (409, Arabic and English text naming item and warehouse); fixed lock order
(balances by item/warehouse/owner, then layers oldest first, then rolls by code); a roll that is `IN_TRANSIT`, `SOLD`,
`CONSUMED`, `LOST` or `EMPTY` cannot be consumed or moved; customer material is separate (owner on movements, balances,
layers and rolls; a customer's stock only goes into `CUSTOMER_MATERIAL` or `WIP` warehouses, company stock never into
`CUSTOMER_MATERIAL`); the warehouse-kind map is in `common/enums.ts` (`WAREHOUSE_KINDS_FOR_CLASS`); **live date**: an
`OPENING_BALANCE` document posts only before `warehouses.live_from` (or while it is null), every other document only
after it, so **a warehouse with `live_from = null` accepts opening balances only**. The posting instant is the
document's `posted_at` when set, else the clock.

**Callers must process lines in item-id, then warehouse-id order** inside one transaction (and rolls by code). Within one
engine call the engine sorts itself; across calls of one transaction only the caller can.

**Append-only decisions:** `stock_movements`, `audit_log` append-only (unchanged). `cost_layers`: no delete; only
`qty_remaining`, `unit_cost_egp` and the one-time `source_movement_id` link may change. `transit_lots` and `rolls`: no
delete. `setCost` therefore changes rolls and layers; ledger rows keep the cost they were written with.

**Pricing a receipt** (`/pricing/receipts`, `receipts.price`): one EGP price per item, per purchase unit; `setCost` writes the
cost per stock unit, and follows quantities that were transferred before the pricing. Pricing again corrects the cost.
Foreign currency, payments and landed cost are not used yet. Rolls and quantities that came back from cutting have no cost.

**Transit:** `startTransit` writes `TRANSFER_OUT` per roll / per layer touched (rolls become `IN_TRANSIT`; quantities
become `transit_lots`, one per source layer, carrying the cost). `endTransit` writes `TRANSFER_IN` and returns the
differences: a roll received short enters with the length that came, the rest stays on the road; a roll not listed stays `IN_TRANSIT`
(`missingRolls`); quantity not received stays in its lots (still "in transit"). Resolving leftovers is the transfer
module's decision: `writeOffTransit` books the loss into the source warehouse and out again as a `COUNT_ADJUSTMENT`
with its cost; calling `endTransit` again receives what was found (or, towards the source, what was sent back). **Transfers are not reversible**
(`REVERSE_UNSUPPORTED`): correct them with a return transfer.

**Reversal:** `reverse` writes `REVERSAL` movements (`reverses_movement_id` points at each original, copying item,
warehouse, roll, owner, layer and cost) and fails with `REVERSE_BLOCKED` when what it would put back is gone (a sold or
used roll, a consumed layer, a moved roll). All-or-nothing. A document can be reversed once.

**Assumptions:** `CostLayer.source_movement_id` is nullable because the movement needs the layer id first; it is filled
in the same transaction and the integrity check would show a layer whose movements do not add up. A positive count on a
quantity item creates a layer costed like the newest layer (or no cost). A roll counted longer than its original length
raises `original_length`. Roll codes are `T-` + 6 digits from `roll_code_seq` (gaps are possible after a rollback).
Costs take at most 2 decimals, quantities at most 3 (rejected, not rounded). The nightly job (`bullmq`, 02:00
Africa/Cairo) does not start when `NODE_ENV=test` or `STOCK_JOBS=off`; it notifies active super admins and holders of
`stock.integrity` (role or active ALLOW override). New default keys for existing system roles are granted once and tracked
in the `seed.roleKeysApplied` setting.

## Opening balances, labels and stock reads (Sprint 3, Part B backend)

Migration `20261206090200_sprint3_opening_balance_labels`: `document_lines` and `document_line_rolls` get `location_id` and
`unit_cost_egp`; sequence `draft_doc_seq`.

### Opening balances (`modules/stock/opening-balance`)

One `OPENING_BALANCE` document per warehouse in status `DRAFT`, filled by Excel uploads, posted once through `StockEngine`.

| Endpoint                                                                                                                                       | Permission                                          |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `GET /opening-balance/template?warehouseId=` (xlsx: sheets `Rolls`, `Quantities`, `Instructions`, `Items`; headers "عربي / English")           | `stock.opening_balance` (that warehouse)            |
| `POST /opening-balance/upload?warehouseId=` (multipart `file`) → `{ accepted, totalRows, errors[] }` or `{ accepted: true, rowsAdded, draft }` | `stock.opening_balance`                             |
| `GET /opening-balance[?warehouseId=]`, `GET /opening-balance/:id`                                                                              | `stock.opening_balance` or `.post` (that warehouse) |
| `DELETE /opening-balance/:id/lines/:lineId`, `DELETE …/lines/:lineId/rolls/:rollRowId`                                                         | `stock.opening_balance`                             |
| `POST /opening-balance/:id/post`                                                                                                               | `stock.opening_balance.post`                        |
| `PATCH /warehouses/:id/live-from` `{ liveFrom: ISO \| null }`                                                                                  | `stock.opening_balance.post` (that warehouse)       |

- **All-or-nothing per upload:** any error rejects the whole file (HTTP 200, `accepted: false`, errors as
  `{ sheet, row, column, columnAr, columnEn, messageAr, messageEn }`, nothing stored). Clean files are appended to the draft.
- **Validation:** item exists, active, tracked the right way for its sheet and fits the warehouse kind; location belongs to the
  warehouse and is active; length / quantity > 0 (3 decimals), cost ≤ 2 decimals; no duplicate roll rows (same item, lot, length,
  location) in the file or against the draft; no duplicate (item, location) quantity rows. Headers are matched by Arabic, English
  or "Arabic / English" text.
- **Draft numbers:** a draft has a temporary negative number (`draft_doc_seq`); `docNo` is `null` until posting takes the real
  one from `NumberingService` (`F1-O-26/1`) inside the posting transaction.
- **Posting:** one transaction: lock the draft, number, `receiveRolls` / `receiveQty` per line (items in id order), roll rows get
  their `rollId`, status `POSTED`, one audit row (the engine adds its own per call). A failure part-way leaves no rolls and burns
  no number. Posting is refused when the warehouse's `liveFrom` has passed.

### Labels (`modules/labels`)

`GET /labels/rolls?ids=a,b,c` and `GET /labels/document/:id` return a PDF, one label per page, size from the settings
`labels.widthMm` × `labels.heightMm` (default 50 × 30). Permission `labels.print` in the scope of EVERY roll's warehouse (one
roll out of scope refuses the request). One audit row per request with the roll codes. `LabelGenerator` is the interface;
`PdfLabelGenerator` draws the label (Code 128 as vector bars from bwip-js, Noto Sans Arabic / Noto Sans embedded from
`backend/assets/fonts`, Arabic words laid out right to left by `bidi-text.ts` because pdfkit does no bidi). A ZPL generator can be
added as another provider of `LABEL_GENERATOR`.

### Read APIs (`modules/stock/stock-read.*`)

All scoped (by the scopes of the endpoint's own key), every cost / value field is `@PriceField` (deleted from the response unless
`prices.view` in that warehouse's scope; value totals only add up warehouses the caller may price).

| Endpoint                                                                                                                                                                         | Permission                                                  |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `GET /stock?factoryId&warehouseId&categoryId&q&belowMin=true&groupBy=base&page&sort=code\|name\|balance\|rolls\|value&dir` → `{ items, total, page, pageSize, factoryValues[] }` | `stock.view`                                                |
| `GET /stock/summary` → `{ factoryValues[], belowMinCount, openRolls, openRollsLength, warehouses[] }`                                                                            | `stock.view`                                                |
| `GET /stock/items/:id` → `{ item, balances[], locations[], minLevels[], openRolls[], movements[] }`                                                                              | `stock.view`                                                |
| `GET /rolls?q&itemId&warehouseId&factoryId&status&remnant&owner=<customerId>\|none`                                                                                              | `rolls.view`                                                |
| `GET /rolls/by-code/:code` → `{ id, code }`, `GET /rolls/:id` (with `history[]`)                                                                                                 | `rolls.view`                                                |
| `POST /rolls/:id/remnant` `{ on: boolean }`                                                                                                                                      | `rolls.mark_remnant` (the roll's warehouse)                 |
| `GET /moves?…&export=xlsx`                                                                                                                                                       | `stock.view` or `reports.view` (export also `export.excel`) |

Assumptions: customer material (owner set) is never company value and has no cost field; `GET /stock` leaves customer-material
warehouses out unless one is chosen with `warehouseId`; `GET /rolls` does list them (with the owner customer). A row's `value`
counts priced stock only and `valueComplete: false` says some stock has no cost yet. The label shows the length with the unit
code (`52.3 M`). Opening balances are refused for customer-material warehouses (they need an owner; use a receipt in the
customer's name). After posting, another upload to the same warehouse starts a new draft (allowed until `liveFrom`).
Quantity opening lines remember their shelf as an item location. `PATCH /warehouses/:id/live-from` may also move the date later.

## Review fixes (Sprint 4, Part 0)

Migration `20261206090300_sprint4_part0` (hand-written SQL, applied after the Sprint 3 one).

- **0.1 Refresh token rotation grace window.** New setting `auth.refreshGraceSeconds` (default 30, 0–600,
  writable). `AuthService.refresh` now tolerates a _second_ use of an already-rotated-away refresh token within
  the grace window as "two tabs racing", not theft: it walks forward through the replacement chain and returns a
  session for the live end of it, with an `auth.refresh_grace` audit row. Reuse after the grace window still revokes
  every session for the user (`auth.token_reuse`). The frontend adds a cross-tab single-flight refresh
  (`navigator.locks` with `ifAvailable: true`, broadcasting the result over a `BroadcastChannel`) so sibling tabs
  don't even race the server in the common case. Tests: `auth.e2e-spec.ts` ("0.1 refresh grace window..."),
  `frontend/src/lib/api.test.ts` ("refreshSession across tabs (0.1)").
- **0.2 Item search must not copy the base name.** `ItemsService.list`/`create`/`update` build `searchText` from the
  item's own variant names and code only; search instead joins `base.searchText` at query time
  (`itemSearchConditions`/`itemSearchRank` in `common/arabic-search.ts`), so a base renamed later (even by a bulk
  update that bypasses the service) stays searchable through its items with no re-sync needed. Test:
  `catalog.e2e-spec.ts` ("0.2 a base renamed directly in SQL...").
- **0.3 Price field coverage.** New `@NotAPrice()` decorator pairs with `@PriceField()`. Response DTO classes are
  marked with a `// @response-dto` comment; `price-field-coverage.spec.ts` statically scans `backend/src` for such
  classes and fails if any field named like cost/price/value/rate/amount lacks one of the two decorators (a runtime
  reflection test can't see undecorated optional fields, since they never become own-properties).
- **0.4 Stock integrity on orphan rows.** Already correct: `StockIntegrityService`'s FULL JOIN against the movement
  ledger reports a `stock_balances`/`cost_layers` row with no movement behind it as a difference by construction.
  Added a confirming test only. Test: `stock-integrity.e2e-spec.ts` ("0.4 a balance or layer row with no movement...").
- **0.5 Audit verification checkpoints.** New `audit_checkpoints` table (`AuditCheckpoint`). `AuditService` gained
  `verifyIncremental()` (since the last checkpoint), `verifyRange(from, to)` and `verifyFull()`; a checkpoint is saved
  on every call once a prefix has been walked, even if a later row fails, so the known-good prefix is never re-walked.
  New `AuditVerifyJob` (BullMQ, same pattern as `StockIntegrityJob`) runs a nightly incremental check at 02:30 Cairo
  time and notifies active super admins on failure; `?full=true` on `POST /audit/verify` dispatches it as a background
  job instead of blocking the request. New endpoint `GET /audit/verify/jobs/:jobId` polls job status/progress/result.
  `POST /audit/verify` now takes optional `from`/`to`/`full` query params. Tests: `audit.e2e-spec.ts` ("0.5
  checkpoints: ...", including a 1,000,000-row incremental-vs-full timing check).
- **0.6 Purchase factor precision.** `ItemBase.purchaseFactor` is now `Decimal(18,6)` (was `14,3`), so factors like
  yards→metres (0.9144) are exact. `DECIMAL_6` validator replaces `DECIMAL_3` for this field in both the API DTOs and
  the items Excel import. Test: `catalog.e2e-spec.ts` ("0.6 a purchase factor of 0.9144...").
- **0.7 Roll codes under concurrency.** Already correct: codes come from the `roll_code_seq` sequence
  (`T-` + 6 digits), which never blocks across unrelated receipts. Added a confirming test only. Test:
  `stock-engine.e2e-spec.ts` ("0.7 roll codes from the sequence never block...").
- **0.8 New Excel import: item minimums and locations per warehouse.** New `ImportType` value
  `ITEM_WAREHOUSE_SETTINGS` (`ItemWarehouseSettingsImporter`), one row per (item, warehouse): an optional minimum
  quantity (`items.edit_min`, `DECIMAL_3`) and optional storage locations (`items.edit_location`), both checked
  **per row, scoped to that row's warehouse** — a row the caller can't touch in that warehouse is reported as a row
  error, never silently skipped, and is re-checked at commit time in case permissions changed meanwhile. Committing
  locations replaces the item's locations _within that warehouse only_; other warehouses are untouched. The
  `Importer<P>` interface gained an optional `userCtx?: ImportUserCtx` parameter (identity + scoped `can()`) on
  `validate`/`commit`, used only by this importer; `ImportsService`'s per-type permission map changed from one key to
  a list (`requireAny`), since this import's template/validate/commit are reachable by holding _either_ key. The
  template's warehouse dropdown is filtered to warehouses the caller can see. Test: `import.e2e-spec.ts` ("(0.8)
  ITEM_WAREHOUSE_SETTINGS: ...").

## Receipts (Sprint 4, Part 1)

Migration `20261206090400_sprint4_part1_receipts`. Statuses: `DRAFT → PENDING_CONFIRM ⇄ RETURNED → POSTED |
SHORTAGE_PENDING → CLOSED`, any of `POSTED/SHORTAGE_PENDING/CLOSED → REVERSED`. Drafts get a temporary negative
number from `draft_doc_seq` (the opening-balance convention); a real sequential number is assigned by
`NumberingService` at submit time. A role-held (not override/delegation) `receipts.confirm` grant lets the submitter
post in the same step — there is no separate confirmer to wait for; the explicit `/confirm` endpoint always requires
a different user from the creator, no exceptions.

**Endpoints** (`modules/receipts`), all under `@Authenticated()` or scoped via `AccessService` once the document's
factory/warehouse is known:

- `GET /receipts`, `GET /receipts/:id` — `stock.view` / `receipts.create` / `receipts.confirm` (any)
- `POST /receipts`, `PATCH /receipts/:id` — `receipts.create`
- `POST /receipts/:id/submit` — `receipts.create` (creator only)
- `POST /receipts/:id/confirm`, `POST /receipts/:id/return` — `receipts.confirm` (not the creator)
- `POST /receipts/:id/shortage-decision` — `receipts.decide_shortage`
- `POST /receipts/:id/reverse` — `receipts.reverse` (new permission key)
- `POST /receipts/:id/attachments`, `GET /receipts/:id/attachments`, `GET /receipts/:id/pdf` — same as the read/create keys

**Shared services**, all new and reused by later sprints:

- `ApprovalService` (`modules/approvals`, `@Global()`): `request(tx, {documentId, docType, factoryId})`,
  `decide(tx, {approvalId, decision, reason})`, `listPendingFor(userId)`.
- `NotificationService` (`modules/notifications`, `@Global()`): `notify(userIds, {type, documentId, titleAr, titleEn}, tx?)`,
  `list(userId, unreadOnly?)`, `markRead(userId, id)`. `IN_APP` channel only; `WHATSAPP` is a later sprint's second row
  per user on the same `notify()` call. `GET /me/notifications`, `POST /me/notifications/:id/read`.
- `TaskService` (`modules/tasks`): aggregates every module's `TaskProvider` (`TASK_PROVIDERS` multi-injection token) into
  one oldest-first list, masking the `value` field unless the caller holds `prices.view`. `GET /me/tasks`.
  `ReceiptsTaskProvider` covers awaiting-confirmation, returned-to-you and shortage-awaiting-decision.
- `DocumentPdfService` (`modules/documents`): `render(spec)`, a generic landscape A4 pdfkit renderer with bidi Arabic
  (reuses `labels/bidi-text.ts`). Intentionally not paper-form-exact — that is the separate branding/paper-forms task.

**Frontend** (`frontend/src/routes/receipts.tsx`, `receipt-form.tsx`): list + drawer replace the Sprint-0 mock at
`/receipts`; `/receipts/new` and `/receipts/:id/edit` replace the mock form, built from `FormPage` / `RollInputTable` /
`ItemPickerPanel` / `QtyInput` (which already renders the live "20 جروس = 2,880 قطعة" conversion). The dashboard's
"مطلوب منك" widget now merges real `/me/tasks` rows for receipts with the still-mock rows for modules not yet built.
A notification bell (`components/notification-bell.tsx`) was added to the top bar, reading `/me/notifications`.
Both screens work in Arabic/English, RTL/LTR, via the existing `S`/`useName` i18n plumbing — no new infrastructure.

**Seed data** (`prisma/seed/receipts.ts`): one demo receipt per status, created through the real `ReceiptsService`
(not raw Prisma) so StockEngine/numbering/approvals run exactly as from the UI. It needs the full Nest DI graph, which
`tsx` (the rest of `prisma/seed/*`) cannot reliably boot for an app this size — see Assumptions. It is the second step
of `pnpm db:seed:demo`.

## Adding a new endpoint

```ts
// controller: protect + scope, then hand over to the service
@Post(':id/approve')
@RequirePermission('sales.approve', { scope: (req) => ({ factoryId: req.body.factoryId }) })
approve(@Param('id') id: string) {
  return this.sales.approve(id);
}

// service: the rules, and one transaction for the change and its audit row
approve(id: string) {
  return this.tx.run(async () => {
    const before = await this.documents.getById(id);
    const after = await this.documents.setStatus(id, 'APPROVED');
    await this.audit.record({ action: 'sales.approve', entityType: 'Document', entityId: id, factoryId: after.factoryId, before, after });
    return after; // price fields: mark them @PriceField() in the response DTO class
  });
}
```

The queries go in a repository (see Architecture). Add a new permission key in `common/permissions.ts` first (the seed syncs it). Forget the decorator and the app will not start.

## Seed

`pnpm db:seed` (`backend/prisma/bootstrap/`) holds only what the system needs before anyone can log in:

- the permission catalog, and the built-in roles with their permission sets
- categories, units, colors 001 to 024, and currencies with starting rates
- the reserved "unknown owner" customer, which is hidden from customer lists
- approval rules and default settings (company name, logo, print copies)
- the seven production stages and their steps
- the first audit entry, `system.bootstrap`, and the `admin` and `owner` users

Size grids and fabric origins are fixed in the code. Running it again changes no admin edits: the `super_admin` role
always gets every catalog key and is locked, other roles get their default keys once, and existing users keep their
passwords. The `owner` role starts with every key except `TECHNICAL_KEYS` (`common/permissions.ts`).

### Demo data (optional)

`pnpm db:seed:demo` adds the demo factories, items, parties, documents and the users below on top of the bootstrap. It
needs the git-ignored folder `backend/prisma/seed/`.

Password for all of them: `Demo@1234`. **Never** seed these into a real environment.

| username  | name                | role              | scope |
| --------- | ------------------- | ----------------- | ----- |
| `owner`   | الحاج أحمد المراكبي | owner             | all   |
| `mohamed` | محمد المراكبي       | purchasing_sales  | all   |
| `gamal`   | جمال                | warehouse_manager | F1    |
| `sameh`   | سامح                | warehouse_manager | F2    |
| `keeper1` | أمين مخزن م1        | storekeeper       | F1    |
| `keeper2` | أمين مخزن م2        | storekeeper       | F2    |
| `acct`    | المحاسب             | accountant        | all   |
| `mgamal`  | محمد جمال           | invoicing         | all   |

## The Elmarakby brand, paper forms, and realistic seed data (standalone task, after Sprint 4)

Migration `20261206090500_brand_forms_seed`: `Document` gets `paperSerialNo`/`supplierDeliveryNo`/`recipientDocNo`
(`orderNo`, already added in Sprint 4 Part 1, is reused as the work-order number); `Customer` gets an optional
`code` (the factory's 2-digit customer code, unique); `Item` gets `designNo`, `colorId` (→ new `Color` model:
code/nameAr/nameEn/hex/isActive) and `customerId` (→ `Customer`, for material that belongs to one customer).
`ItemBase.code`'s pattern relaxed from "2–3 letters" to "starts with a letter, then letters/digits/`-`, up to 12
characters" (so design-based codes like `D2074` are allowed), and `Item.code` can now be typed by an admin
(`items.manage`) or brought by an import instead of always being the generated `{base}-{NN}`.

**The logo.** `company.logoDark` / `company.logoLight` are settings holding an `Attachment` id, defaulting to
`'default'` (the bundled PNGs in `backend/assets/brand/` and `frontend/src/assets/brand/`). `BrandService`
(`modules/settings/brand.service.ts`) is the one place that resolves either to bytes; `GET /brand/logo?variant=
dark|light[&shield=true]` (public) serves them, and `POST /settings/logo?variant=` (`settings.manage`, multipart,
PNG/SVG, max 1 MB) replaces one, audited. The frontend's one access point is `useBrand()` (`lib/brand.ts`) /
`<BrandLogo>` (`components/brand-logo.tsx`), which renders both color variants and toggles them with CSS
(`ds-brand-logo--on-light` / `--on-dark`, `styles/tokens.css`) so login/loading/error pages follow the page's own
light/dark theme, while the sidebar pins the white logo regardless of theme (the sidebar is always navy).
**Where the logo now appears:** login page (full logo, ~180px, centered), the sidebar brand block and the admin
sidebar (white shield, 32px, both via the same `shell.tsx` edit), the favicon/apple-touch-icon (`app-icon-512.png`
→ `frontend/public/`, referenced from `index.html`; only one size is served — see Assumptions), the page loader
(`components/ui.tsx`, full logo ~140px above the spinner), the 403/`*`-route page (`app/guards.tsx`, shield 64px),
every printed document (`DocumentPdfService`, black logo 30mm wide in the header via the new `logoBuffer` field),
and roll labels (`PdfLabelGenerator`, black shield ~6mm tall, top-right corner, clear of the barcode below it).

**The company name on documents.** New settings `company.legalNameAr`/`company.legalNameEn`/`company.brandLine`,
writable like any other setting. `ReceiptsService.pdf()` now passes `company.legalNameAr`/`.legalNameEn` (not the
old `company.nameAr`) as the document's printed company name. The app's own product name, "مخازن المراكبي", is
unchanged in the UI (sidebar/title) — only the printed-document and seeded-demo-data occurrences of the old
"المراكبي للملابس الجاهزة" placeholder were in scope.

**The paper forms.** `DocumentPdfService`'s table gained الدسان and اللون columns (`PdfLine.designNo`/`colorAr`),
in the paper form's own order: الصنف، الدسان، اللون، الكود الداخلي، المتراج، إجمالي المتراج، عدد الأتواب، ملاحظات.
`paperSerialNo` prints under the system document number; copies are read from the new `print.copies.RECEIPT` /
`print.copies.ISSUE` settings (fabric issues and supplier returns: `print.copies.FABRIC_ISSUE`; JSON-encoded `{labelAr,labelEn}[]`, defaulting to "الأصل - المخزن" and "صورة - أ.
محمد جمال" per section 3.1), and `pilot.requirePaperSerial` (default **true**) makes the field required on submit
— turn it off once the paper book stops. `GET /dev/documents/receipt` and `/issue` (hidden outside
`NODE_ENV=production`, same convention as `RbacDemoController`) render both templates with fixture data for
side-by-side comparison with `docs/paper-forms/*.png`; the issue template exists now (titled "إذن صرف", with a
"رقم أمر الشغل" meta row) with no real caller yet — Sprint 6 (transfers/issues to WIP) is expected to call
`DocumentPdfService.render()` directly, the same way `ReceiptsService.pdf()` does.
_How the two PDFs compare to the photos:_ both are landscape A4 with the logo top-left, the legal name top-right,
the title centered and the system number top-right in large type (paper serial under it); the 8-column table
matches the photographed form's column order (المتراج shows roll lengths joined with " / ", e.g. "40 / 41 / 46");
no price column is ever rendered; two copy pages print per document, each labeled top-left. Compare them yourself
at `GET /dev/documents/receipt` / `/issue` against `docs/paper-forms/receipt-izn-idafa-{blank,filled}.png` and
`docs/paper-forms/issue-izn-sarf-filled.png`.

**Customer-material codes.** `common/customer-material-code.ts#parseCustomerMaterialCode` extracts the color and
customer segments from a `C` + 3-digit design-index + 3-digit color-index + 2-digit customer-code (e.g.
`C00200302` → color `03`, customer `02`); the design-index segment is the factory's own internal, non-unique
index (one index can be reused for a different design later — confirmed against the real data, see Assumptions)
and is therefore never decoded back into a design number. `GET /items/parse-code?code=` resolves it to the actual
`Color`/`Customer` rows for a create form to pre-fill and ask the user to confirm. Receipt submission into a
`CUSTOMER_MATERIAL` warehouse now refuses (409 `ITEM_WRONG_CUSTOMER`, naming the item) any line whose item has a
`customerId` that isn't the receipt's own customer.

**Seed** (`backend/prisma/seed/factory-items.ts`, `parties.ts`, `structure.ts`, `receipts-factory.ts`, all
idempotent, run after `seedParties`): 24 `Color` rows (codes 01–24); the factory's 11 real customers with codes
01–11, all typed `WHOLESALE` — the prototype's 5 made-up customers
are deactivated (`isActive: false`), never deleted, matching the Sprint 2 "retire, don't delete" convention; one
`ItemBase` per design number (81 of them) grouping the 228 customer-material items (code, design number, color,
customer all taken from `factory-seed-data.json`), plus 2 company-lining bases (`BITANA...`, `CARINA-04`) for the
4 extra company items — 248 items total, 91 bases. Two more demo receipts (`receipts-factory.ts`, run from
`seed-demo-receipts.run.ts` right after Sprint 4's `seedReceipts`): a customer-material receipt for customer 02
with 6 colors of design 2074 into Warraq's customer-materials store (paper serial `00020`), and a `BITANA-0105`
lining receipt with paper serial `00021` as the spec names.

### Tests added

- `common/customer-material-code.spec.ts`: the `C00200302` → color/customer extraction, a non-matching code,
  case/whitespace handling.
- `modules/documents/document-pdf.service.spec.ts`: one page per copy, no price fields on the line data, and that
  embedding the logo measurably changes the output (a coarse but real check — no PDF-parsing library is in the
  project, so this and the receipt PDF test check structure/size rather than rendered text).
- `test/receipts.e2e-spec.ts`: a new case for the `ITEM_WRONG_CUSTOMER` guard; the existing suite's shared
  `createDraft` helper now injects a `paperSerialNo` by default (since `pilot.requirePaperSerial` defaults to
  true), and the "full flow" test's resubmit-after-return PATCH now resends its own `paperSerialNo` — full
  replace semantics, the same convention every other field on this DTO already follows.
- `components/brand-logo.test.tsx` (frontend): `<BrandLogo>` renders both light/dark images in auto mode and only
  the pinned one when `on` is fixed.
- Manual verification (no DB fixture exists for this): seeding twice leaves row counts unchanged; searching
  "2074" finds all its colors' items; searching a customer name finds the customer.

## Finished goods, orders and invoicing (Sprint 5)

Schema (migrations `20261206090600_sprint5_foundation`, `20261206090700_sprint5_series_plan`): `Series`/`SeriesPlanLine`/`SeriesVariance`,
`SalesOrder`/`SalesOrderLine`, `SalesInvoice`/`SalesInvoiceLine`, `PriceListEntry`,
`GlobalSequence` (per-kind-per-year counters for the company-wide `O-26/14` / `I-26/7` numbering),
`Design` (registry table — schema only, see below), `Factory.seriesPrefix`/`seriesNextNo`,
`Customer.isSystemUnknownOwner`, `Workshop.kind` (`WORKSHOP` | `OUTSIDE_MAKER`), `Item.parentItemId`/`size`
(style-color parent + size-SKU children).

**The set builder** (`modules/sales/set-builder.ts`):
`buildSets(stockBySize: Record<string, number>, targetSets: number, opts?: { maxPerSize?: number }): { weights: Record<string, number>; setsBuilt: number; totalPieces: number; leftover: Record<string, number> }`.
Pure function: `weights[size] = min(maxPerSize ?? 3, floor(stock[size] / targetSets))`;
`setsBuilt = min over sizes with weight > 0 of floor(stock[size] / weight[size])` — this can
legitimately **exceed** `targetSets` when a size's weight rounds down (worked example and 7 unit
tests in `set-builder.spec.ts`). This is a ceiling on what the keeper _typed in_, not on what the
_order_ allows — `FinishedIssueService.create()` separately refuses (`OVER_REMAINING`) issuing more
sets/pieces than an order line has left, regardless of what the set builder proposed.

**New endpoints and permission keys** (`@RequirePermission` key, or the key actually checked inside
the service for routes marked `@Authenticated()` only):

| Method & path                                                 | Permission key                                | Notes                                                                                                                             |
| ------------------------------------------------------------- | --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `POST /series`                                                | `series.manage` (scope: factory)              | opens a cutting series, optional plan                                                                                             |
| `GET /series`, `GET /series/:id`                              | `series.reconcile`                            | detail includes `reconciliation[]`                                                                                                |
| `PUT /series/:id/plan`                                        | `series.manage`                               | replaces the plan                                                                                                                 |
| `POST /series/:id/variances`                                  | `series.reconcile`                            | 200, not 201                                                                                                                      |
| `POST /series/:id/close`                                      | `series.reconcile`                            | 200; refuses on `UNEXPLAINED_DIFFERENCE` or any `STILL_IN_PRODUCTION` variance                                                    |
| `POST /finished/receipts`                                     | `finished.receive` (scope: factory+warehouse) | posts directly, no confirm step                                                                                                   |
| `GET /finished/receipts`, `GET /finished/receipts/:id`        | `finished.receive`                            |                                                                                                                                   |
| `POST /finished/receipts/:id/reverse`                         | `receipts.reverse`                            | refused by StockEngine if any piece already issued                                                                                |
| `POST /finished/issues/propose`                               | `finished.issue` (scope: warehouse)           | runs the set builder, no side effects                                                                                             |
| `POST /finished/issues`                                       | `finished.issue` (scope: factory+warehouse)   | posts directly                                                                                                                    |
| `GET /finished/issues`, `GET /finished/issues/:id`            | `finished.issue`                              |                                                                                                                                   |
| `POST /finished/issues/:id/reverse`                           | `finished.issue`                              | refused once an invoice exists (unless that invoice is cancelled)                                                                 |
| `POST /orders`                                                | `orders.create`                               |                                                                                                                                   |
| `GET /orders`, `GET /orders/:id`, `PATCH /orders/:id`         | `orders.create`                               | PATCH refuses to drop a line's qty below what's already issued                                                                    |
| `POST /orders/:id/close`, `POST /orders/:id/cancel`           | `orders.close`                                | cancel refused once anything is issued                                                                                            |
| `GET /invoices/price-suggestion/:itemId/:customerId`          | `sales.invoice`                               | `{unitPrice: string\|null}`; gated directly (bypasses the price-mask interceptor, which only masks fields on `make()`-built DTOs) |
| `POST /invoices`                                              | `sales.invoice`                               | one per issue (`issueDocumentId` unique); cancel-and-reinvoice reuses the same row/year/number                                    |
| `GET /invoices`, `GET /invoices/:id`, `GET /invoices/:id/pdf` | `sales.invoice`                               |                                                                                                                                   |
| `POST /invoices/:id/cancel`                                   | `invoices.cancel`                             |                                                                                                                                   |
| `GET /admin/prices`, `POST /admin/prices`                     | `prices.set`                                  | append-only price list, latest `effectiveFrom ≤ now` wins                                                                         |
| `GET /invoices/:id/delivery-note/pdf`                         | `delivery_note.print`                         | shows unit prices and the total                                                                                                   |
| `POST /invoices/:id/delivery-note/sign`, `/photo`             | `delivery_note.print`                         | sign is idempotent-refusing (`ALREADY_SIGNED`); photo is JPEG/PNG ≤10MB                                                           |

**Seed** (idempotent, through the real services where the action has one — same convention as
`receipts.ts`): `prisma/seed/finished-catalog.ts` adds one demo style-color with real size SKUs
(`SCK-00` parent, `SCK-48/50/52` children); `structure.ts` now sets `Factory.seriesPrefix`
(`"S"` at Warraq, `""` at Shubra — this had been missing since 0b.8); `parties.ts` adds one
`OUTSIDE_MAKER` workshop and the one reserved unknown-owner customer row. `prisma/seed/finished-goods.ts`
(run via `seed-demo-receipts.run.ts`, since `tsx` can't boot the full Nest DI graph for an app this
size) opens series "S6" at F1, posts a 9/size receipt against a 10/size plan, records one explained
`CUTTING_WASTE` variance on one size (leaving the other two sizes unexplained on purpose, so the
reconciliation screen has something to show), opens one backlog order per named customer
(three of them), and carries the first order all the way through propose → issue → price-list entry
→ invoice → signed delivery note.

### Tests added

- `common/amount-words.spec.ts`: 25 tests — 23 parameterized whole-amount cases (0 through 1,234,567),
  a piastres-clause case, a rounding case.
- `common/document-number.spec.ts`: `formatSeriesNo` — prefixed ("S" + 8 → "S8") and bare ("" + 569 → "569").
- `modules/documents/numbering/global-numbering.spec.ts`: `formatGlobalDocNo` for an order, an invoice, and year-padding.
- `modules/sales/set-builder.spec.ts`: 7 tests, including the worked example and the "can exceed `targetSets`" property.
- `modules/sales/orders-status.spec.ts`: 8 tests — OPEN/PARTIAL/FULFILLED across SETS and PIECES lines, empty-lines, and that `computeStatus` never itself returns CLOSED/CANCELLED.
- `test/finished-goods.e2e-spec.ts` (new, **written and hand-traced against every service it calls, not yet run — see Acceptance checklist**): series reconciliation/closing (exact match closes; an unexplained difference refuses even once marked `STILL_IN_PRODUCTION`; a non-`STILL_IN_PRODUCTION` reason explains and closes), the order → set-builder issue → invoice chain (set builder overshoot vs. order's own remaining-qty ceiling, price-suggestion order null → price-list → invoiced-price, duplicate-invoice rejection, cancel-and-reinvoice), and a PIECES-unit order reaching FULFILLED only once every size is issued exactly.

### Acceptance checklist (Sprint 5)

| #   | Item                                                                    | Status                                                                                                                                                                                                                                                              |
| --- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Schema/migrations for series, orders, invoices, prices, designs         | **Done** — both migrations exist and are committed; **application to a running DB is blocked on Docker** (the local daemon has been unreachable all session), not skipped                                                                                           |
| 2   | Finished-goods issue + set-builder API (Section 4)                      | **Done**                                                                                                                                                                                                                                                            |
| 3   | Invoices, pricing, amount-in-words (Section 5)                          | **Done**                                                                                                                                                                                                                                                            |
| 4   | Delivery note (Section 6)                                               | **Done**                                                                                                                                                                                                                                                            |
| 5   | Frontend screens (Section 7)                                            | **Done** (see Assumptions for the screens treated as covered by an existing one rather than built separately)                                                                                                                                                       |
| 6   | Seed data, idempotent, through real services (Section 8)                | **Done** (written); **execution blocked on Docker**                                                                                                                                                                                                                 |
| 7   | Unit test suite                                                         | **Done and passing** — 213/213 across 22 suites (`npx jest --selectProjects unit`)                                                                                                                                                                                  |
| 8   | e2e test suite (incl. the new `finished-goods.e2e-spec.ts`)             | **Written, hand-traced against the real service code, not run — blocked on Docker**                                                                                                                                                                                 |
| 9   | Fabric codes                                                            | **Done, pre-existing** — `fabric-code.spec.ts` already covers digit-growth and legacy round-trips; no gap found                                                                                                                                                     |
| 10  | Design registry, unknown-stock reclassification, weight-based receiving | **Not done** — schema groundwork only (e.g. the `Design` model, the `stock.reclassify` permission key), no service/controller for any of the three exists yet; nothing was fabricated to look tested. Scoping and building these is Sprint 6 work (see Suggestions) |
| 11  | Typecheck / lint on everything touched                                  | **Done and passing** — `tsc --noEmit` clean, `eslint` clean                                                                                                                                                                                                         |

### Suggestions for Sprint 6

- Build the Design registry service/controller (`POST /designs/resolve`, seeding the 230 legacy
  codes) and the unknown-stock reclassification flow — both are schema-ready and blocking the last
  two Section 8 seed items (the design codes, the unknown-owner rolls + pending reclassification).
- Weight-based receiving (computing piece count from a weighed batch rather than a typed count) — no
  service exists; scope the rounding/tolerance rule with the owner first, it wasn't specified precisely enough to guess at.
- A dedicated `/finished/sets` screen, if the current `/orders/:id/issue` screen turns out to be too
  cramped once real users start proposing batches across more than 2–3 sizes at once.
- PIECES-unit order lines currently track only an aggregate `qtyPiecesBySize`/`piecesIssued`, not a
  pending-per-size breakdown — fine for the demo volumes, worth revisiting if a single PIECES order
  regularly spans many sizes.
- Run the full Docker-dependent verification pass (migrate, seed, e2e) the moment the daemon is back:
  nothing in Sections 8–9 has been exercised against a live database yet.

## Fabric flow (Sprint 6)

The fabric side, end to end: customer fabric orders, fabric issues (all four kinds), leftovers back
from cutting, transfers between Warraq and Shubra (through transit), and supplier returns. Backend
only — no frontend route was built for any of it this sprint (see Assumptions).

**Migration:** `20261206090900_sprint6_fabric_flow` — `CustomerFabricOrder`/`CustomerFabricOrderLine`,
the `FABRIC_ISSUE`/`CUTTING_RETURN` document types and `FabricIssueKind` enum, `Document.fabricIssueKind`/
`customerFabricOrderId`, `DocumentLine.reason`/`diffDecision`/`diffResolvedAt`/`diffResolvedById`,
`Series.customerFabricOrderId`.

**New endpoints and permission keys:**

| Endpoint                                                                                                                 | Permission key                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `GET/POST /customer-fabric-orders`, `GET /customer-fabric-orders/:id`, `POST /customer-fabric-orders/:id/close`          | `fabric_orders.manage`                                                                                             |
| `GET/POST /fabric-issues`, `GET /fabric-issues/:id`, `POST /fabric-issues/:id/decide`, `POST /fabric-issues/:id/reverse` | `fabric.issue` (create/read/reverse), `fabric.issue.approve` (decide)                                              |
| `POST /cutting-returns`, `GET/POST /cutting-returns/:id`, `POST /cutting-returns/:id/reverse`                            | `fabric.return_from_cutting`                                                                                       |
| `GET/POST /supplier-returns/:id`, `POST /supplier-returns/:id/decide`                                                    | `supplier_returns.create` (create/read), `supplier_returns.approve` (decide)                                       |
| `GET/POST /transfers`, `GET /transfers/:id`, `POST /transfers/:id/decide`, `/send`, `/receive`, `/resolve`               | `transfers.create`, `transfers.send`, `transfers.receive`, `transfers.decide_diff` (all pre-existing keys, reused) |

### Tests added

`test/fabric-flow.e2e-spec.ts` (new, 9 tests): a customer fabric order's received/issued/remaining
accounting; `TO_CUTTING` moving stock off the fabric store and filling `workOrderNo` from the series
number; refusing to issue a customer's roll to a different customer's series; `BACK_TO_CUSTOMER`
refusing company fabric; reversing a posted fabric issue through the stock engine; a series refusing
to close with fabric still on the cutting floor, and closing once it's returned; a supplier return
posting once approved; a transfer sent through transit, received one roll short, and resolved by the
owner; and a final whole-flow stock-integrity check (scoped to the warehouses this spec itself
touches, like every other e2e spec's integrity check — an unscoped, whole-DB check isn't safe to run
in the shared e2e database, since `stock-integrity.e2e-spec.ts` deliberately corrupts a balance on
purpose to test the detector itself).

### Acceptance checklist (Sprint 6)

| #   | Item                                                                                                           | Status                                                                                                                              |
| --- | -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Schema/migration (customer fabric orders, fabric issue kinds, cutting return, transfer/supplier-return fields) | **Done** — migration applied cleanly to the dev DB                                                                                  |
| 2   | Customer fabric orders (Section 2)                                                                             | **Done** — backend only                                                                                                             |
| 3   | Fabric issue, all four kinds (Section 3)                                                                       | **Done** — backend only                                                                                                             |
| 4   | Leftovers back from cutting + series-close gating (Section 4)                                                  | **Done** — backend only                                                                                                             |
| 5   | Fabric sold by the meter, invoice integration (Section 5)                                                      | **Not done** — `SalesInvoiceLine` has no meters-alongside-pieces support; the `SOLD` fabric issue posts stock but is never invoiced |
| 6   | Outside makers follow-up screen (Section 6)                                                                    | **Not done** — frontend only; the issue leg (data) already exists                                                                   |
| 7   | Transfers between Warraq and Shubra (Section 7)                                                                | **Done** — reused the pre-existing, previously-uncalled `StockEngine.startTransit`/`endTransit`                                     |
| 8   | Supplier returns (Section 8)                                                                                   | **Done**                                                                                                                            |
| 9   | Dashboard and stock screens (Section 9)                                                                        | **Not done** — frontend                                                                                                             |
| 10  | Seed data, idempotent, through real services (Section 10)                                                      | **Done** — `prisma/seed/fabric-flow.ts`, run and verified against the dev DB                                                        |
| 11  | Unit test suite                                                                                                | **Done and passing** — 217/217 across 22 suites                                                                                     |
| 12  | e2e test suite                                                                                                 | **Done and passing** — 184/184 across 20 suites                                                                                     |
| 13  | Typecheck / lint on everything touched                                                                         | **Done and passing** — `tsc --noEmit` clean, `eslint` clean on the whole backend                                                    |

### Suggestions for Sprint 7

- Fabric sold by the meter needs real invoice-line support for meters (Section 5) — today `SalesInvoiceLine`
  only prices pieces; this is the biggest functional gap left from this sprint's spec.
- The outside-makers follow-up screen and the dashboard/stock screens (Sections 6, 9) are frontend-only
  gaps — the backend data for both already exists.
- The Design registry, unknown-stock reclassification, and weight-based receiving gaps flagged at the
  end of Sprint 5 are still open; none of this sprint's work depended on them, but they're still the
  oldest unaddressed items.
- Frontend for every Sprint 6 module (customer fabric orders, fabric issues, cutting returns, transfers,
  supplier returns) doesn't exist yet — this was a backend-only pass, consistent with prior sprints'
  backend-first delivery for brand-new modules.

## Production stages (مراحل التشغيل)

Follows every open series from cutting to the finished goods store. The design is in `docs/design/production-stages/`;
story numbers (PS-xx) appear in the commit messages and test names. Everything lives in `backend/src/modules/production`
and `frontend/src/routes/production`, behind the `production.*` permissions, which are scoped by factory.

### Setup

- **Stages and steps** are one list for the company: seven stages in a fixed order, seeded by `pnpm db:seed` and
  `pnpm db:grants`, which only add what is missing. Names, late limits and steps are edited on the screen, by someone
  who holds `production.setup` for all factories. Only stages 4 to 6 (craftsmen, finishing, ironing) have steps.
- **Machines** (`Workstation`: machine, table or iron) belong to a factory and have one step. The code is unique in the
  factory and never changes.
- **Craftsmen** (`Worker`) are a name in a factory, without an account. Who is on a machine is a row in
  `workstation_assignments`; a partial unique index allows one open row per machine.
- **Stage supervisors** are existing users who hold `production.move` in the factory.
- `ItemBase.productionParts` says which pieces of a finished item are followed (jacket, trousers or both).

Nothing here is deleted, only stopped. A step cannot be stopped while an active machine works on it, and stopping a
machine or a craftsman takes the craftsman off.

| Method           | Path                                                                              | Permission                        |
| ---------------- | --------------------------------------------------------------------------------- | --------------------------------- |
| GET              | `/production/stages`, `/workstations`, `/workers`, `/supervisors`                 | `production.view`                 |
| PATCH            | `/production/stages/:id`                                                          | `production.setup`, all factories |
| POST, PATCH, PUT | `/production/steps`, `/steps/:id`, `/steps/:id/(de)activate`, `/steps/order`      | `production.setup`, all factories |
| POST, PATCH      | `/production/workstations`, `/workstations/:id`, `/workstations/:id/(de)activate` | `production.setup`                |
| POST, PATCH      | `/production/workers`, `/workers/:id`, `/workers/:id/(de)activate`                | `production.setup`                |
| GET, PUT         | `/production/supervisors/candidates`, `/production/supervisors`                   | `production.setup`                |

### Board and moves

- `production_moves` with its lines is an append-only ledger of pieces, and `production_balances` says how many pieces
  of each size and part stand in each stage. Every change goes through `ProductionMoveRepository.append`, which locks
  the series first, so two people cannot hand over the same pieces. `ProductionIntegrityService.check()` compares the
  two tables.
- Every request carries a `clientRequestId`: sending the same one again returns the first answer and moves nothing.
- Correction is a new move: undo writes a `REVERSAL`. Whoever recorded a move may undo it on the same Cairo day; after
  that it takes `production.reverse`. Pieces that moved on since must be undone first.
- A series appears in stage 1 as "not started" until cutting starts. A model with finished goods received the old way
  stays off the board.
- Age is counted from when the pieces standing in the stage arrived (first in, first out) and does not
  count the days off, Friday and Sunday (`DAYS_OFF` in `production-days.ts`).
- Jackets and trousers move on their own and meet as suits in stage 7.

| Method | Path                                            | Permission                                 |
| ------ | ----------------------------------------------- | ------------------------------------------ |
| GET    | `/production/board`, `/production/cards/:s/:i`  | `production.view`                          |
| POST   | `/production/start`, `/hand-over`, `/cut-count` | `production.move`                          |
| POST   | `/production/waste`                             | `production.move`                          |
| POST   | `/production/moves/:id/undo`                    | `production.move`, or `production.reverse` |

### Machines and output

- `production_outputs` is an append-only ledger. Every row keeps the step and the craftsman of that moment, so changing
  who is on a machine, or its step, never rewrites what was made.
- The sheet sends the machine's total of the week for a size, and the server stores the difference. More goes to whoever
  is on the machine now. Less comes off whoever made the pieces of that box and week, newest entries first, so nobody ends
  below zero. When several craftsmen made them, `takeFrom` has to say whose go (`CHOOSE_WORKER`), because it is their pay.
- One step cannot count more of a size than the pieces that reached its stage, over all machines and weeks. A later
  return lowers that limit without touching what was recorded.
- Weeks run from Saturday to Friday in Cairo. A week that ended takes `production.correct` and a reason; what is added to
  it counts for the craftsman who was on the machine last in that week, and is dated on its Thursday.

| Method | Path                                                      | Permission                                                  |
| ------ | --------------------------------------------------------- | ----------------------------------------------------------- |
| GET    | `/production/output/weekly`, `/production/output/summary` | `production.view`                                           |
| POST   | `/production/output`                                      | `production.output`; for an ended week `production.correct` |
| PUT    | `/production/workstations/:id/worker`                     | `production.output`                                         |

### Dressing and the store

- Jacket and trousers meet at dressing, matched by size. Only whole suits go to the store, in two steps: the supervisor
  sends them (`production_handovers`, `PENDING`), and the storekeeper counts them. Until then they stay in dressing and
  cannot be moved, ruined or sent again. The sender, or a holder of `production.reverse`, can cancel.
- The count creates the finished goods receipt through `FinishedReceiptsService` and the `TO_STORE` moves, in one
  transaction. What was not counted stays in dressing and the sender is told. Moves between stages never touch the stock.
- A model that started in production is refused by the direct finished goods receipt (`SERIES_IN_PRODUCTION`). A model that
  never started is received as before.
- Reversing that receipt puts the suits back in dressing. In a closed series it is refused, like any other move.
- A series does not close while a piece is in a stage or waits for the store (`PIECES_IN_PRODUCTION`).

| Method | Path                                | Permission                                                      |
| ------ | ----------------------------------- | --------------------------------------------------------------- |
| POST   | `/production/to-store`              | `production.move`; with `receive: true` also `finished.receive` |
| GET    | `/production/handovers`             | `finished.receive`                                              |
| GET    | `/production/handovers/:id`         | `finished.receive` of its store, or `production.view`           |
| POST   | `/production/handovers/:id/receive` | `finished.receive`                                              |
| POST   | `/production/handovers/:id/cancel`  | `production.move` for one's own, or `production.reverse`        |

### Papers, morning notice, reports and phone

- The production card (a page for each size, with a Code 128 barcode of the series number) and the weekly sheet of a stage
  (all its series; `blank=1` prints it empty) are `production-card.hbs` and `production-weekly.hbs` in
  `backend/assets/print/templates`. Their copies are `print.copies.PRODUCTION_CARD` and `print.copies.PRODUCTION_WEEKLY`,
  one copy each. The approved series card is unchanged.
- `ProductionLateJob` runs at 08:00 Cairo every day but the days off (BullMQ; not in tests or with `STOCK_JOBS=off`).
  Holders of `production.reverse`, without the technical admin, get one notification a day with the number of late cards in their
  factories, and none when nothing is late. The same run logs an error if a balance does not match its moves.
- Reports `craftsmen-output` and `series-in-production` are in the reports page (`reports.view`), with Excel.
- Up to 600px the board shows one stage at a time, and the weekly sheet becomes a list of machines for the running week.

| Method | Path                                           | Permission        |
| ------ | ---------------------------------------------- | ----------------- |
| GET    | `/production/cards/:seriesId/:itemId/pdf`      | `production.view` |
| GET    | `/production/output/weekly/pdf?stageId=&week=` | `production.view` |

### Scan cards (كروت المسح)

- A paper with a square code goes with the pieces of each part of a model. Its code (`production_tags`, 8 letters and
  digits that are not mistaken for each other) is made at the first print; printing again gives the same one. The square
  holds `<APP_URL>/c/<code>`, so any phone camera opens it, and «امسح» in the app reads it without leaving the app.
  From the address only the code is used. Changing the system's address makes the printed squares open the old one from
  the phone's own camera; the camera inside the app still reads them.
- **A scan never moves anything.** It shows where the pieces are; one press moves them, through the same
  `/production/start` and `/production/hand-over` as the board. `scanActions` in `frontend/src/lib/production-scan.ts` is
  the one place that decides which button shows. For ten minutes after pieces arrived, their stage is only told so.
- When the next stage takes pieces itself, the supervisor who had them gets a notification (`production.taken`).
- A storekeeper's scan opens the count of the suits that wait for them, and tells them nothing else.
- The browser's `BarcodeDetector` reads the code where there is one; elsewhere (iPhone) `jsqr`, loaded with the first use
  of the camera. The camera needs https, or `localhost`.

| Method | Path                                     | Permission                                                            |
| ------ | ---------------------------------------- | --------------------------------------------------------------------- |
| GET    | `/production/tags/:seriesId/pdf?itemId=` | `production.view`                                                     |
| GET    | `/production/scan/:code`                 | signed in; `production.view` or `finished.receive` decides the answer |

## Craftsmen's pay (الأجور)

`modules/wages`. Craftsmen are paid every Saturday for the pieces they made from the Saturday to the Friday before it.
Nobody types a count again: pay is worked out from `production_outputs`.

- **Start week** (`wages.startWeek`, set on the pages, not in the settings screen): output and money before it never
  count. It can change until the first payment.
- **Prices** (`wage_prices`): one a step for all models and both factories, from a Saturday on. The price of a week is the
  latest that is not after it, and the first price of a step also covers the weeks before it. A new one can start from
  the week being paid, the running week or the next. The old value of a price that is written again is in the activity log.
- **A craftsman's own price** (`wage_worker_prices`): in place of the step's price for that person and step, from a Saturday
  on and never for the weeks before it. A row without a price puts them back on the step's price. Two people on the same
  machine can so be paid differently.
- **Pocket money and advances** (`wage_advances`): one live row for a craftsman, day and kind. A new amount cancels the row
  and writes another. A save covers a whole day, sends what each box had when it was loaded, and is refused as a whole when
  someone else changed one of them (`ADVANCE_CHANGED`). Without `wages.view` the answer has no `pay` part, on the server.
- **Payday** (`wage_settlements`): pay − pocket money − advances + what is left from before. "From before" is every row no
  live payment covers yet: a rest that is carried, and corrections written after their week was paid. The old payment does
  not change. Only the last week that ended can be paid, on its payday or in the days after. A net under zero is carried
  and a missing price holds the craftsman back (WG-11).
- A payment covers its output and advances, and keeps its figures. Its `id` comes from the screen, so sending it twice
  pays once; a sum that is not the one on the screen refuses the whole request (`PAY_CHANGED`). Only the craftsman's
  latest live payment can be cancelled, with a reason; its rows are open again and the payment stays on record.
- **Papers**: the week's list to be signed (`wage-list.hbs`; everyone of the week, whatever the page was searching for) and a
  craftsman's statement with a line for each of the two who sign (`wage-statement.hbs`). One copy each.
- Keys: `wages.view`, `wages.advance`, `wages.pay`, `wages.prices`. The owner has all four and the accounts the first
  three. Roles that exist get them from `pnpm db:grants`.

| Method | Path                                      | Permission                                      |
| ------ | ----------------------------------------- | ----------------------------------------------- |
| GET    | `/wages/setup`                            | `wages.view`, `wages.advance` or `wages.prices` |
| PUT    | `/wages/setup/start-week`                 | `wages.prices` for all factories                |
| GET    | `/wages/prices?fromWeek=`                 | `wages.view`; the counts of one's own factories |
| POST   | `/wages/prices/check`                     | `wages.prices` for all factories; saves nothing |
| PUT    | `/wages/prices`                           | `wages.prices` for all factories                |
| GET    | `/wages/prices/:stepId/workers?fromWeek=` | `wages.view`; the people of one's own factories |
| POST   | `/wages/prices/:stepId/workers/check`     | `wages.prices` for all factories; saves nothing |
| PUT    | `/wages/prices/:stepId/workers`           | `wages.prices` for all factories                |
| GET    | `/wages/advances?factoryId=&day=`         | `wages.advance` in the factory                  |
| PUT    | `/wages/advances`                         | `wages.advance` in the factory                  |
| GET    | `/wages/payday?factoryId=&week=`          | `wages.view` in the factory                     |
| GET    | `/wages/payday/pdf?factoryId=&week=`      | `wages.view` in the factory                     |
| GET    | `/wages/workers/:id/statement?week=`      | `wages.view` in the factory                     |
| GET    | `/wages/workers/:id/statement/pdf?week=`  | `wages.view` in the factory                     |
| POST   | `/wages/settlements`                      | `wages.pay` in the factory                      |
| POST   | `/wages/settlements/:id/cancel`           | `wages.pay` in the factory                      |

## Assumptions

- **Craftsmen's pay:** Saturday pays for the week that ended the day before; a step has one price for all models, sizes and
  both factories; Friday is a day off beside Sunday; pocket money and advances are taken off in full on the next payday and
  what does not fit is carried; only the owner and the accounts see prices and pay.

- **Production stages:** trousers pass the craftsmen stage without steps, output is recorded on the machine (and counts
  for whoever is on it). Craftsmen are paid by the piece, but only the `wages` module knows it: no screen, print or
  response of the production feature carries a price, cost or wage.
  Also assumed: «البنات» on the craftsmen's sheet is step 11 of the jacket (if it only means the hand-over to finishing,
  stop the step in setup); every stage supervisor has an account; the late limits are the ones in setup and Friday and
  Sunday are the days off; the storekeeper counts before suits enter stock; a finished item is a jacket and trousers
  unless set otherwise.
- **NestJS 11, not 12.** Nest 12 is ESM-only, which breaks Jest (NestJS default) and cannot be `require`d on Node 20.
  **Mantine 8, not 9:** Mantine 9 requires React 19; the spec says React 18.
- **Prisma 6**, with the seed configured in `package.json#prisma` (deprecated in Prisma 7, which changes the config model).
- **pnpm 12** reads install-script approvals from `pnpm-workspace.yaml` (`allowBuilds`); that file therefore has
  one setting besides the two packages.
- **Sprint 1:** `GET /meta/roles`, `/delegations/candidates` and `/audit/actors` exist so the admin pickers work with only
  the permission of their own screen. `@Authenticated()` and `@SuperAdminOnly()` are extra markers next to
  `@RequirePermission` / `@Public()` (for "any logged-in user" and the verify endpoint); `BootCheck` accepts all four.
  Role-key edits follow the same "you can't give what you don't hold" rule as overrides; `Role` gained `isActive` (needed
  to deactivate a role). Deleting an unassigned custom role is a real delete (its audit row keeps the content). Failed
  requests are audited under the endpoint's permission key; 401s are not audited (login failures are, explicitly).
  Delegations cannot be re-delegated, and a delegator's grant is copied per scope. A locked account says so (with minutes
  left) once the lock is active. The refresh cookie is `Secure`, which browsers accept on `localhost` (Safari over plain
  http does not). The "last super admin" rule is covered by "a super admin cannot be deactivated or edited"; there is no
  endpoint that changes `isSuperAdmin`. Acceptance check 3 was run live with an 8-second window (the e2e test uses 2.5 s);
  the mechanism (cache TTL = time to the next boundary) is the same for 2 minutes.
- Sprint 0 demo hashes (bcrypt) are upgraded to argon2id by `pnpm db:seed`.
- `db:migrate` runs `migrate deploy`; creating a new migration is `db:migrate:dev`.
- **Extra files beyond the listed tree:** `backend/src/redis/` and `backend/src/meta/` (needed by `/health` and `/meta/*`),
  `prisma/seed/approvals.ts` and `settings.ts` (the spec lists those seeds but no file for them), and a few `*.spec.ts`.
- `GET /health` returns **503** (body `{ code, message, details: { status, db, redis } }`) when the DB or Redis is down.
- Demo extras not in the spec: `mohamed` gets role `purchasing_sales` (scope ALL, since the spec gives him none);
  9 shelves (`A-1`…`C-3`) in each of the 4 fabric and accessory warehouses (36 rows); 3 customers, 2 suppliers, 2 workshops.
- Approval rules are seeded with `skipIfCreatorHasPermission = true` and no escalation, for all factories.
- Parties have no unique key in the spec, so their seeds match on `nameAr`.
- Document statuses (`Document.status` is a plain string) and the type letters are my proposal, in `common/enums.ts`:
  R, S, T, C, G, W (outwork), CR, SR, X (scrap), V (reversal), O (opening balance) (Sprint 2 fixed W and O).
- Category codes are `FABRIC`, `LINING`, `BUTTON`, `THREAD`, `ZIPPER`, `PADDING`, `PACKING`, `FINISHED`; unit codes are
  `M`, `YD`, `PC`, `SPOOL`, `PAIR`, `GROSS`, `CTN`, `BUNDLE`, `TOP`. Warehouse code suffixes: `FAB ACC WIP FIN CUS SHW`.
- Extra uniques beyond the spec: `(documentId, lineNo)`, `(itemId, locationId)`, `(receiptPriceId, itemId)`.
- `ItemMinLevel.minQty`, `Roll` lengths and `purchaseFactor` use `Decimal(14,3)`; `Roll.unitCostEgp` is money (`14,2`).
- Dev/CI note: `prisma migrate reset` refuses to run when launched by an AI agent without explicit user consent,
  so `pnpm db:reset` is for humans.
- **Sprint 2:** the prototype names were not available to the seed, so the 5 customers, 4 suppliers and 2 workshops use
  plausible names. `Customer.notes`, `Supplier.phone/notes`, `Workshop.notes` and `Currency.isActive` were added (the spec
  asks for them but the schema lacked them). `ImportJob` also stores `payload` (the parsed valid rows) so commit needs no
  second upload. Reads of master data are open to any logged-in user (no `master_data.view` key). Actions on master data
  are audited under the permission key (`items.manage`, …), the entity type and the diff say what changed. Deactivating a
  factory/currency that is still in use is refused. Min levels and item locations: a caller replaces only the entries
  inside their scope and the rest is left alone. The seed retires (deactivates) the 9 Sprint-1 demo shelves that are not
  in the new 5-shelf / 5-drawer layout instead of deleting them.
- **Sprint 3, Part A:** row-level import validation messages (per row and column) are still Arabic only; `messageEn` is
  only set on the commit-failure error. Errors raised with dynamic Arabic text and no explicit English text fall back to
  the generic English text of their code (`errors.en.ts`): the Arabic detail (for example which field name) is not
  repeated in English. English names of seeded locations are "Shelf A-n" and "Drawer n"; the Sprint 1 demo shelves
  (`B-n`, `C-n`) got "Shelf B-n" / "Shelf C-n". `TOP` (توب) is "Bolt". Audit exports still show the Arabic user name only.
- **Sprint 4, Part 0:** item search ranks a bounded candidate set (first 500 matches by SQL, including the base-only
  matches) in memory rather than ranking the whole table in SQL, since the rank (own text vs. base-only) isn't a
  column; 500 is well above any real result set today, but a warehouse with very large/ambiguous catalogs could in
  principle lose low-ranked matches past that cut-off. The refresh-grace race is treated as benign only when the
  token presented is the _immediately preceding_ one in the chain (one rotation back, walked forward); anything
  older is theft, same as before 0.1. Audit checkpoints are saved even when a run finds a difference (as far as the
  known-good prefix goes), on the view that a saved checkpoint that reflects reality is more useful operationally
  than refusing to checkpoint at all — a nightly job still surfaces the failure via the super-admin notification.
  0.8's permission gate is `requireAny` at the type level (template/validate/commit all reachable by holding either
  `items.edit_min` or `items.edit_location`) with the real enforcement per-row/per-column/per-warehouse; a user
  holding neither key gets a flat 403, matching the pattern of other multi-purpose imports.
- **Sprint 4, Part 1 (receipts):** the manager-auto-confirm-on-submit fast path only fires for a ROLE-sourced
  `receipts.confirm` grant (see above) — an interpretation of an apparent spec contradiction (self-submit skips
  `PENDING_CONFIRM` vs. "the confirmer must be a different user, no exceptions"), since an override/delegation grant
  isn't "being the manager". `ReceiptsTaskProvider` and the `GET /receipts` list only intersect ALL/FACTORY-scoped
  grants against the visible-warehouse-id filter, not full WAREHOUSE-scoped row-level scoping (every demo user is
  FACTORY-scoped, so this doesn't show in the seed or tests). Attachments are stored on local disk
  (`backend/uploads/receipts/`, gitignored) — there is no cloud storage abstraction anywhere in the codebase yet to
  reuse. `DocumentPdfService`/the receipt PDF is deliberately generic (no logo, no exact paper-form column layout,
  no multi-copy labels): matching the real paper forms pixel-for-pixel is explicitly a separate follow-up task that
  depends on this one. Demo receipts are seeded through the real `ReceiptsService`, which needs the full Nest DI
  graph; `tsx` (esbuild's decorator-metadata emission) cannot reliably resolve constructor-injected providers for an
  app this size — confirmed with a 3-line repro outside this module entirely — so that one seed step runs through the
  project's existing ts-jest pipeline instead of `prisma db seed` (see the Receipts section above). The frontend
  receipt form lists every active item of the matching tracking mode (ROLL for FABRIC/LINING/CUSTOMER_MATERIAL
  warehouses, QUANTITY for ACCESSORY) rather than a true per-warehouse-kind category mapping, since that mapping is
  backend-only; the dashboard task widget and notification bell cover receipts only, the one module this sprint
  built (every screen has read real data since; `frontend/src/app/no-samples.test.ts` keeps sample data out). The frontend screens follow
  the existing design-system conventions pixel-for-pixel is not attempted against the `docs/design/screens/`
  mockups given the size of this sprint; the drawer/form/list structure and every action-by-status-and-permission
  rule are real.
- **Brand/paper-forms/seed task:** factory and warehouse naming (F1 Warraq, F2 Shubra, and each factory's own
  WIP/cutting-floor name) was inferred from the pack's photos and `factory-seed-data.json`, not confirmed by the
  owner — flagged here for sign-off, as the original spec itself asked for on anything ambiguous. All 11 real
  customers are seeded as `WHOLESALE`; the pack carries no customer-type field, so this is a guess, not a fact from
  the data. `Excel exports` (the "company name + report title in the first two rows" row of section 1's table)
  was **not implemented** — both `stock-read.service.ts#exportMoves` and `audit.controller.ts`'s export build their
  header row straight from `ws.columns`, and inserting banner rows above that needs real restructuring of both;
  deferred rather than rushed. The favicon/apple-touch-icon uses one 512px PNG for both `rel="icon"` and
  `rel="apple-touch-icon"` rather than a generated multi-size icon set, since the pack supplies one size. The 4
  company lining/fabric items' English names (`COMPANY_ITEM_EN` in `factory-items.ts`) are my own translations of
  the Arabic names in the pack — not supplied by the factory. `pilot.requirePaperSerial` defaults to **true**
  (paper books are still in daily use); this is why every seeded demo receipt (Sprint 4's 8 and this task's 2) now
  carries a `paperSerialNo`, and why the e2e `createDraft` test helper injects one unless a test overrides it.
  The roll-label shield's aspect ratio (564/720) is hardcoded from the shipped PNG's own `IHDR` dimensions rather
  than read at runtime, since `PdfLabelGenerator` only has the image bytes, not a decoder — an admin-replaced logo
  with a different aspect ratio would print stretched until that constant is updated by hand.
- **Sprint 5:** cancel-and-reinvoice reuses the same `SalesInvoice` row (same id/year/number) instead of inserting
  a second one, since `issueDocumentId` is `@unique` ("exactly one invoice per issue" is a schema-level rule, not
  just a service check). The delivery note is state on the invoice (`deliveryNoteSignedAt`/`Photo`), not a separate
  document type, since it never has its own number or independent lifecycle. `GET
/invoices/price-suggestion/:itemId/:customerId` is gated directly by `sales.invoice` rather than relying on the
  price-mask interceptor, because that interceptor only strips `@PriceField()` properties from objects built
  through `make()`, and this endpoint returns a plain `{unitPrice}` literal. PIECES-unit order lines track only an
  aggregate `piecesIssued`/`qtyPiecesBySize`, not a pending per-size breakdown — a size that's been fully issued
  isn't separately flagged as such before the whole line reaches its total. No dedicated `/finished/sets` screen
  was built; `/orders/:id/issue` (propose + post, same screen) was treated as covering it. The item/size picker on
  that screen and the PIECES line's size-entry are both simple typed-number inputs, not a richer grid widget. There
  is no dashboard widget surfacing open series/orders yet. The "0b-corrections" UI (editing a posted series plan,
  correcting a miscounted receipt line) was not built — a series can still be corrected by recording a variance, and
  a receipt by reversing and re-posting. The Design registry, unknown-stock reclassification, and weight-based
  receiving have schema groundwork only (the `Design` model, the `stock.reclassify` permission key) — no
  service/controller exists for any of the three, so Section 8's seed data could not include the registry's 230
  legacy codes or unknown-owner rolls with a pending reclassification (the reserved unknown-owner customer row
  itself is seeded, since that's just data). `Factory.seriesPrefix` had existed in schema since 0b.8 but nothing
  had ever set it; the seed now does ("S" at Warraq, "" at Shubra).
- **Sprint 6 (fabric side, backend only):** `DOCUMENT_TYPE_LETTER` gives `FABRIC_ISSUE` the letter `FI` (the spec
  named no letter) and `CUTTING_RETURN` the letter `CB`, not the spec's `CR` — `CR` was already taken by
  `CUSTOMER_RETURN`. All four fabric-issue kinds (`TO_CUTTING`/`SOLD`/`OUTSIDE_MAKER`/`BACK_TO_CUSTOMER`) share one
  `ApprovalRule` (`fabric.issue.approve`) rather than a toggle per kind. `OUTSIDE_MAKER` and `BACK_TO_CUSTOMER` both
  post through the existing `RETURN_OUT` `MovementType` (the enum is closed; `fabricIssueKind` on the document is
  what tells them apart for reporting), and `SUPPLIER_RETURN` always posts as `RETURN_OUT` too. Fabric issued
  `TO_CUTTING` has no formal destination stock balance on the WIP warehouse — it is simply consumed from the fabric
  store, and reconciled against the series by directly querying `FABRIC_ISSUE`/`CUTTING_RETURN` documents
  (`SeriesService.fabricOutstanding()`), the same pattern `FinishedReceipt` already uses against `SeriesPlanLine`.
  "Mark consumed" write-offs reuse the existing `SeriesVariance` model with a new reason, `FABRIC_CONSUMED`, through
  the pre-existing `POST /series/:id/variances` endpoint, rather than a new model/endpoint. `SUPPLIER_RETURN`'s
  `DOCUMENT_STATUSES` had no `REJECTED` value (only `DRAFT/PENDING_APPROVAL/POSTED/CANCELLED`), so a rejected
  supplier return is set to `CANCELLED`. `CustomerFabricOrder.number` is drawn from the same per-factory
  `seriesNextNo` counter as `Series.no` (an order and a series share one numbering line, so a first cut can reuse
  the order's own number — see `SeriesService.open()`). Transfer `driver`/`vehicle` are folded into the document's
  free-text `notes` (no dedicated columns exist on `Document`/`DocumentLine` for them). `TransfersService.resolve()`
  saves the owner's decision on the line and acts on it: `LOST` writes the missing goods off, `SENT_BACK` returns them
  to the source (not for part of a roll), and `FOUND_LATER` leaves them in transit, to be received by calling
  `receive()` again once the roll/quantity turns up (`endTransit` already supports more than one call per
  document). The spec's `transfers.resolve` permission key was mapped onto the pre-existing `transfers.decide_diff`
  key instead of adding a duplicate. The sample-photo feature (on an item and on a customer-fabric-order line) was
  skipped entirely — not built, not scaffolded at the schema level. Sections 5 (fabric sold by the meter — invoice
  integration), 6 (outside-makers follow-up screen) and 9 (dashboard/stock screens) are backend-data-ready but have
  no frontend; no frontend route was built for any Sprint 6 module (orders, fabric issues, cutting returns,
  transfers, supplier returns) — consistent with this sprint being backend-only. The unknown-stock reclassification
  and weight-based-receiving gaps flagged at the end of Sprint 5 are still open. `TransfersService.receive()`
  originally scoped its `transfers.receive` check to the transfer document's own (source) factory, which meant the
  _destination_ factory's manager — the one actually confirming the goods arrived — could never pass the check;
  fixed to scope by the destination warehouse's factory instead. Section 10's seed data
  (`prisma/seed/fabric-flow.ts`, run from `seed-demo-receipts.run.ts` like the other real-service seeds) covers a
  customer fabric order for customer 02 (received 5000m, 4000m cut, 1000m left on the roll — the task spec's exact
  numbers), a Shubra series with a roll partly cut and partly returned (left open on purpose), a SOLD issue (no
  invoice behind it — section 5 isn't built), an OUTSIDE_MAKER issue (only the issue leg — the follow-up screen is
  frontend), a Warraq→Shubra transfer received one roll short and left `RECEIVED_WITH_DIFF` unresolved (pending the
  owner's decision, as asked), and an approved supplier return.
- **Sprint 5 close-out, continued (unknown stock, reclassification, weight-based opening-balance receiving).**
  Weight-based receiving (`resolveRollLength`, 0b.6) was already wired into receipts; this pass wires it into
  the opening-balance Excel import too — `Rolls` sheet rows accept either a length or a weight (kg) column, not
  both, converted via the item's design `metersPerKg`. The `Rolls` sheet also gained an optional `owner` column:
  a value of "unknown"/"غير معروف" marks the roll `ownerUnknown` on receiving. Column order in the sheet is
  item, lot, length, location, weight, owner — weight/owner were appended after location rather than inserted
  nearer length, purely so existing positional test fixtures (and any hand-built upload files already out there)
  keep working; header-text matching in the parser means order never mattered for real uploads anyway.
  `Roll.ownerUnknown` is a new persisted column (it wasn't enough to carry the flag only on the receiving-time
  `DocumentLineRoll` row, since the "unclassified fabric" filter/KPI needs to query live stock, not history).
  Unknown-owner stock stays `ownerCustomerId: null` (company-class placement in an ordinary fabric warehouse) —
  it is not modeled as belonging to the system "unknown" customer the way real customer material is, since that
  would force it into a `CUSTOMER_MATERIAL` warehouse (`assertPlacement`), which opening balances explicitly
  cannot target. `GET /stock/unclassified` is the new KPI endpoint (rolls + total length); `GET /rolls?owner=unknown`
  filters to just those. Company stock value (`factoryValues`, `stockRows`) now excludes `ownerUnknown` rolls from
  the priced total the same way it already excluded customer material, so unknown stock counts in quantity but
  not in value, as asked. The `RECLASSIFICATION` document (letter `K`, already numbered from Sprint 5) is a real
  module now (`stock/reclassification/`): a roll or a quantity moves from one item code to another as a genuine
  paired `RECLASSIFY_OUT`/`RECLASSIFY_IN` stock movement (two new `MovementType` values), gated by `stock.reclassify`
  to request and the existing `stock.opening_balance.post` to approve (already seeded as the rule's permission).
  A reclassified roll is consumed under its old item/code and a **new** roll is created under the correct item
  with the same remaining length — the old roll ends `CONSUMED`, matching how a partial-roll cut already creates
  a new code rather than mutating one in place. Reclassifying into a customer-owned item code is not specially
  supported: the stock engine's own placement rule (customer material only fits a `CUSTOMER_MATERIAL`/`WIP`
  warehouse) will refuse it if the physical stock would need to change warehouse kind — that needs a transfer,
  not a reclassification, and is out of scope here. Design registry admin screen, fabric-code owner labels on
  frontend item displays, and print-template installation are still open — not attempted this pass; see the
  final close-out report for the honest state of each.
- **Migration dates, fixed systemically.** `check-migrations.ts` (added during the Sprint 5 close-out) was never
  actually wired into anything — `pnpm lint` only ran ESLint — so it had never run since the one folder it was
  written to catch. Running it for real showed the whole chain from `20261206090000_sprint3_bilingual_names`
  onward was future-dated (each sprint's migrations were originally authored several in-story days ahead of the
  previous one, against a repo with zero real git commits, so the script's "commit time" cutoff always falls
  back to the real wall clock). Fixed by renaming every migration folder from `sprint3_stock_engine` through
  `sprint5_closeout_reclassification` to sit, in the same relative order, within `2026-12-06` (today's real UTC
  date) instead of spread across `2026-12-07`–`12-11`; realigned the dev database's `_prisma_migrations` rows to
  match (via direct `UPDATE`, not `prisma migrate reset`, since this session has a live Postgres with real seeded
  data and Prisma's own safety guard correctly refuses a destructive reset without live user consent); and added
  `pnpm --filter backend check:migrations` to the root `lint` script so this class of bug cannot recur silently.
- **Print templates, rebuilt on the stricter pack (`docs/print-templates/MUST-MATCH-PROMPT.md`).** The old
  pdfkit-drawn documents are gone; all 8 approved templates (`backend/assets/print/templates/*.hbs`, copied
  verbatim from the pack, never ported to JSX/pdfmake) now render through Handlebars → HTML → headless
  Chromium `page.pdf()`. `pnpm print:check` renders every `samples/*.json` through the app's own
  `DocumentPdfService`, rasterizes each page, and pixel-diffs it against `preview/png/` — all 15 pages across
  all 8 templates currently match at **0.000%** difference (threshold is 0.5%), and font embedding was
  confirmed with `pdffonts` (Readex Pro actually embeds, not a fallback). Two real, non-obvious engineering
  problems surfaced and were fixed, not worked around:
  - `page.setContent()` + `<base href="file://…">` (the literal wording in the spec) silently fails to load
    local `file://` CSS/fonts/images from an `about:blank` document — a genuine Chrome security restriction.
    Fixed by writing the built HTML to a real temporary file next to `templates/`/`assets/` and navigating
    there with `page.goto('file://…')` instead, exactly like the reference `render.js` already does.
  - Puppeteer 26 is ESM-only. A dynamic `import('puppeteer')` from this CommonJS-compiled class works fine
    under `tsx` (used by `print:check`) but is unreliable under Jest: in a single `--runInBand` run covering
    multiple e2e spec files, the _first_ file to trigger the import "wins" the VM's dynamic-import callback,
    and every later file's attempt throws `"You are trying to import a file after the Jest environment has
been torn down"` — regardless of which file is actually running, and regardless of whether that first
    file (`labels.e2e-spec.ts`, which never touches Puppeteer) has anything to do with printing. Rather than
    patch around Jest's VM sandboxing (`--experimental-vm-modules` unblocks the single-file case but not this
    cross-file one), `HtmlPdfRenderer.renderPdf()` now shells out to `assets/print/render-worker.mjs`, a
    small standalone ESM script run as its own `node` process via `execFile` — a fresh OS process has Node's
    native ESM loader and is never inside Jest's module registry, so the problem can't recur no matter how
    many spec files touch printing in one run. The tradeoff is a fresh Chromium launch per print instead of
    one long-lived reused browser; acceptable for how often a factory actually prints a paper form. Proven
    by running the **full** e2e suite once with the old in-process dynamic import (cascading failures from
    the second spec file touching a PDF route onward) and once with `render-worker.mjs` (every print-route
    e2e test across receipts/finished-goods/fabric-flow passes; see the close-out report for exact counts).
  - Also fixed while cross-referencing the new pack against existing code (all three pre-dated this session,
    unrelated to the Puppeteer rewrite): `print-copies.ts`'s and `settings.service.ts`'s default second-copy
    label baked in the literally-forbidden `"صورة - أ. محمد جمال"` text; `company.legalNameAr/legalNameEn/
brandLine` defaults were the old `ADAM'S`/`"Adam's Ready-Made Garments"` wording, not `"المراكبي"`/
    `"ELMARAKBY"` as every sample in the new pack uses; `print.copies.DELIVERY_NOTE`'s default had both the
    wrong labels and the wrong order. All three are fixed in both `settings.service.ts` and
    `prisma/seed/settings.ts`.
  - Fabric issue and supplier return now print through the same engine (`fabric-issue.hbs`, from the
    approved pack, and a new `supplier-return.hbs` — the pack has no supplier-return sample, so this one is
    built from `fabric-issue.hbs`'s own layout/CSS classes plus a السبب/Reason column, not invented from
    scratch, and is **not** covered by `print:check`'s pixel-diff proof since there is no reference PNG for
    it). The older task wording ("fabric issue shows a kind line under the title") isn't literally present in
    the approved `fabric-issue.hbs` — the `destination` field already carries that distinction per kind
    (cutting floor name, customer name, or outside maker name), and editing the shared template would break
    its own pixel-diff proof against the pack's preview PNG, so it was left as the pack has it.
  - **The remaining 4 templates (series-card, finished-receipt, finished-issue, transfer) are now wired
    into real endpoints**: `GET /series/:id/pdf`, `GET /finished/receipts/:id/pdf`, `GET /finished/issues/:id/pdf`,
    `GET /transfers/:id/pdf` (same `@Authenticated()` + internal `access.require()` pattern as every other
    PDF route). `series-card`'s data has a real schema gap: the pack's sample shows a per-fabric-color
    `bySize` breakdown, but nothing in the schema links a cut fabric color to the finished-size plan it
    produced (`SeriesPlanLine` is per finished SKU only, with no per-fabric-color dimension, and there's no
    `SeriesFabricLine`-type model). When a series has exactly one fabric color cut against it, the series'
    whole planned-by-size total is shown against that one line (unambiguous); with more than one fabric
    color the per-size cells are left blank rather than guessed. `finished-issue`'s `batch`/`sets`/`remaining`
    fields are derived from the issue's own internal `orderLineDeltas` bookkeeping (already used by
    `reverse()`) and a sibling-issue count, not new columns. Two new `print.copies.*` settings
    (`FINISHED_RECEIPT`, `TRANSFER`) were added — `finished-issue` reuses the existing `ISSUE` key (its
    sample's first-copy label is identical) and `transfer`'s driver/vehicle are parsed back out of `notes`
    (the one place they're written, in the same request/response cycle, by `TransfersService.create`).
  - **A second, more serious instance of the same "default fixed in code, never fixed in the live row"
    problem**, found only by printing from real seeded records rather than literal `samples/*.json` (which
    bypass the `Settings` table entirely): this dev database's `settings` table had its `company.legalNameAr`
    (`"شركة آدمز للملابس الجاهزة"`) and, separately, `print.copies.RECEIPT`/`print.copies.ISSUE`'s second-copy
    label (the literal, explicitly forbidden `"صورة - أ. محمد جمال"`) still set from before either fix, since
    `seedSettings()` only creates a row once and never overwrites an admin-editable one. `print:check` could
    never catch this — it renders samples with the company name and copy labels hardcoded, never touching
    `Settings` at all. Corrected the three live rows directly (same values `SETTING_DEFAULTS` already has);
    there is no general mechanism to detect "a default changed after a row was already seeded" short of a
    real settings-migration/versioning system, which is out of scope here — worth a line in a future sprint
    if this class of fix recurs.
