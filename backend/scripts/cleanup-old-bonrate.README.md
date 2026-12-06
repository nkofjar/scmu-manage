# Scoped old Bonrate cleanup — MKS2604416500019 only

**No database has been accessed to develop or verify this tool. No actual data has been deleted. The existing no-live-writes restriction remains in force. These commands document a future operator workflow, not permission to run it. Database reads also need separate authorization.**

## Safe verification now

From the repository root:

```sh
node --test backend/test/cleanupOldBonrate.test.js
node --check backend/scripts/cleanup-old-bonrate.cjs
```

The test suite uses synthetic in-memory transactions. It loads the actual HTTP deletion service source with a strict dependency-map loader; unknown imports fail closed. It does not import application startup, Prisma, dotenv, read credentials, or contact a database. No build, migration, restart, or commit is needed.

## Offline first (no runtime/database import)

Supply an already-authorized, appropriately redacted JSON snapshot, not an environment file:

```sh
node backend/scripts/cleanup-old-bonrate.cjs --bill MKS2604416500019 --snapshot reviewed-snapshot.json --work-id OLD_WORK_ID
```

Snapshot structure: `{bill, parent, charges, assessment}`. `bill` and `parent` correspond to `billDriverOperations.context()`; `assessment` corresponds to `billDriverOperations.list()` and includes `version`, `billVersion`, `readOnly`, and projected works with explicit `deleteBlockedReason:null`; `charges` includes all potentially linked rows with `payments` and `invoiceItem`. The parent includes the actual `data.driverOperations` state and bill membership. Published dispatches must contain their original `pdfBase64` and `pdfSha256` if their integrity is to be checked offline. Protect snapshots as sensitive artifacts and never commit them.

Offline results always include `OFFLINE_SERVICE_GUARDS_UNVERIFIED`, are non-executable, and exit **2**. A snapshot cannot prove current payroll/approval/lifecycle state. The tool emits only scope, work/charge/dispatch IDs, versions, blockers, and the digest; it does not emit PDF bytes or full source rows.

## Future database workflow — NOT RUN / separate authorization required

After explicit authorization for database access and, separately, live writes, use the normal operator-managed runtime environment. This script deliberately does not load dotenv or print connection/provider error details.

1. Read-only dry run (the default; PostgreSQL transaction is explicitly READ ONLY):

```sh
node backend/scripts/cleanup-old-bonrate.cjs --bill MKS2604416500019 --database --allow-database-access --work-id OLD_WORK_ID
```

2. Review every work ID, legacy COST charge ID, preserved dispatch ID, blocker, and version. Save the emitted `planHash`. Repeat `--work-id` for each explicitly reviewed old work; there is no `--all` option and no automatic discovery/deletion of all work on the B/L. A work is eligible only if it has explicit exclusive B/L ownership, no new economic marker/revenue snapshot, and passes current service safeguards. **The tool does not infer which unmarked rows the business means by “old.”**

3. Only with renewed explicit write authorization, execute the exact reviewed plan:

```sh
node backend/scripts/cleanup-old-bonrate.cjs --bill MKS2604416500019 --database --allow-database-access --work-id OLD_WORK_ID --execute --confirm DELETE_OLD_BONRATE:MKS2604416500019 --actor-id ACTIVE_INTERNAL_STAFF_ID --plan-hash REVIEWED_64_CHARACTER_SHA256
```

A valid active internal staff actor is read from the database, never fabricated. Values are placeholders except the exact B/L and confirmation. Database permissions remain an external operator responsibility; flags are not an authorization substitute.

## Guarantees and fail-closed behavior

- Reject wrong/case-changed/whitespace B/L values, unknown/duplicate flags, duplicate IDs, missing explicit scope, execution without a reviewed SHA-256, or snapshot execution before application imports.
- One SERIALIZABLE transaction, 20-second timeout, no automatic retry. Execution locks the shipping journey, selected B/L, owning job, and linked COST rows with parameterized `FOR UPDATE` reads, then compares the reviewed source digest and versions.
- Normal `billDriverOperations.deleteWork(tx, actor, billId, workId, {version})` remains the only deletion implementation. It rechecks lifecycle, shared work, payroll, finance, and PDF safeguards for every row, advancing versions sequentially. No raw DELETE or direct hand-edited operational-state persistence is used by the CLI.
- A restricted transaction adapter rejects all master/file/document deletes, B/L deletes, nonselected charges, cross-journey writes, changed sibling works, budgets/payroll metadata, and altered or missing published PDF archives. Only the existing exact service writes and audit event are allowed. Future service changes fail closed until reviewed.
- Before commit, read back and verify removal, sequential journey version, unchanged B/L/container/document fields, exact immutable dispatch archive bytes, and unchanged unrelated financial rows. Any failure rolls back the whole batch.
- Old published PDFs remain in `driverOperations.archivedDispatches`, available through existing historical dispatch routes. Original evidence/file/master records are not deleted. The service verifies stored PDF SHA-256; the planner also rejects missing/corrupt bytes.
- Exit codes: **0** successful eligible database dry run or completed execution; **2** blocked/offline plan; **1** invalid arguments or failed transaction. A timeout/disconnect/commit acknowledgment failure is not proof nothing committed: inspect state read-only before retrying. Never blindly retry an uncertain execution.

## HTTP service audit and limitations

Observed route: `DELETE /bl-register/:id/driver-operations/works/:workId` delegates to `billDriverOperations.deleteWork` through `jpt.transaction`, which uses SERIALIZABLE isolation and retries P2034 up to three attempts. The service itself checks staff role and expected journey version, B/L ownership, mutable job/lifecycle, payroll/recap/payment locks, invoice/payment/director-approval dependencies, charge job/B/L/journey/work provenance, and dispatch ownership/integrity. It archives dispatches instead of deleting published PDFs. Its observed persistence is an unconditional journey update after a version check, relying on the route transaction's serializable isolation; the CLI adds explicit locks and no retry. **Do not call the service outside an appropriate transaction.**

The HTTP deletion code was inspected and exercised with mocked dependencies but not edited here; the parent owns `billDriverOperations.js`. This cleanup intentionally rejects all new `economicRole`/`economicPurpose`/revenue-marked works even if the evolving general HTTP API permits their deletion. New-company-revenue semantics are not broadened by this old-data tool.

Only isolated tests and syntax checks were executed. PostgreSQL locking, Prisma SQL compatibility, real rollback/concurrency, actual historical data suitability, PDF retrieval after a real deletion, backup/recovery, and database permissions have **not** been verified live. A separate authorized disposable-database concurrency test should precede production use. No migration is included. The repository test script enumerates filenames; this new test must be added by the parent to its owned package test command (or run explicitly) before normal suite registration can be claimed.
