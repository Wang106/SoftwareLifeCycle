# Changelog

## Baselines and release assembly in the browser — 2026-12-21

- `app/release-assembly` and `app/baselines` (catalog, `new`, `[baselineNo]`) give the two backend features their first entry points: assemble a release from an inline manifest or a frozen baseline package, draft a baseline from declared items or from a standard release, then freeze or retire it from the detail page.
- `lib/release-assembly-command.ts` is one frozen table for the four writes — path, role, exact body keys and the closed manifest item shape (canonical text, lowercase sha256, known classification, distribution and AI policy, unique rules). The form, the proxy and the executor read the same table, and a manifest outside the shape is rejected whole as `invalid_manifest` before anything is sent.
- `/auth/release-assembly` is the default-off proxy with its own exact triple (`ASSEMBLY_SUBMISSION_MODE`, `ASSEMBLY_APPROVED_API_BASE_URL`, `ASSEMBLY_APPROVED_APP_ORIGIN`), a 128 KiB bound for a 200-item manifest, and the same private, no-store responses as every other write route. Read-only sessions are refused before any backend POST.
- Backend refusals keep their own names (`baseline_not_frozen`, `baseline_retired`, `baseline_content_diverged`, `manifest_incomplete:<file>`, `snapshot_rejected:<reason>`, `component_not_found:<code>`, …) instead of flattening into a generic conflict; a malformed success body is `outcome_unknown`, never a confirmed creation.
- `GET /api/v1/baselines` and `GET /api/v1/baselines/{baseline_no}` now include `baseline_id`, so the detail page can link straight to a prefilled assembly form.
- The production Worker enables the new triple in both `wrangler.jsonc` files (previews stay read-only); the offline preflight gate list, `check-browser-auth.cjs` and the creation center follow. No migration, no write-contract change.

## Reusable baseline packages, still one snapshot per release — 2026-12-07

- `baseline_packages` (+ `_items`, `_rules`, `_uses`, migration `0035_baseline_package`) store manifest values, never artifact references: a baseline cannot be changed by editing an artifact, and a release can never cite another release's frozen snapshot.
- `POST /api/v1/baselines` drafts a template either by declaring items or by copying the latest frozen manifest of a standard release. `freeze` fixes its digest, `retire` withdraws it; both are `SOFTWARE_MAINTAINER` writes.
- `POST /api/v1/releases/assembly` accepts `baseline_package_id` instead of `items[]`. Draft, retired, foreign-software and diverged baselines are refused by name; a diverged baseline means the declared values no longer match what the release froze.
- A successful copy writes one `baseline_package_uses` row with both hashes — the baseline's template digest and the snapshot's manifest digest — which is the only evidence that the copy was faithful.
- `application_release_details` gains a nullable `baseline_package_id`; existing rows are untouched.
- Write contracts move to thirty-three. The migration head moves to `0035_baseline_package`, and every revision constant, offline manifest example, readiness SQL and migration count follows it.

## One manifest, one transaction, one snapshot — 2026-12-07

- `POST /api/v1/releases/assembly` creates a release and freezes its first snapshot from one inline manifest. The manifest arrives with the creation request instead of after it, so "create" and "freeze" cannot diverge.
- The freeze is not a second implementation: `SnapshotService` gained a `commit=False` mode, and the assembler calls the same validation (private components, empty manifests, controlled items without SHA-256, external items without a distribution rule) inside its own transaction.
- Two duties, both checked: `SOFTWARE_MAINTAINER` on the software and, for a project-scoped release, `CONTRIBUTOR` on the project. The freed-up role question from the earlier design is settled conservatively.
- A `STANDARD` release can finally be created through the API; until now standard releases and their artifacts only came from seed data.
- Replay is receipt-bound: the same `request_id` returns the stored snapshot number and content hash only when the manifest, the associations and the actor still match. Everything else is `assembly_request_conflict`.
- The snapshot still belongs to exactly one release, so one release cannot cite another's frozen manifest; a reusable template is the next step, not this one.
- Write contracts move to thirty. No migration: the four baseline-package tables are deliberately deferred.

## Organization intake, and the two roles that had no endpoint — 2026-12-06

- `PROJECT_ADMIN` becomes a project membership role (migration `0034_project_admin`, check constraint replaced, not widened). Project administration is its own job: it creates customers and projects and grants nothing inside a request chain.
- `POST /api/v1/customers` and `POST /api/v1/projects` are the two objects that could previously only be written by hand. Both take the `request_id` as the row id, append exactly one audit event naming the authenticated principal, and replay the first row only when every declared field and the actor still match. A project administrator may only add a project inside a customer it already administers; the platform administrator may add anywhere. Both are write contracts 28 and 29.
- `GET /api/v1/audit/trail` is the auditor's read: `AUDITOR` (or the platform administrator) sees the recorded trail, still excluding the private ASR and upload receipt families, which stay behind their own reviewed path.
- `GET /api/v1/project-workspace/{project_id}` is the project viewer's read: `PROJECT_VIEWER` gets one project's change requests, application releases, test releases and authorizations in one answer. Both reads work in read-only mode and add no write contract.
- `app/intake` and `app/intake/[operation]` render one form per creation from a single table, so the page, the proxy and the executor cannot drift; `/auth/intake` is the default-off proxy with its own exact triple (`INTAKE_SUBMISSION_MODE`, `INTAKE_APPROVED_API_BASE_URL`, `INTAKE_APPROVED_APP_ORIGIN`) and an 16 KiB bound because a change draft carries long text.
- Both chains are now enabled for the production Worker in `wrangler.jsonc`: the six variables name the session API base and the production origin, so the gate still fails closed if either drifts. Previews stay read-only because their variable block is unchanged and a test keeps it that way.
- The migration head moves to `0034_project_admin`; every revision constant, offline manifest example, readiness SQL and migration count follows it.

## Five request-chain actions in the browser — 2026-12-06

- `app/auth/request-chain` is one default-off proxy for the five transitions (change close, test receive, test close, release effect, production receipt). It is enabled only by an exact triple — `REQUEST_CHAIN_SUBMISSION_MODE=enabled`, `REQUEST_CHAIN_APPROVED_API_BASE_URL` equal to the session API base, `REQUEST_CHAIN_APPROVED_APP_ORIGIN` equal to the session origin — the same shape as the other write proxies.
- `lib/request-chain-command.ts` holds one table of route, role, target pattern and exact body keys per operation, so the page, the proxy and the executor cannot drift. A command with an unknown operation, an extra key or a malformed target is rejected whole.
- The read-only rule is enforced before anything is sent: a read-only session gets `403 read_only_mode` without a backend POST. A separation-of-duties refusal and a missing approval decision are reported as themselves (`separation_of_duties`, `approval_required`) instead of being flattened into a generic conflict.
- A malformed success body becomes `outcome_unknown`, never a confirmed transition.
- `app/requests/[operation]/[target]` renders the chosen transition: only the fields it needs (an `on_behalf_of` for the receipt, an optional `exception_reason` for the effect), the exact request to review, an explicit confirmation, and a result that names the recorded status, the request ID and the original audit number.
- Entry links sit on the change, test release, application release and authorization detail pages.
- `scripts/check-browser-auth.cjs` now proves the proxy answers 405/503 with private headers when disabled, and `REQUEST_CHAIN_SUBMISSION_MODE` is registered in the offline read-only preflight gate list, which a backend test keeps equal to the modes discovered in `frontend/lib`.


## Start the change chain — 2026-12-06

- `POST /api/v1/changes` drafts a change request as `CHANGE_REQUESTER`. Until now the change chain had a closing step and no start, because change requests only came from seed data.
- The draft is written with a `CREATE_DRAFT` audit event naming the acting principal, so the existing closing step now refuses a self-close on real drafts instead of falling back to `separation_basis="no_initiator_recorded"`. A test moves the requester into `CHANGE_CLOSER` and still gets `403 separation_of_duties`.
- Scope guards: the project and the software product must exist, a named customer must own the project, and a `CUSTOMER` request cannot claim `PLATFORM` scope.
- `POST /api/v1/changes` is registered as the twenty-seventh write contract, with `REQUEST_ID` idempotency and a row lock; the three contract-count assertions moved with it.


## Request-chain transitions, separation of duties and on-behalf acceptance — 2026-12-06

- Add the closing steps the chains were missing: `POST /api/v1/changes/{change_no}/close`, `POST /api/v1/testing/releases/{test_release_no}/receive` and `/close`, `POST /api/v1/releases/{release_id}/effect`, `POST /api/v1/authorizations/{authorization_no}/receipt`.
- One shared service (`app/services/request_chain.py`) locks the row, guards the source status, appends exactly one audit event keyed by `request_id`, and replays the original result for an identical replay. No new status column was needed because the existing status fields are free strings; the allowed sources are enforced in code.
- Separation of duties reads the initiator back from the audit trail instead of a new column: whoever recorded `CREATE_DRAFT` / `CREATE` / `DECLARE` / `CREATE_REQUEST` cannot perform the closing step. Legacy rows without an audit trail are allowed and carry `separation_basis="no_initiator_recorded"` rather than pretending the rule was checked.
- Making a release effective without an effective release decision is refused with `409 approval_required` unless an `exception_reason` is supplied; the reason is stored in the event payload.
- Production acceptance is recorded by internal staff, so `0033_authorization_receipt` adds `recorded_by`, `on_behalf_of` and `received_at` to `software_authorizations`. `on_behalf_of` is required and must not be blank.
- The twelve write contracts for these routes are registered, including the five new POST routes; the current-head pins that still named `0031_optional_asr_associations` now name `0033_authorization_receipt` (staging check, retained restore, offline readiness SQL, offline manifest example, demo identities, offline rehearsal constants and their tests).
- The registration form keeps `PROJECT_VIEWER` first in the project-role list, because the first entry is the default selection and the existing tests send it; the nine request-chain roles are appended instead of prepended.
- The offline-context builder and the generated-SQL and fixed-width contracts now count 33 revisions instead of 31; the builder's own `REVISION` constant already named `0033_authorization_receipt`, so its `MIGRATION_INPUTS_BLOCKED` was the count guard alone.
- Verified locally: `pytest` 3615 passed; the remaining failures are the offline-bundle suites that also fail on the previous commit in this environment. `alembic upgrade head` reached `0033_authorization_receipt` on a local PostgreSQL 16 and `\d software_authorizations` shows the three new columns.

## Request-chain role matrix — 2026-12-06

- Add nine project roles for the four application-request chains: `CHANGE_REQUESTER` / `CHANGE_CLOSER`, `TEST_REQUESTER` / `TEST_OWNER`, `RELEASE_REQUESTER` / `RELEASE_APPROVER` / `RELEASE_EFFECTOR`, `PRODUCTION_REQUESTER` / `PRODUCTION_RECORDER`.
- Schema `0032_role_matrix` widens `ck_project_membership_role`. Existing flow roles stay valid and `CONTRIBUTOR` keeps working for the three requester steps, so grants made before this revision do not lose access. No row is rewritten.
- New guard test asserts the Python role vocabulary equals the database constraint, and the migration rehearsal plus read-only API rehearsal now expect 32 migrations and `0032_role_matrix`.

## Merges reconciled — 2026-12-05

- PR #272 (intranet Entra email pilot) merged as `2730588`. The macOS browser job had been cancelled for lack of a runner in the previous attempt; the rerun on `01f61ce` passed backend, frontend, the isolated Chromium journey and CI acceptance.
- PR #277 (loopback verification harness) merged as `665b01f`, with all four required checks green on `527b764`.
- `scripts/local-harness/` was verified from an empty database: bootstrap, three healthy endpoints, and a full walk producing `Original audit receipt verified` plus a matching receipt lookup.

## Local verification harness — 2026-12-05

- Add `scripts/local-harness/`, a loopback-only HTTPS stack (stub OIDC provider, API, web) that lets the application-release creation flow be walked end to end without touching a real environment. Runtime keys, certificates and screenshots stay out of Git.
- Document the two gates that make the public instance read-only, the base64url session key requirement, and the namespace-package shim for `backend/app`.

## Optional application-release associations — 2026-12-05

- The application-release draft form selects a project and a standard release from dropdowns. Each list includes 不选择 / No selection.
- Creating a draft no longer requires a project or a standard release. Either, neither, or both may be bound. Version, release notes and reason stay typed fields.
- Schema `0031_optional_asr_associations` stores a missing association as null. Existing bound rows, including Project X and SSR 5.1.12, are not rewritten.
- Option lists use the public project and standard-release catalogs, so they can load while online submission stays disabled.
- CI correction: the option expressions are wrapped in `<Localized>` for the i18n coverage gate, and the offline migration rehearsal plus the read-only PostgreSQL API rehearsal now expect 31 migrations and `0031_optional_asr_associations` instead of the previous 30 and `0030_private_upload_sessions`.
- CI run 47523565988 on `14ed33b061ac` passed backend, frontend, the isolated Chromium journey and CI acceptance. No deployment is claimed.

## Intranet Entra email pilot — 2026-11-23

- Add an opt-in intranet pilot profile for Microsoft Entra ID. Default compose behavior is unchanged.
- Pre-register company mailboxes and match them case-insensitively within the configured domains and Entra tenant. Access does not depend on `oid`; a seen `oid` may be audited only.
- Reject placeholder tenant, client, and domain values at startup. No live tenant is contacted by configuration checks.

## Status documents reconciled — 2026-11-22

- Align the current status entries with baseline `717bf54c2440fec91734d5b0cf706257c4f679e5` and CI run `44960639202`. Older checkpoints keep their original wording.
- Record one next step: determine the controlled pilot identity provider and environment. Leave private-upload retention undecided.
- Keep roadmap 36/44 and the seven plan denominators. Mark the Plus impact-withdrawal design review completed with merged PR #54. No application, dependency, CI, or deployment change.

## Private upload session preparation — 2026-11-14
- Add default-off, non-HTTP private upload reservation/phase/recovery coordination with synthetic byte tests; no Artifact or real file transfer.
- Add schema0030 recovery metadata and synchronized current offline/health checks while retaining historical0029 evidence.
- Preserve exact actor/scope checks, one-shot storage, immutable receipts, public audit isolation and all normal CI gates.
- File policy, retention, writable deployment and real-user upload acceptance remain open. Business acceptance increment is zero.

## 0.18.45 — 2026-10-19
- 新增 `0026_release_chain_revocation` 永久追加式账本，四类目标严格 XOR/唯一、不可更新删除且有历史时拒绝降级。
- 新增 Release、DeliveryPackage、Distribution、SoftwareAuthorization 四类后台撤销命令与统一 `ACTIVE`/`REVOKED`/`BLOCKED_BY_ANCESTOR` 读取。
- 统一根到叶锁序、原子审计/精确 request 重放，并以数据库旧写者 guard 阻止撤销链继续产生许可型记录。
- 原状态和既有生产事实不重写；actual/Changeover 事实记录保持可用；公共只读和身份/提交门禁不变。

## 0.18.40 — 2026-10-10
- Acceptance更正/撤销增加独立默认关闭提交与原审计恢复协议、前驱绑定回执及冻结控制器；双语更正UI/导出导入待下一包，后端/schema不变。
- Acceptance–DVP现有命令支持原关系绑定的追加式替代与撤销，旧关系/审计不修改。
- SCR串行锁、唯一同criterion后继、精确actor/原审计重试；撤销后可用新ID明确重新分配。
- 覆盖统计及DVP反向关系只计算有效分配；分页保留全部历史、动作/前后ID/有效性及双语审计链接。
- 0022迁移保护历史，存在更正时拒绝降级；更正提交/恢复UI及真实环境验收待完成，所有门控不变。

## 0.18.39 — 2026-10-09
- 补齐新SUPERSEDE审计动作的中文显示，原始动作码/JSON证据保持不变。
- Impact判断支持原ID/同Issue-Release-Snapshot绑定的追加式替代，更正原因必填；旧判断和原审计不修改。
- Issue锁、精确重试、唯一后继/复合外键和原子SUPERSEDE审计保护；有效读取排除显式被替代记录。
- 双语只读历史显示前后判断与独立审计；0021迁移保留旧行，存在更正时禁止丢失关系的降级。
- Acceptance–DVP关系替代、撤销和受控更正提交/恢复UI仍待完成；公共样例只读，身份/提交门控不变。

## 2026-10-09 — Manual cross-session original-request recovery
- Add canonical versioned export and strict same-origin import for all 14 business commands.
- Imported requests remain unknown until matching original actor-bound audit confirms them; import performs no network activity and offers no write or retry path.
- Add bilingual copy/manual-copy/import controls and private business-text warnings, with no credentials or automatic browser storage.
- Backend/schema, public read-only and disabled OIDC/write gates unchanged; real-provider acceptance and broader correction/revocation remain pending.

## 2026-10-09 — Impact / Acceptance / Resource bilingual submission UI
- Connect three independent default-disabled submit/query/retry/result interfaces; all 14 business commands now have bilingual UI.
- Resolve one private USER session for six command groups; preserve unknown original requests across context and independent capability changes.
- Show original judgment/snapshot, criterion/DVP assignment and resource reference text without inferring test success, acceptance completion, file existence or distribution rights.
- No backend/schema change or actual identity/environment enablement; cross-session import and real-provider acceptance remain pending.

## 0.18.38 — 2026-10-09
- Impact审计增加规范nullable evidence_ref摘要，引用不进入活动payload，旧不完整审计保持unknown。
- 新增独立默认关闭Impact/Acceptance提交、原审计恢复、严格回执和冻结控制器。
- 全14类业务代理/控制器已有；三类双语UI及真实身份验收仍待完成。

## 0.18.37 — 2026-10-09
- Resource审计新增版本化规范请求SHA256摘要，保留活动位置/描述隐私，业务与审计原子写入。
- 增加默认关闭Resource提交/原审计恢复代理及冻结控制器；旧无摘要审计保持unknown。
- Resource双语UI、Impact/Acceptance代理/UI及真实身份验收尚未完成。

## 2026-10-09 — Production command bilingual submission UI
- Connect Test Release, Deployment and Changeover confirmed send, original-audit query and exact-byte retry through the independently disabled production gate.
- Project only current signed-in session booleans, freeze uncertain requests across context/capability changes and show original DRAFT/PENDING/COMPLETED receipts with independent evidence links.
- Preserve UTC audit microseconds; no inference of test success, installation, actual software or physical flashing. Public sample remains read-only; real identity/internal acceptance and cross-session import are pending.

## 2026-10-05 — Authenticated self identity and scoped-grant pages (0.18.28)

Added private current-identity and paginated own-active-grant GETs, reusing OIDC authentication and exact ACTIVE principal resolution. Strict filters, complete counts, suspended/other-user exclusion and no-store responses prevent anonymous or cross-user identity fallback. SQLite/PostgreSQL regressions cover signed tokens, identity changes and growing grant collections. No browser session, selected provider, admin mutation, schema or public-write change.

## 2026-10-05 — Explicit Preview URL activation and Work handoff

Both Wrangler entry configurations now opt into Preview URLs. The deploy preflight rejects missing/disabled/non-boolean activation, with regression coverage. Reconciled the interrupted Work handoff against PR#2: root Preview configuration has successful CI and a provider deployment, but the host is disabled. Recorded that activation requires a production deploy before branch URL verification. Default Chinese/English behavior, API/schema and fixed progress remain unchanged.

## 2026-10-04 — SCR/Issue retirement and seven-plan percentages

- API 0.18.23 retires 8 reviewed SCR/Issue GETs (27 total); exact historical selection and owned bounded successors remain. Shared helpers and all 14 commands stay.
- Seven fixed milestone ledgers and reproducible reporting/checks establish plan percentages 50/0/20/33/40/20/0; compatibility governance advances 40% to 50%. ROADMAP stays 34/44.
- Backend 1132 passed (126 real PostgreSQL), frontend 448 passed, build and 21 production SSR groups pass; migration checks pass. Cloud verification recorded below; public sample stays read-only.

## 2026-10-04 — Production/distribution compatibility retirement

- API 0.18.22 retires 11 additional reviewed legacy GET routes (19 total), with exact revision/UUID/delivered-Snapshot migration guidance. Bounded successor reads, shared helpers and all 14 commands remain.
- Backend 1111 passed (126 real PostgreSQL), frontend 448 passed, migration head/upgrade checks pass; final production build and 24 actual production SSR groups pass; cloud evidence recorded below after verification.
- Plan defines seven work groups, current-version 44/44 acceptance and separate company release approval/future scope. Progress stays 34/44 while compatibility families remain; public sample stays read-only.

## 2026-10-04 — First reviewed compatibility read retirement

- API 0.18.21 retires eight organization/manufacturing GET routes with explicit 410, successor URLs and required UUID pins; no DB or rich graph loading. Shared comparison helpers, bounded views, release-matrix and all 14 commands remain.
- Backend 1086 passed (126 real PostgreSQL), frontend 448 passed, production build and schema/upgrade checks pass. 33 production SSR groups pass (24 organization + 9 manufacturing); cloud deployment evidence recorded below after verification.
- Chinese development plan adds ordered acceptance gates and dependencies. Other compatibility families remain; ROADMAP stays 34/44 and read ledger 17/17. Public sample stays read-only.

## 2026-10-04 — Bounded manufacturing directory and site detail

- API 0.18.20 separates full scalar site statistics/context from bounded sites and owned line/latest-deployment pages. Chinese/English pages preserve complete counts on failed/empty windows, stored-state semantics and exact supported detail/preparation links.
- UUID/code site resolution, ambiguity/pin checks, stable ordering, first-line/recorded-batch context and missing metadata are verified. No migration/write change; public staging remains read-only.
- Backend 1069 passed (126 real PostgreSQL), frontend 448 passed, production build and 9 production SSR groups passed. Read-consumer ledger completes 17/17; ROADMAP 34/44 remains because old compatibility endpoint retirement/bounds are not complete. Cloud rollout verified, record below.

## 2026-10-04 — Bounded organization directories and profiles

- API 0.18.19 replaces six supplier/customer/project frontend bulk consumers with complete SQL counts, scalar context and owned bounded collection pages. Exact software/release/project/site links, customer region and bilingual profiles remain.
- Strict filters, ambiguous project codes, exact parent UUID pins and failure/empty-page count states are verified. Legacy latest-release scope is retained; no migration or command change.
- Backend 1048 passed (125 real PostgreSQL), frontend 435 passed, production build and 24 production SSR groups passed. ROADMAP 34/44/read groups 16/17 unchanged; remaining group-17 consumers are manufacturing reads. Cloud rollout verified; record below.

## 2026-10-04 — Bounded Issue detail and impact evidence

- API 0.18.18 adds full Issue counts and independently bounded linked SCR/candidate/complete judgment-history pages. Exact impact review splits scalar context/judgment from distinct frozen components and latest exact execution pages.
- Both bilingual pages retain full counts, independent cursors and exact UUID links/preparation. Historical judgments select recorded Snapshot; stale missing freeze rejects new evidence. Software membership remains review scope, not inferred impact.
- No migration or write change; head 0018. Group 17 remains partial (organization/manufacturing reads); ROADMAP 34/44 and read ledger 16/17 unchanged. Verification/rollout below.

## 2026-10-04 — Bounded SCR coverage

- API 0.18.17 separates full SQL coverage summary from bounded candidates/gaps/definitions/items and exact selected-group test/criterion-history pages. Full counts, independent cursors, bilingual UI and exact preparation links remain.
- Preserves distinct Issues, outside-SCR exclusions, latest exact frozen execution result, null/rounding and live-definition semantics. Paging pins historical execution context; stale missing freeze rejects new evidence.
- No migration/write change; schema 0018, public read-only, ROADMAP 34/44 and read ledger 16/17 unchanged. Group 17 remains partial; verification and cloud rollout recorded below.

## 2026-10-04 — Bounded SCR detail

- API 0.18.16 adds scalar SCR summary/full counts, four independently bounded collections and two exact owned point/plan item pages. The bilingual detail page preserves parent metadata, independent cursors, cross-plan assignments and exact item links.
- Counts remain complete on empty/failed child pages; assignments are not execution evidence. Required SCR/child UUID selection checks prevent mixing parents. Legacy APIs and coverage remain.
- No migration or write change; head 0018, public staging read-only. Read ledger 16/17 (94%) and ROADMAP 34/44 (77%) unchanged; group 17 remains partial. Verification/rollout results recorded below.

## 2026-10-04 — Bounded SCR and Issue directories

- API 0.18.15 adds strict bounded catalogs and complete filtered SCR statistics. Verification/ready status markers preserve prior case-sensitive display semantics. Exact SCR UUID scope filters select stored fields; Issue projection omits descriptions/rich child histories.
- Both default-Chinese/English directories preserve filters, exact links and full counts on beyond-end pages; failed/invalid reads show unavailable and unknown counts. Legacy bulk/profile APIs remain.
- Full Python 3.12 backend 965 passed (121 real PostgreSQL), 7717 warnings, no skips; frontend 385 passed, no skips; Next/OpenNext production build and schema SQL checks passed. No migration, head 0018; write guards unchanged.
- Group 17 is partial: two directory consumers migrated, rich profiles and organization/manufacturing reads remain. Read ledger stays 16/17 (94%), ROADMAP 34/44 (77%). Public staging remains read-only; CI PR #1 stays open. Live rollout verification passed (record below).

## 2026-10-03 — Bounded release directories and exact legacy resolver

- API 0.18.14: SSR/ASR catalogs add strict filters, full counts and bounded pages; latest ASR Snapshot uses a scalar SQL projection. Releases remain visible when optional metadata is missing.
- Both bilingual directory pages preserve filters/counts/exact links and distinguish unavailable from beyond-end. Legacy ASR links use exact UUID-or-version LIMIT 2 resolution, including ambiguity and old releases beyond 200 rows. Compatibility APIs retained.
- No migration; schema head 0018. Full Python 3.12 backend 948 passed (120 real PostgreSQL), 7665 warnings, no skips; frontend 378 passed, no skips; Next/OpenNext production build passed.
- Read ledger 16/17 (94%); ROADMAP 34/44 (77%) unchanged. Rich profiles/domain catalogs, approved identity/session, submission/recovery/corrections and operations remain. CI PR #1 remains open, not counted in main. Public staging remains read-only; live verification passed (record below).

## 2026-10-03 — Bounded readiness and policy aggregation

- API 0.18.13: fixed current summary and Snapshot-pinned approved-exception pages. Shared policy uses SQL CASE/EXISTS, preserving eight gates, nullable/empty/duplicate policy semantics and live declarations. Stale current pins return 409; legacy arrays/evaluate retained.
- Chinese-default/English UI retains full UUID/hash, raw/effective gates, reason/control and full count on page failures. No write grants/receipt inference. Read ledger 15/17 (88%), ROADMAP 34/44 unchanged.
- No migration, head 0018. Full backend 932 passed (119 real PostgreSQL), 6024 warnings, no skips; frontend 369 passed, production build and 10 actual SSR groups passed. Existing write safety/public read-only mode unchanged.

## 2026-10-03 — Bounded ASR passport

- API 0.18.12: fixed summary/counts and four bounded histories pinned to exact release, Snapshot and decision UUIDs. Missing metadata never widens deliveries; historical RELEASE cannot override current/latest context. Legacy endpoints retained.
- Chinese-default/English passport preserves full hashes/identity, notes/actor/time and independent failure/count/pagination displays. Read ledger 14/17 (82%); ROADMAP 34/44 unchanged.
- No migration, head 0018; write safety/read-only mode unchanged. Full backend 904 passed (115 real PostgreSQL), 5769 warnings, no skips; frontend 357 passed, production build and 12 actual SSR groups passed.

## 2026-10-03 — Bounded SQL frozen Snapshot comparison

- API 0.18.11 adds exact-pair summary and bounded file differences; SQL fields/counts/rule multisets preserve duplicates and NULL/empty codes without relying on rule UUID/order. Whole-manifest duplicate identities return 409. Legacy API remains.
- Chinese-default/English comparison pins both Snapshot identities, preserves full hashes/metadata/counts and links bounded per-side rule inspection. No migration, schema 0018; command safety and public read-only mode unchanged.
- Full backend 875 passed (111 real PostgreSQL), 5456 warnings, no skips; frontend 339 passed, final production build and 11 production SSR groups passed.
- Read scope groups advance 12/17 to 13/17 (76%); ROADMAP remains 34/44. Four broad read groups, approved identity/submission/corrections/ops remain.
Online verification after feature commit `78eeceb6ec874829472da40bb6d38e6deb79d9b8`:
Render `dep-db00s3g473hc73fn5hi0` is live for that commit, finished
2026-10-02T20:04:20.460688Z UTC / 2026-10-03 Asia/Shanghai. Health HTTP 200 /
API 0.18.11 / 0018_asr_evidence_index; independent read-only SQL confirmed the schema.
SNAP-007 UUID ce782633-9f46-49aa-8853-322672d4df98 → SNAP-008 UUID
c6f38c25-c42e-4bdb-8327-e16f7e85dd7b matched saved legacy identity, metadata/hash-match
and full counts (4 added, 0 removed/modified/unchanged). Four distinct one-row file
pages matched every public field and per-file rule count; no nested policy rules or
private reference. Reverse produced 4 removed; SNAP-008 self-comparison 4 unchanged
and an empty changes page. Strict/missing/wrong-pin/unknown/filter/beyond-end checks
passed. Exact ELF side lookup returned one frozen file and zero rules. Snapshot and
Deployment Batch empty POST probes returned HTTP 403 read_only_mode. No business write.

Cloudflare new Chinese comparison showed complete counts/identities/full hashes with
one file on compare_limit=1. Next A2L→ELF retained both names/UUID pins, show=all and
limit=1; ELF showed zero stored rules and external denial. English switching preserved
all raw identities/hashes, counts and offset=1. The exact side link opened only the
SNAP-008 ELF UUID and zero-rule page. Submitting changed-files filter reset cursors and
returned the first page of that same pair. Original pinned one-row view and Chinese
restored for the final screenshot. Cloudflare provider deployment/commit metadata was
not exposed; observed new behavior establishes frontend rollout, not a provider ID.
Whole-manifest duplicate and nullable duplicate-rule/newer-commit behaviors are proven
locally in real PostgreSQL, without modifying staging. Fine ledger 13/17, ROADMAP 34/44.
Feature/verification docs pushed to main, working tree clean, unrelated duplicate file
untouched. Next ASR passport and the other three pending read groups.


## 2026-10-03 — Exact Snapshot summary and independently bounded manifest/rules

- API 0.18.10 adds exact name/UUID public metadata pages with full hashes and artifact filtering; shares frozen SQL projections with ASR policy. No migration, head 0018.
- Chinese-default/English exact detail preserves preparation/history/resource/compare targets. Search can reach a file beyond page one; child contexts fail independently. Legacy APIs stay compatible.
- Backend 850 passed (110 real PostgreSQL), 5367 warnings, no skips; frontend 327 passed; production build and 10 production SSR groups passed.
- New 17-group read-consumer ledger advances 11/17 to 12/17 (71%); ROADMAP remains 34/44 (77%). Comparison and four other broad groups remain. Staging stays read-only.
Online verification after feature commit `608f3f3905d6fda88ff9137a01f2617afc0a88b8`:
Render `dep-db00hi5g1s2s7388gj7g` is live for that commit, finished
2026-10-02T19:41:50.556123Z UTC / 2026-10-03 Asia/Shanghai. Health HTTP 200,
API 0.18.10 and schema 0018_asr_evidence_index; independent read-only database query
confirmed the same head. SNAP-008 UUID c6f38c25-c42e-4bdb-8327-e16f7e85dd7b retained
all saved legacy identity fields, four files and three rules. Four distinct one-row
file pages and three one-row rule pages matched every legacy public metadata/rule
field. All four exact file selections, no-rule ELF, missing/foreign pins/artifacts,
unknown/invalid queries and beyond-end totals passed. Snapshot and Deployment Batch
empty POST probes returned HTTP 403 read_only_mode; no business write submitted.

Cloudflare live new default Chinese exact page showed full Snapshot/file hashes,
four-file/three-rule totals and bounded tables. File next A2L→ELF retained rule offset
0, exact Snapshot UUID and internal-only external denial; rule next A2L→HEX retained
file offset 1 and the same Snapshot. English switching retained all raw identities/
full hashes and both offsets. Exact ELF selection reset both offsets, showed one file
and zero matching rules. Clearing restored all files/rules on the same Snapshot;
Chinese restored for final screenshot. Provider frontend deployment ID/commit metadata
was unavailable; observed new UI behavior is frontend rollout evidence. A new Snapshot
committed between reads is tested in local PostgreSQL, not created in staging.
Feature and verification documentation pushed to main; working tree clean. Unrelated
duplicate activity file untouched. Comparison and other ledger gaps remain pending.

## 2026-10-03 — Pinned ASR frozen policy summary and independent pages

- API 0.18.9 adds SQL recording counts, bounded artifact metadata/per-row rule counts and separate exact Snapshot/artifact recipient-rule pages. Legacy bulk API unchanged; no migration, schema 0018.
- Chinese-default/English page pins snapshot navigation, independently pages both tables, supports exact artifact drilldown and preserves internal-only denial. No storage-reference exposure or command/actor/grant/audit/lock changes.
- Full backend: 839 passed, 5320 warnings, no skips, including 109 real PostgreSQL tests; 20 new scope/count/pin/order/growth/HTTP cases. Frontend 316 passed; final Next/OpenNext build and 10 local production SSR groups passed. Single Alembic head and PostgreSQL SQL validated.
- Roadmap remains 34/44 (77%), public staging read-only. Exact manifest/comparison, other legacy consumers and passport work remain.

Online verification after feature commit `a6c09a2cab8e7c178e52eb897f24150b3cbbf479`:
Render deployment `dep-db005snf3r2c73ailutg` is live for that commit (finished
2026-10-02T19:16:52.024429Z UTC / 2026-10-03 Asia/Shanghai). Health returned HTTP 200 /
API 0.18.9 / 0018_asr_evidence_index; independent read-only PostgreSQL SQL confirmed
that revision. Exact ASR 271334c3-9a99-4dc0-a7dc-75ba5754377b selected SNAP-008 UUID
c6f38c25-c42e-4bdb-8327-e16f7e85dd7b. Counts 4 artifacts/4 SHA recorded/4 policy
recorded/3 rules matched the saved legacy response; four distinct one-row artifact
pages and three distinct one-row rule pages matched every legacy metadata/rule field.
Selected artifact rule totals and empty no-rule artifact passed; foreign artifact 404,
missing pin 422, invalid/unknown filters 422, wrong parent 404 and beyond-end total
retention passed. Explicit pinned summary matched default summary. Snapshot and exact
Deployment Batch empty POST probes both returned HTTP 403 read_only_mode. No business
write was submitted. Recent Render error logs after rollout were empty.

Cloudflare live new Chinese UI showed counts 4/4/4/3 and pinned Snapshot UUID/hash.
Artifact next changed CustomerA_BMS.a2l to BMS.elf while retaining rule_offset=1;
BMS.elf retained external distribution denial. Rule next changed HEX to DBC while
retaining artifact_offset=1 and the same Snapshot. English switching preserved all
counts, raw identifiers/hashes/files and both offsets. Exact ELF UUID selection reset
only rule_offset to 0, preserved artifact_offset=1 and displayed 0 matching rules.
Clearing the filter restored total 3 on the same snapshot/artifact page; Chinese restored
for the final screenshot. Cloudflare provider deploy ID/commit metadata unavailable;
visible new behavior is frontend rollout evidence. A newer snapshot/pinned historical
read is demonstrated locally and in tests, not by creating staging records.
Main push succeeded, working tree clean, unrelated duplicate activity file untouched.

## 2026-10-02 — Bounded ASR component and unlinked baseline pages

- API 0.18.8 adds exact ASR summary/full counts and independent declaration/unlinked-base pages, preserving UUID/definition link validity with global NOT EXISTS membership and legacy compatibility.
- Migrated bilingual component page with independent offsets, strict empty/unavailable states, full counts and release/baseline mismatch rejection; no bulk fallback.
- No migration; schema 0018, all write/actor/authorization/audit/lock contracts and read-only staging remain unchanged. Roadmap 34/44 stays unchanged.

Verification: 19 new backend cases passed in the complete Python 3.12 suite:
**819 passed, 5263 warnings, no skips**, including **108 real PostgreSQL 16.15 tests**.
Tests cover legacy parity, null-version/inactive-definition links, duplicate valid links,
foreign/wrong-definition/orphan pointers, same-version sibling scope, missing detail/base,
legacy wrong-base-type semantics, exact parent rejection, stable independent pages,
beyond-end totals, strict HTTP bounds/unknown fields/read-only rejection, and 120-row
SQL growth with identical statements and bounded projections/no component ORM loads.
Real migrated PostgreSQL proves global anti-association membership across pages, exact
stored links, fixture-aware totals and no audit writes; existing concurrency/retry/
quota/rollback/actor/grant regressions all pass. Frontend **307 passed**; final Next/
OpenNext production build passed. Seven actual local production SSR groups passed:
Chinese/English counts and independent links, unavailable/foreign summary stopping child
reads, array offset rejection preserving the other table, empty pages, and changed
baseline response rejection. Single Alembic head and full PostgreSQL upgrade SQL
succeeded, without a new migration. Existing warnings are deprecations/collection notices.

Online verification after feature commit `6a48e36141530efc2787087f964abfcb893e816e`:
Render deployment `dep-davrl92vcj2c738jvnk0` is live for that commit (finished
2026-10-02T14:08:35.737105Z). Health returned HTTP 200 / API 0.18.8 /
0018_asr_evidence_index; independent read-only Render SQL confirmed that revision.
ASR 2.3.4 UUID 271334c3-9a99-4dc0-a7dc-75ba5754377b summary matched saved legacy
metadata/counts (2 declarations, 0 unlinked baseline components). Two one-row declaration
pages were distinct, in legacy UUID order, with identical fields/statuses. Empty and
beyond-end pages retained full totals; unknown summary filter/limit 101 returned 422,
STANDARD parent returned 404. Harmless empty Snapshot and exact Deployment Batch POSTs
both returned HTTP 403 read_only_mode. No business record was submitted.
Cloudflare live component UI was verified in Chinese with full counts 2/0; next page
changed Main Application to Calibration/CAL-32 and retained component_limit=1 plus
unlinked_offset=1. English switching retained both offsets, counts, raw versions and
link state; Chinese was restored. Baseline has zero components in this sample, so
unlinked-baseline multi-page/link exclusion behavior is supported by local and real
PostgreSQL tests, not a live multi-row baseline claim. Cloudflare provider deployment
ID/commit metadata was unavailable; visible live feature behavior is frontend evidence.
Working tree is clean, main push succeeded, unrelated duplicate activity file untouched.

## 2026-10-02 — Bounded SSR summary and independent collections

- Added exact SSR summary with full counts and bounded component/baseline-user pages; legacy profile remains compatible. Missing component definitions are retained and membership uses stored UUIDs.
- Migrated SSR page to independent pagination with preserved offsets, strict failure states, no unbounded fallback and bilingual default Chinese.
- API 0.18.7, no migration; head 0018. All command/actor/audit/lock contracts unchanged, public staging read-only; roadmap stays 34/44.
- Verification: 16 new backend cases passed within the full Python 3.12 suite: **800 passed, 5180 warnings, no skips**, including **107 real PostgreSQL 16.15 tests**. Coverage includes legacy metadata/count parity, exact/sibling/same-version scopes, stable duplicate ordering and beyond-end totals, missing component metadata retention/missing referenced release exclusion, empty/optional metadata, strict HTTP limits/unknown filters/read-only denial and 120-row growth with fixed SQL shape/count, bounded projections and no child ORM. Real PostgreSQL checks totals against the pre-existing legacy fixture plus 120 new bindings, distinct one-row pages and no audit write; existing lock/replay/quota/rollback/actor/authorization tests pass. Frontend **300 passed**; final Next/OpenNext Cloudflare production build passed. Seven local production SSR groups passed: Chinese/English full totals, independent first/next links and exact preparation UUID, unavailable/foreign summaries stopping child reads, invalid array offset preserving the other table, beyond-end pages and foreign child scope rejection. Single Alembic head and PostgreSQL full upgrade SQL generation passed; no new migration.

Online verification after feature commit `419d1481b9a03d56ec5d273ebaef48176688e07b`: Render deployment
`dep-davqgvbm8hqs73cbqj90` is live for this commit (finished
2026-10-02T12:51:00.344602Z). Health returned 200 / API 0.18.7 /
0018_asr_evidence_index; read-only Render SQL independently confirmed revision 0018.
SSR 5.1.12 UUID 66f12b8f-9efd-4482-977b-549bb0cf7f50 summary metadata matched the saved
legacy profile field by field, with full counts 0 components and 2 applications.
Two one-row ASR pages returned distinct stored UUIDs/statuses with total 2; the set and
fields matched legacy records. Component empty page retained total 0. Unknown summary
filter and limit 101 returned 422; an APPLICATION parent summary returned 404.
Harmless empty SSR Snapshot and exact Deployment Batch POSTs returned 403 read_only_mode.
Cloudflare live new SSR UI was verified in Chinese: full counts 0/2 and first ASR page;
next ASR page changed 2.3.3 to 2.3.4 while preserving release_limit=1 and component_offset=1.
English switching preserved count, both offsets, exact preparation UUID and raw source
commit demo512; Chinese restored for the final proof. The sample has no SSR components,
so component multi-page behavior is local/real PostgreSQL test evidence, not a live claim.
No public business write was submitted. Cloudflare provider commit/deployment metadata
was unavailable; live new behavior is frontend rollout evidence. Public staging remains
read-only. One PostgreSQL test expectation initially missed a pre-existing fixture
component; it was corrected against the legacy baseline and the full rerun passed.

## 2026-10-02 — Shared release coverage SQL aggregates

- Replaced full child/history loading and Python ID arrays with relational CTE scopes and one aggregate result; latest Snapshot selection uses LIMIT 1.
- Preserved exact software/project/release/Snapshot scope, distinct binding union, any-PASS semantics and all response fields; other profile reads still need migration.
- API 0.18.6; no migration, head remains 0018_asr_evidence_index. All command contracts/security/atomic audits stay; staging remains read-only. Roadmap stays 34/44.
- Verification: 14 new coverage tests passed within the full Python 3.12 backend suite: **784 passed, 4873 warnings, no skips**, including **106 real PostgreSQL 16.15 tests**. Tests cover union/distinct/any-PASS semantics, exact release/snapshot exclusion, old/empty/invalid/missing selection, software/project/missing-detail scope, recorded missing metadata, 120-item growth with fixed three cold STANDARD queries and no child ORM/private text, migrated PostgreSQL aggregate results and no audit write. Existing real retry/concurrency/quota/rollback/authorization regressions passed. Frontend **293 passed, no skips**; final Next/OpenNext Cloudflare production build passed. Single Alembic head and PostgreSQL full upgrade SQL generation passed; no new migration.

Online verification after feature commit `81e4e59b284b5ac6e75527d816278937089c35ad`: Render deployment
`dep-davk6l6q1p3s73dcp5p0` is live for this commit (finished
2026-10-02T05:39:20.750158Z). Health returned 200 / API 0.18.6 /
0018_asr_evidence_index; independent read-only Render SQL confirmed the revision.
Exact ASR 2.3.4 `/coverage` and application profile coverage were compared field by
field with the saved API 0.18.5 baseline and matched: SNAP-008 UUID
c6f38c25-c42e-4bdb-8327-e16f7e85dd7b, change points 2/2, issues 1/1,
required DVPs 3, executed 2, passed 2, coverage 100/100/67 and snapshot_match=true.
Missing-release coverage returned 404. Harmless empty Snapshot and exact Deployment
Batch POST probes returned 403 read_only_mode. Cloudflare browser refresh after the
backend went live showed those same cards; English switching retained counts, exact
preparation UUID, pinned snapshot and both table offsets, then Chinese was restored.
No frontend source changed or separate frontend rollout was needed. Cloudflare provider
commit/deployment metadata was not inspected; this is live availability/compatibility
evidence. No public business write was submitted; staging remains read-only.

## 2026-10-02 — ASR pinned evidence pagination

- Added exact snapshot summary, paginated frozen artifacts and latest DVP execution per item UUID; mismatched scope is rejected and missing metadata remains visible.
- Migrated ASR evidence consumer to independently paginated tables with stable snapshot scope, bilingual labels and no unbounded fallback. Legacy API shape stays; profile coverage and other consumers remain unbounded.
- API 0.18.5; new index-only migration 0018_asr_evidence_index, no domain-history or command/security change. Staging remains read-only; roadmap stays 34/44.
- Verification: 20 new evidence tests passed within the complete Python 3.12 backend suite: **770 passed, 4281 warnings, no skips**, including **105 real PostgreSQL 16.15 tests**. Coverage includes exact/sibling/wrong-type scope, missing/empty snapshots, stable duplicate ordering, newest execution per item UUID on only the selected release/snapshot, duplicate item numbers across plans, missing metadata retention, pinned pagination after a newer Snapshot and 105-row growth with unchanged SQL query count, bounded row projections and no private payload columns. Real PostgreSQL verifies the window query, no audit write, index columns and downgrade/upgrade without lost execution rows; existing concurrency/replay/quota/rollback tests also passed. Frontend **293 passed, no skips**, final Next/OpenNext production build passed. Seven local SSR groups passed across Chinese/English for full counts, missing metadata, independent first/next offsets with pinned snapshot and exact command UUID, historical pin, beyond-end/invalid-array pages, unavailable/no-snapshot summary stopping page reads and no legacy evidence request. Single Alembic head, PostgreSQL full upgrade SQL and 0018-to-0017 downgrade SQL passed.

Online verification after feature commit `26a170653e3892654ea23391cb95a0a41525585c`: Render deployment `dep-davjra8473hc73f79r90` is live for that commit (finished 2026-10-02T05:15:15Z). Health returned 200 / API 0.18.5 / 0018_asr_evidence_index. Independent read-only Render SQL confirmed both Alembic revision 0018 and the exact non-unique B-tree index columns. Exact ASR 2.3.4 summary returned SNAP-008 UUID c6f38c25-c42e-4bdb-8327-e16f7e85dd7b, 4 artifacts, 3 latest item executions and 1 other-snapshot execution. Two one-item pages for each collection returned distinct UUIDs with unchanged full totals and no private storage/result fields. Malformed snapshot/oversized limit returned 422; another release with this snapshot returned 404. Harmless empty Snapshot and exact Deployment Batch POSTs returned 403 read_only_mode. Cloudflare live Chinese evidence summary and one-item pages were verified: artifact second page retained DVP first page, then DVP second page retained artifact second page and exact snapshot; English switching retained both offsets, UUID, totals and raw hashes; Chinese restored for the final proof. Exact Snapshot preparation target remained the release UUID. No business write was submitted. Cloudflare provider deployment ID/commit metadata was unavailable; live new feature behavior is frontend evidence. Public staging remains read-only. The initial combined read-only SQL probe was rejected because the connector accepts one prepared statement; two separate read-only queries succeeded without database mutation.

## 2026-10-02 — ASR downstream fixed summary and scoped history

- Added six all-status counts and separate actual/batch release observations, preserving the exact legacy stored-parent chain and mismatched records.
- Added validated production authorization_release_id filter; existing release_id semantics remain. Migrated ASR downstream to summary + six paginated catalog links, retaining scope across paging/filter/kind navigation and bilingual default Chinese.
- Missing/wrong-ID summaries stay unknown without unbounded fallback; other ASR evidence/profile and compatibility consumers remain unbounded.
- API 0.18.4/head 0017, no migration or command/security contract change; staging stays read-only. Roadmap remains 34/44.
- Verification: 17 new summary/scope tests passed within the complete Python 3.12 backend suite: **750 passed, 3915 warnings, no skips**, including **104 real PostgreSQL 16.15 tests**. The new migrated-PostgreSQL test verifies aggregates, mismatch-preserving catalog scope and no audit writes; the existing real lock/retry/quota/rollback tests also passed. Frontend: **292 passed, no skips**; final Next/OpenNext Cloudflare production build passed. Eight local SSR verification groups passed for Chinese/English full totals and exact links, empty/unavailable/wrong-ID summaries, three catalogs preserving the scope through API/filter/first-next/kind links and no legacy downstream fallback. Single Alembic head 0017 and PostgreSQL SQL generation passed. No migration.

Online verification after feature commit `338a3231315a7a7623086f0ca347ddbccd265282`: Render deployment `dep-davjddgjo6nc738ln230` is live for that commit (finished 2026-10-02T04:45:42Z). Health returned 200, API 0.18.4, database revision 0017_deployment_actual_version; independent read-only Render SQL confirmed that revision. Exact ASR 2.3.4 summary returned six counts of 1, actual same/different/unreported 1/0/0 and batch same/different 1/0. Three authorization_release_id catalogs returned total 1 and exact linked record UUIDs. Missing summary returned 404; malformed authorization_release_id returned 422. Empty Snapshot and exact Deployment Batch POST probes returned 403 read_only_mode. Cloudflare live Chinese summary, English switching, six scoped links, exact Snapshot preparation UUID, English persistence through catalog navigation, Batch filter submit and cross-kind Changeover navigation preserving scope were verified in the browser. The sample has only one row per scope, so next-page behavior is local SSR/test evidence, not live multi-page evidence. No business write was submitted. Cloudflare provider deployment ID/commit metadata was unavailable; live new feature behavior is frontend evidence. Initial browser navigation/frame-tree probes timed out; the same browser's documented tab/DOM API recovered without changing site or network settings. Public staging remains read-only.

## 2026-10-02 — Default Chinese / English across the interface

- Added shared locale provider, dictionary/templates and persisted language-only cookie; Chinese is the default on initial SSR and invalid preferences. Switch updates title/lang without remounting forms.
- Localized all 63 current pages, navigation/shared catalogs, 14 preparation forms, validation/status text and error/not-found recovery. Explicit option values preserve raw API tokens. Original customer evidence, IDs, links, code and exported JSON remain unchanged.
- Added localization/AST coverage tests and interface documentation; no backend/API/schema change, API 0.18.3/head 0017, no migration. Public staging remains read-only; roadmap stays 34/44.
- Verification: frontend 292 tests, full backend 733 tests (103 real PostgreSQL), final Cloudflare build; 126 local bilingual SSR checks, invalid cookie fallback and stable raw form values for 14 operations. Live bilingual/persistence/immutable-request checks passed; see rollout evidence below.


## 2026-10-02 — Exact delivery revision bounded reads

- Added exact revision profile with full artifact/distribution totals, fixed policy counts and distinct control count; no embedded child history.
- Added validated artifact pagination, deterministic duplicate-name ordering, visible missing metadata and omitted storage references.
- Migrated the delivery detail to profile/paged manifest and exact-package distribution catalog links; retained preparation/audit UUIDs, legacy reads and all write contracts.
- API 0.18.3/head 0017, no migration; public staging remains read-only. Roadmap stays 34/44 (77%).
- Verification: 19 new delivery profile/artifact tests pass within the complete Python 3.12 backend suite: 733 passed, 3568 warnings, no skips, including 103 real PostgreSQL 16 migrated-schema concurrency/integration tests. Frontend: 214 passed, no skips; final Next/OpenNext Cloudflare production build passed. Eleven local SSR checks passed for full totals, exact UUID/revision links, first/next paging, empty/missing parents, lost metadata, beyond-end page, unavailable/invalid/array pagination, missing profile without fallback, invalid revision without API calls and profile/artifact-only reads. No migration. Online verification after feature commit `1efe0c28e2c5d68a36b00103b540329a38b1df04`: Render deployment `dep-dava0k6417fc73ds081g` is live for that commit (finished 2026-10-01T18:03:49Z). Health returned 200 with API 0.18.3 and revision 0017_deployment_actual_version; read-only PostgreSQL SQL independently confirmed that revision. DP-0226 revision 1 profile returned 200, exact package UUID, counts 3 artifacts/1 distribution, policy counts 2 ALLOW/1 APPROVAL_REQUIRED/0 OTHER and 1 distinct control. Two one-item artifact pages returned distinct exact UUIDs with total 3, next offsets 1/2 and no storage references. Missing exact revision returned 404; limit 101 returned 422. Empty Delivery/Distribution POSTs returned 403 read_only_mode. Cloudflare live detail, first/next artifact paging with unchanged full totals and exact-package distribution catalog were verified in the browser; no business writes were submitted. Cloudflare provider deployment ID/commit metadata was unavailable; live feature behavior is frontend evidence. The first Render log query failed with a provider Loki 502/503; a subsequent query succeeded with no recent error logs, without application changes.


## 2026-10-02 — Bounded authorization/distribution details

- Added two exact profiles with full history counts and parent/revision context, omitting unbounded child arrays.
- Migrated both details to scoped paginated history links; retained all-status quota counting and exact command-preparation UUIDs.
- Legacy shapes and all 14 write contracts remain; API 0.18.2/head 0017, no migration, staging read-only.
- Verification: 15 new profile tests passed, including exact/sibling scope, missing context, unchanged legacy shapes, read-only routes and 105 added histories with fixed query counts and no child payload loading. Full Python 3.12 backend suite: 714 passed, 3477 warnings, no skips, including 103 real PostgreSQL 16 tests. Frontend: 214 tests passed; production Next/OpenNext build passed. Seven SSR checks passed for exact links/revision/command UUIDs, all-status counts/zero clamp, unlimited/empty history, missing delivery, both unavailable profiles and profile-only API calls. No migration. Online verification after feature commit `c1348ed445918d5dfac225dd7386a79a83317a9b`: Render deployment `dep-dav9mlvlk1mc73be8h8g` is live for that commit. Health returned 200 with API 0.18.2 and database revision 0017_deployment_actual_version; read-only PostgreSQL SQL independently confirmed that revision. Exact PA-0081 and DIST-0326 profiles returned 200 with counts 1/1 and 1 respectively, exact parent references and no embedded histories; missing profiles returned 404. Harmless empty Authorization and Distribution POSTs both returned 403 read_only_mode. Cloudflare live details and exact-distribution authorization/exact-authorization batch catalog links were verified in the browser; no business write was submitted. Recent Render error logs were empty. Cloudflare provider deployment ID/commit metadata was unavailable; live feature behavior is the frontend evidence.

## 2026-10-02 — Bounded deployment detail reads

- Added exact deployment profile with full history counts and parent chain; omitted unbounded history payloads.
- Migrated deployment detail to profile plus scoped bounded-catalog links; separated stored status from actual UUID-pair observation.
- Preserved legacy read shapes and all 14 write contracts; no migration, API 0.18.1/head 0017, public staging read-only.
- Verification: 11 new deployment-profile tests passed, including exact scope, missing references, legacy shape, stored/observed mismatch, 106/107 history counts without row loading and unchanged SQL query count. Full Python 3.12 backend suite: 699 passed, 3267 warnings, no skips, including 103 real PostgreSQL 16 tests. Frontend: 214 tests passed; production Next/OpenNext build passed. Four SSR checks passed for large history/exact catalog links, empty/missing delivery, unavailable profile and profile-only API calls. No migration. Online verification after feature commit `a3ea30e3bd0b8181c24f37a35289835c0d462626`: Render deployment `dep-dav9frnavr4c7396mtu0` is live for that commit. Health returned 200 with API 0.18.1 and database revision 0017_deployment_actual_version. Exact DEP-0081 profile returned 200, counts 1/1, MATCH observation and actual_version 0 without embedded histories; missing profile returned 404. Harmless empty Deployment and Batch POSTs both returned 403 read_only_mode. Read-only PostgreSQL SQL independently confirmed head 0017. Cloudflare live deployment detail and exact-deployment batch/exact-delivered-snapshot decision catalogs were verified in the browser; no business write was submitted. Recent Render error logs were empty. Cloudflare provider deployment ID/commit metadata was unavailable; live feature behavior is the frontend evidence.

## 2026-10-01 — Phase 6 final request-preparation forms

- Added Test Release, Deployment and Changeover; all 14 current command forms now prepare reviewed keyed exports.
- Added exact frozen snapshot, authorization, line and deployment context entries; no previous version, purpose or active status is inferred.
- Preserved DRAFT/PENDING/history-only business boundaries, explicit UTC/null time semantics and existing TR hyphenated versus DPLOY/CO hex audit numbers.
- No backend/API/schema/migration or public-write changes; API 0.18.0/head 0017 and staging read-only remain. Authenticated submission/result recovery and broader correction/revocation are pending.
- Verification: 214 frontend tests passed (38 added); production Next/OpenNext build passed; seven SSR context/default checks passed; full backend suite passed 688 tests including 103 real PostgreSQL 16 concurrency/integration tests, with no skips. No migration or backend contract change. Online verification after feature commit `210b124e3b2a0b3a04b9ddcb75f913e3a514d2a9`: Cloudflare serves all 14 forms; exact snapshot/authorization/deployment context, explicit purpose/source, UTC conversion, review invalidation and confirmed copy were exercised without business submission. Repeated Deployment copy retained the same body/key. `/health/ready` returned 200 with API 0.18.0 and revision 0017; Test Release, Deployment and Changeover POST probes each returned 403 `{"detail":"read_only_mode"}`. Read-only Render SQL independently confirmed `0017_deployment_actual_version`. Render backend remains live on bbd8a42; no backend redeploy was required. Cloudflare rollout was verified by live page behavior; a provider deployment ID was not available.


## 2026-10-01 — Phase 6 distribution-chain request preparation

- Added Delivery/Distribution/Authorization to /commands: eleven of 14 forms now prepare confirmed immutable keyed exports.
- Added exact revision/package/distribution context entries and visible artifact/customer/project/release UUIDs. No file or recipient is auto-selected.
- Delivery canonicalizes a distinct frozen-artifact set; explicit revision and finite quota enforce PostgreSQL integer bounds. Unlimited is an explicit choice. Exact policy/declaration text is retained.
- Authorization creation remains DRAFT; preparation does not send files, acknowledge receipt, authenticate or submit.
- No backend/API/schema/migration changes; API 0.18.0/head 0017 and public read-only protection remain.
- Frontend tests: 176 passed, no skips (65 added distribution-chain cases). Final Next.js/OpenNext Cloudflare Worker production build passed. Complete Python 3.12 backend suite: 688 passed, 3179 warnings, no skips, including 103 real PostgreSQL 16.15 tests in a fresh isolated /tmp cluster. Six local SSR checks passed for all three exact UUID targets, empty explicit defaults/ignored recipient-artifact-limit query prefill, missing/array targets and Create entry. Initial local next start hit the workspace networkInterfaces limitation; explicit 127.0.0.1 host resolved it without application changes. No migration. Feature commit `a8f299afddc5da23d8a5b00d53cb316b8519e46c` is pushed to main. Live Cloudflare UI verified eleven choices; exact release/package/distribution UUID entry links and visible frozen artifact/customer/project UUIDs; duplicate Delivery file rejection, review confirmation and stable copy after asynchronous clipboard completion; Distribution recipient edit invalidation; zero-limit rejection, finite export and explicit unlimited null only after clearing the limit; Authorization confirmation/copy. No business submission was made. Cloudflare live behavior is verified, but a provider deployment ID/commit binding is unavailable. Render connector confirms unchanged backend deployment dep-dav0vf0473hc73a8vl10 remains live at bbd8a42b567c4f5b2c83017c570e47039442f3af (API code 0.18.0). Current Render logs show GET /health/ready 200 at 2026-10-01T14:29:00Z. A read-only Render PostgreSQL query directly returned 0017_deployment_actual_version; provider inventory reports PostgreSQL 18, while local concurrency tests use 16.15. Direct API health-body and the three delivery/distribution/authorization 403 read_only_mode probes were blocked by workspace network policy, so fresh direct responses are not claimed. Public read-only configuration/code were unchanged; prior direct 403 evidence remains historical.


## Evidence/reference request preparation — 2026-10-01

- Codex adds Impact, Acceptance-to-DVP and Resource preparation: explicit UUIDs/judgments/reasons, canonical text, immutable confirmation/copy and expected record/audit links.
- Evidence/coverage pages expose exact UUIDs and context entries; missing snapshots/items are not invented. Resource URL/path text is validated without fetching/opening/uploading.
- Eight of 14 forms prepare requests (57% of forms); login/submission/result recovery and six forms remain. Overall roadmap remains 34/44 (77%), Phase 6 3/5 (60%).
- No backend/schema/API change or migration; API 0.18.0/head 0017 and public read-only settings remain.


- Verification: frontend 111 passed; Next.js/OpenNext builds; complete backend 688 passed, no skips, including 103 real PostgreSQL tests; six local SSR context/input cases passed. Feature commit `5c95c961fb1907bf473dbec012adc4e1b66bf431` is pushed to main. Live Cloudflare UI verified all eight choices, exact Issue/release/snapshot and SCR/criterion prefill, explicit DVP selection, review confirmation, stable Impact copy, credential-URL rejection, inert local-path Resource preparation/copy and edit invalidation. No business submission was made. Health returned 200 with API 0.18.0 and database revision 0017_deployment_actual_version; Impact, Acceptance-to-DVP and Resource write probes each returned 403 read_only_mode. Unchanged Render backend deployment dep-dav0vf0473hc73a8vl10 remains live at bbd8a42b567c4f5b2c83017c570e47039442f3af. Cloudflare live behavior is verified; a provider deployment ID/commit binding was not available.

## Governance request-preparation forms — 2026-10-01

- Codex adds Approval Action/Release Decision preparation with explicit step/action, exact declarations, immutable review/confirmation/copy and business/audit links.
- Approval detail shows step UUIDs and provides exact-target preparation links; missing/stale context never proves an active step or approved readiness.
- Five of 14 command forms prepare requests. Login, authenticated submission, provider-backed outcome handling and nine other forms remain incomplete.
- No backend/API/schema change; API 0.18.0, head 0017 and public read-only settings remain. Roadmap remains 34/44 (77%), Phase 6 3/5 (60%).

- Verification: 56 frontend tests; Next.js/OpenNext builds; complete backend 688 passed, no skips, including 103 real PostgreSQL tests. Local preparation SSR passed. No new migration. Live approval/decision review/copy and edit-invalidation passed; health 200, API 0.18.0/schema 0017, both governance writes 403 read_only_mode. Feature commit 961994a is pushed; Cloudflare live behavior verified without deployment ID, unchanged Render backend remains live.

## Request-preparation workspace — 2026-10-01

- Codex development adds /commands preparation for Snapshot, actual-software and Batch: input validation, immutable reviewed key/body, confirmation/copy and expected business/audit links.
- Release/deployment/Create pages provide exact-context entry points; deployment detail shows actual_version without inventing zero for missing data.
- All 14 command forms have explicit priorities. This page does not submit, authenticate, persist or claim business success.
- API 0.18.0 and migration head 0017 are unchanged; public staging stays read-only. Roadmap scope is 34/44 (77%), Phase 6 3/5 (60%); authenticated submission and general correction/result flows remain.
- Frontend helper tests: **30 passed, no skips**. Next.js production and OpenNext/Cloudflare Worker builds passed; existing multiple-lockfile/Autoprefixer/cache/proxy warnings remain. Complete Python 3.12 backend suite: **688 passed, 3179 warnings, no skips**, including **103 real PostgreSQL tests**. The first two attempts encountered PostgreSQL system-catalog file read failures in workspace test directories; a new isolated /tmp cluster completed the entire suite. No backend/staging database was changed to resolve this test-runtime issue. No migration is added; head remains 0017. Local Next.js SSR checks passed for /commands (Snapshot, actual and Batch) and /create, including exact prefilled deployment targets. Online deployment checks follow the scoped push.


## 0.18.0 — Actual-report retry/version/correction (2026-10-01)

- Codex development: optional request-ID actual reports require expected_version; matching retries recover original status/version from atomic audit without another write/event.
- Conflicting content/actor/global target, stale expected version and missing replacement reason return conflicts; current exact permission and trusted identity remain required.
- Corrections append ACTUAL_CORRECTED reason and complete before/after software, status, UTC time and version. Existing batches and physical flashing are not reversed.
- Migration 0017_deployment_actual_version preserves current state and initializes non-negative versions to zero without reconstructing history. Detail/report responses add actual_version; old no-key clients remain compatible but weaker.
- Added unit and real PostgreSQL coverage for retry, versions, corrections, concurrency, migration data preservation and full rollback; all 14 route contracts now declare request-ID and row serialization.
- Roadmap marks the current retry/concurrency items complete: 33/44 (75%), Phase 6 2/5 (40%); controlled UI, general correction/revocation and result confirmation/trace remain.
- Full Python 3.12 suite: 688 passed, 3179 warnings, no skips (103 real PostgreSQL tests). Single Alembic head 0017 and PostgreSQL SQL (858 lines) passed; legacy migration preservation verified. Verified deployment dep-dav0vf0473hc73a8vl10 is live for bbd8a42b567c4f5b2c83017c570e47039442f3af: API 0.18.0, schema 0017, read checks and browser-agent frontend 200; writes 403 read_only_mode. Default Python-agent frontend requests repeatedly returned 403 / Cloudflare 1010; no access-policy change was made. A health attempt timed out during update_in_progress; post-live checks passed. Public staging remains read-only.


This project does not yet publish tagged releases. Entries below summarize repository milestones from Git history; they do not claim semantic-version releases or production certification.

## Unreleased

- Verified production retry deployment `dep-dav0kvs1nsns7382pu00` for `2410b55ceac01263f62fdac0b109408a8c88fd1d`: live API `0.17.0`, database `0016_authenticated_audit_actors`, public writes 403 `read_only_mode`, read checks/frontend 200. Initial auto-deploy metadata reported update_failed with normal build/startup and no exposed errors; same-commit retry reached verified live status without code/schema/environment changes.

- Fourth-package full Python 3.12 verification: 641 passed, 2821 warnings, no skips; 90 real PostgreSQL 16.15 tests. Single Alembic head and PostgreSQL SQL generation passed.

- API `0.17.0`: Deployment/Changeover optional request-ID replay, content/actor conflict, UTC Changeover time semantics and transaction locks. Deployment locks Authorization -> Site -> Line; Changeover locks Deployment. Legacy payloads/HTTP 201 and distinct-number history remain compatible.
- Actual reporting now locks/refreshes Deployment before reading audited before-state, coordinating with Changeover/Batch; it still lacks retry/version conflict protection. Validation/constraint/audit/commit failures roll back. No migration/backfill/frontend changes.
- Added 41 unit/route cases and 27 actual PostgreSQL cases for retry, scope/actor/policy, parent refresh, global unique races, rollback, actual audit/Batch ordering and deadlock avoidance. Request-ID coverage is 13/14 (93%); broad roadmap stays 31/44 (70%).

- Verified distribution-chain deployment `dep-dav0af5g1s2s73d55420` for `42e32e9b0519a2f9f2112cd5b8cae5b92aea73c5`: live API `0.16.0`, database `0016_authenticated_audit_actors`, public writes 403 `read_only_mode`, read smoke endpoints 200 and frontend 200 with Dashboard HTML.

- Third-package full verification: 573 passed, 2326 warnings, no skips; 63 real PostgreSQL 16.15 cases. Single Alembic head and PostgreSQL SQL generation passed, no migration/frontend change. A disposable PostgreSQL startup error was fixed before the successful full rerun.

- API `0.16.0`: Delivery, Distribution and Production Authorization optional request-ID replay, content/trusted-actor conflict and PostgreSQL parent-row serialization. Legacy clients and HTTP 201 shapes remain compatible; delivery file order is equivalent and duplicate IDs remain invalid.
- Release Decision now acquires Release before ApprovalRequest, coordinating latest-decision checks with Delivery/Authorization; failures roll back domain, child items and atomic audit together. No migration or historical backfill.
- Added distribution retry/policy/actor/permission/failure tests and 32 real PostgreSQL concurrency cases, including observed cross-parent blocking and both release-decision/downstream orderings. Safety contract coverage is 11/14 (79%); broad roadmap remains 31/44 (70%).

- Verified Approval/Decision safety deployment `dep-dav00btg1s2s73d4nqo0` for `fbb66ae9a2c1833a05ee2032595eb2613d1d3a50`: live API `0.15.0`, database `0016_authenticated_audit_actors`, harmless writes 403 `read_only_mode`, frontend 200 with Dashboard HTML.

- API `0.15.0`: Approval Action and Release Decision optional request-ID retry, canonical content/actor conflict and shared PostgreSQL ApprovalRequest serialization. Keyed actions require an exact expected-step UUID and return original after-status without advancing another step. Legacy no-key clients and distinct decision-number history remain compatible.
- Full backend verification: 477 passed, 1646 warnings, no skips; 31 tests use real PostgreSQL 16.15. Single Alembic head and PostgreSQL SQL generation passed.
- Added approval failure/HTTP/scope/actor tests and 18 real PostgreSQL contention cases, including final-action/decision ordering, global-key races, stale ORM refresh and rollback/lock release. No migration; existing UUID/audit evidence is reused.
- Recorded recurring Codex/ChatGPT-mode, changes/tests, module percentage/unfinished scope and remaining-step reporting rules. Broad roadmap remains 31/44 (70%); request-ID/row-lock route coverage is now 8/14 (57%).

- Verified the Phase 6 first-package Render deployment for `3968f9f007e2a00a7268074e5e66cc1a0a8db2cc`: live API `0.14.0`, schema `0016_authenticated_audit_actors`, HTTP 403 `read_only_mode` for a harmless write, and available frontend (HTTP 200 / rendered Dashboard).

- API `0.14.0`: optional request-ID idempotency for Snapshot and Production Batch; identical authorized retries reuse the original result and audit, while changed content/actor or duplicate business numbers conflict. Existing no-key clients retain their behavior.
- PostgreSQL Release row locking serializes snapshot numbering; Deployment then shared Authorization row locks serialize batch-limit checks across deployments. Validation/constraint/audit/commit failures roll back the whole command; locked ORM state is refreshed.
- No migration or historical backfill: existing domain UUIDs and atomic audit JSONB evidence implement the retry contract; schema head remains `0016_authenticated_audit_actors`.
- Added business retry/rollback/authorization tests and real PostgreSQL concurrency tests on isolated migrated schemas, including observed database blocking, shared quotas and cross-target conflicts. Full Python 3.12 run: 421 passed, including 13 PostgreSQL tests, no skips; single Alembic head and PostgreSQL SQL generation passed.

- Added a self-contained Codex cloud handoff covering the implemented solution, verified 70% roadmap progress, operational state, risks, next development package and acceptance criteria.
- Added trusted, atomic audit events for snapshot creation and production deployment, actual-software, changeover and batch commands; all 14 current write routes are now atomically audited.
- Added rollback tests proving failed audit writes do not leave snapshot or production domain changes, and raised the API version to `0.13.0` without a schema migration.
- Added migration `0016_authenticated_audit_actors`; new OIDC-mode audit events store the authenticated principal UUID/full display name and preserve the original request declaration separately.
- Bound actor-bearing governance, distribution, impact, trace-assignment, test-release and resource domain records to the authenticated principal while retaining legacy behavior when authentication is disabled.
- Enforced exact active project/software roles on all 14 current write routes whenever OIDC mode is enabled, with `PLATFORM_ADMIN` as the only scope-free override.
- Added fail-closed scope resolution through release, SCR, approval, distribution, authorization, deployment and supported resource relationships, plus wrong-scope/role/suspension denial tests.
- Added configurable OIDC authentication for writes with strict HTTPS configuration, asymmetric algorithm allow-list, signature/issuer/audience/time validation and fail-closed ACTIVE principal resolution.
- Preserved public staging read-only precedence and controlled local `AUTH_MODE=disabled` compatibility.
- Added provider-neutral user/service principals, global role assignments, software membership and project membership in migration `0015_identity_roles`; no credentials or grants are seeded.
- Defined role requirements for every write contract and kept public staging read-only throughout the identity/authorization work.
- Added an executable contract inventory covering every FastAPI write route, with a drift test and explicit identity, authorization, audit, idempotency and concurrency gaps.
- Added the cross-ChatGPT/Codex handoff protocol and established GitHub `main` as the source of truth.
- Added maintained project status, roadmap, architecture, API and database references.
- Documented verified deployment status, known production gaps and the recommended identity/authorization phase.
- Updated the staging smoke check and deployment guide to require the current `0014_resource_links` database revision.

## 2026-09-30

- Added exact standard/application release profiles, historical snapshot manifests and comparisons, customer/project release matrix and software passport views.
- Added snapshot-bound issue impact evidence and append-only judgments.
- Added explicit acceptance-to-DVP assignments and snapshot-scoped SCR coverage review.
- Added filtered DVP catalogs, purpose-limited test releases and append-only resource references.
- Added bounded distribution, production, governance and audit catalogs with exact record links.
- Added atomic audit recording for governance and distribution service writes.

## 2026-09-29

- Added live dashboard/search, organization catalogs and application release profiles.
- Added downstream lifecycle trace, deployment provenance and browsable delivery/distribution/authorization/batch records.
- Added read-only staging preparation and connected the Cloudflare Worker configuration to the Render test API.
- Added recorded DVP execution, SCR, approval and readiness/evidence views without fabricated fallback records.

## 2026-09-28

- Established the Next.js, FastAPI, SQLAlchemy/Alembic and PostgreSQL application baseline.
- Added release/component/artifact, SCR/Issue/DVP, snapshot and artifact-policy models.
- Added readiness, approval, release decision, delivery, distribution, production authorization and production traceability services.
- Added local Docker Compose and deployment configuration.

## Maintenance rule

Every completed `开发` task adds an entry under **Unreleased** describing behavior, data/API changes and verification. When a tagged release is introduced, move the relevant entries under that version and date; do not rewrite historical Git-derived milestones.

## Bilingual rollout verification — 2026-10-02

Development mode: **Codex**. Feature commit `3cf9aaaeefa1cd025878be84d56c0af272869c7d`
adds the shared interface; `38d66578d6f8ddae9c8d344b16ac878eae6c20d3` fills dynamic
state markers; final UI commit `9e30aaf374bc8b7f6a920902bd988e3794c4510f` fills demo
audit summaries and policy labels. All were pushed to main. No backend code/schema
change; API 0.18.3 and required database revision 0017_deployment_actual_version.

Final frontend: **292 passed**, no skips; Next/OpenNext Cloudflare production build
passed. Full backend: **733 passed**, 3568 existing deprecation warnings, no skips;
103 collected real PostgreSQL migrated-schema integration/concurrency tests are included.
Local production SSR: 126 existing-route/language checks, invalid preference fallback,
14 forms' identical raw input/option values. Additional populated Snapshot/Dashboard
checks in both languages verify state/policy/summary translation while preserving exact
UUIDs, hashes, filenames and unknown authored evidence; bilingual 404 recovery passes.

Live Cloudflare UI was verified after the final UI commit: missing preference first
rendered Chinese; switching immediately updated text/title, preserved target, reviewed
request ID and confirmation state, and produced byte-identical confirmed clipboard JSON
in both languages. Clipboard was compared after async copy completion. English selection
survived reload and navigation; Chinese was restored. SNAP-008 shows current/frozen,
confidentiality, component and AI-policy translations with unchanged UUIDs/hashes/files.
Dashboard demo activity summaries are Chinese. No business command was submitted.
Cloudflare provider deployment ID/commit metadata is unavailable through installed
tools; live final feature behavior is the frontend deployment evidence.

Render's existing backend deployment `dep-dava0k6417fc73ds081g` remains live for
`1efe0c28e2c5d68a36b00103b540329a38b1df04`; this frontend-only package did not
redeploy unchanged backend code. Health returned HTTP 200 ready/API 0.18.3/head 0017;
read-only PostgreSQL SQL independently confirmed `0017_deployment_actual_version`.
Empty Snapshot and exact Deployment Batch POST probes returned HTTP 403 read_only_mode.
Public staging remains read-only. Sampled browser errors came from the browser metadata
extension, not the application source; no application runtime error was observed in
that sample. The unrelated `frontend/app/activity/page 2.tsx` was absent and was not
created, adopted or removed.

Current-page bilingual coverage is complete; roadmap scope stays **34/44 (77%)**.
Phase 4 8/9, Phase 5 8/9, Phase 6 3/5, Phase 7 0/6. Remaining preparation versus
submission distinction remains: OIDC/session/controlled target, submission/recovery/
result trace, broader append-only correction/revocation, remaining bounded consumers
and production operations. Planning estimate remains 8–12 more focused packages to
controlled internal use, 16–24 total to a production-ready review, subject to approvals.
Suggested next code package: migrate remaining release detail/trace consumers to bounded
profiles/catalogs while approved identity/session and controlled target are specified.

Online verification after feature commit `8ab38722f62b7221fe8cdf90e9c3c70cb07d935d`:
Render deploy `dep-db03ajff3r2c73ampbrg` is live for that commit, finished
2026-10-02T22:51:42.199751Z UTC / 2026-10-03 Asia/Shanghai. Health HTTP 200 /
API 0.18.12 / schema 0018_asr_evidence_index; independent read-only SQL confirmed head.
Saved legacy profile/decision/history/downstream and new summary agree on exact release
271334c3-9a99-4dc0-a7dc-75ba5754377b, SNAP-008
c6f38c25-c42e-4bdb-8327-e16f7e85dd7b, full hash, decision RD-0081 UUID
f1f06f98-62a8-4a10-9fcd-f904c62702b5, APR-0121, actor/notes/time and four full counts
(1 each). One-row pages matched every passport-used field; authorization batch_limit
is intentionally omitted from this passport projection and remains in compatibility/
authorization APIs. Beyond-end/invalid/missing-pin/unknown-field/foreign-pin checks
passed. Explicit none pins returned no selected snapshot/decision. Empty Snapshot and
Deployment Batch POST probes both returned HTTP 403 read_only_mode; no business write.

Chinese Cloudflare passport showed complete counts, exact UUID selection/full hashes,
notes/actor/time and all three outbound groups with limit=1. English retained all raw
identities/hashes/counts. First-page navigation retained both pins, limit and independent
cursors. Invalid delivery cursor showed unavailable/page count unknown while full count,
decision/distribution/authorization stayed visible; repaired original Chinese view.
Three lifecycle badge translations were added in
`03892f7637e92a2f402118c0d4dcfb351baaf838` and revalidated: frontend 357 passed, final
Next/OpenNext build and 12 actual SSR groups including default Chinese badge passed.
Live reload showed Chinese 已正式发布, establishing frontend correction rollout.
Cloudflare provider deployment/commit metadata was not exposed; no provider ID claim.
Final screenshot retained exact history hash, counts and links. New-commit/historical/
wrong-binding/growth scenarios are proven locally with real PostgreSQL where appropriate,
without staging seed/mutation. Fine read ledger 14/17 (82%), ROADMAP 34/44 (77%).
Next readiness/compatibility policy, release catalogs/resolver and other rich reads.
Feature, translation and verification records pushed to main; unrelated duplicate file
untouched. Public staging remains read-only. Conditional estimate 6–10 internal-use
packages, 14–22 total toward production review.

## Release catalog rollout verified — 2026-10-03

Feature commit `347cd541e05e70967b8c15b14e4a3cd51b86d4cb` is on GitHub main.
The uploaded 19 file blob hashes and full Git tree match the local tested commit.
Cloudflare check `Workers Builds: softwarelifecycle` completed successfully for
that exact commit. Live API health returned HTTP 200, version 0.18.14 and revision
0018_asr_evidence_index. Both catalogs passed one-row/full-count/beyond-end checks
and rejected invalid limit/offset/unknown-field filters with 422. Exact UUID
resolution and missing resolution passed; legacy version passport redirected to
the exact ASR UUID. Snapshot and Deployment POST probes returned 403
read_only_mode; no business data was written. Live Chinese pages passed normal,
beyond-end and invalid-filter states; slc_language=en served English directories
with HTTP 200. Public environment remains sample-only/read-only. No Render
provider deployment ID or exact provider commit metadata was exposed in this
verification; the API version/behavior is independently verified over HTTPS.
CI PR #1 remains open. Verification-only documentation follows the feature commit.

## SCR/Issue directory rollout verified — 2026-10-04 (Asia/Shanghai)

Feature commit `e7e86211cf89cae09ccdb824993f5ba6b72fb409` is on GitHub main;
uploaded Git tree matches the tested local commit. Cloudflare Workers Builds
completed successfully for this exact feature commit. Live API health returned
HTTP 200 / version 0.18.15 / schema 0018_asr_evidence_index. Both catalogs passed
one-row/full-total/beyond-end/no-match and strict invalid-filter checks. Public
sample legacy rows matched complete counts, and SCR status statistics matched
case-sensitive TEST/READY markers across the full legacy sample. Issue directory
omits descriptions as documented. Chinese and English directory pages, beyond-end
and invalid-filter states passed. Snapshot and Deployment POST probes returned
403 read_only_mode; no domain records were written. Public staging remains
sample-only/read-only. Render provider deployment ID/commit metadata was not
exposed; HTTPS independently verifies API version and behavior. CI PR #1 remains
open. Overall 34/44 (77%), read groups 16/17 (94%); only the two directory
consumers inside group 17 completed in this package.

Verification: full Python 3.12 backend **983 passed**, **7774 warnings**, no skips,
including **122 real PostgreSQL 16.15 tests** on migrated disposable schemas. New
cases cover scalar full counts, duplicate display numbers, multiple Issue relation
types, cross-plan/orphan semantics, ownership pins, beyond-end pages, strict HTTP
validation/read-only denial, fixed SQL shapes after 120-child growth and no audit
writes. Existing command concurrency/replay/rollback regressions passed. Frontend
**394 passed**, no skips; final Next/OpenNext Cloudflare production build passed.
Six actual production Next SSR groups passed (default Chinese/English, metadata,
beyond-end, selected UUID items, independently invalid page, foreign parent summary).
Single Alembic head and PostgreSQL full upgrade SQL generation passed; no migration.
Cloud rollout is pending at this feature commit and must be verified independently.

## SCR detail cloud rollout verified — 2026-10-04 (Asia/Shanghai)

Feature commit `53bb1f9188fd0a9b2647a2525e6fd0b39dfdbfd2` is pushed to main.
GitHub's `Workers Builds: softwarelifecycle` check completed successfully for that
exact commit at 2026-10-03T16:38:05Z. Render HTTPS health/live and health/ready return
200, API 0.18.16 and schema 0018_asr_evidence_index. Provider-side Render deployment
ID/commit metadata was not inspected; API version and behavior are live evidence.

SCR-142 UUID `8c923022-b24c-4358-b808-74d484285881` retains parent metadata and
complete counts: 1 criterion, 1 Issue relation, 2 points, 1 plan, 3 point assignments
and 4 owned-plan DVP items. Six collection/selected-child routes were checked with
limit 1, beyond-end/full totals, invalid/missing pins/limits and foreign child UUIDs.
Cloudflare Chinese/English SCR detail, exact selected point/plan item links, beyond-end
criteria and an independently invalid repeated criterion cursor passed. Empty
Deployment and Snapshot POST probes return 403 read_only_mode without business
writes. No migration, provider/grant configuration or public-write enablement.

Next package: bound SCR coverage while preserving release/frozen-Snapshot selection,
then Issue detail/impact (linked SCR relations, candidate releases and full judgment
history). Inspect organization/manufacturing consumers after those. Progress remains
34/44 (77%), read ledger 16/17 (94%); CI PR #1 remains unmerged.

Verification: final Python 3.12 backend **1007 passed**, **8004 warnings**, no skips,
including **123 real PostgreSQL 16.15 tests**. New coverage cases verify legacy full
summary/gap/group parity, exact latest PASS/FAIL/ERROR/CANCELLED/pending states,
software/customer/project scope, distinct Issues, foreign/orphan assignments, Unicode
blank text, complete candidates beyond 100, historical/stale-none context pins,
strict HTTP identity/pagination, fixed SQL shapes after 120-child growth, bounded
selected histories and no audit writes. Existing real lock/replay/rollback suites pass.
An early local temporary PostgreSQL data-directory read error caused fixture failures;
a newly initialized isolated instance resolved that infrastructure problem and the
final full suite passed. Online databases were not changed for regression testing.
Frontend **405 passed**, no skips; final Next/OpenNext Cloudflare build passed. Seven
actual production Next SSR groups passed across Chinese/English, selected criterion
history/preparation UUID, pinned execution context, beyond-end full counts, independent
invalid cursor, blank-form assignments-only and foreign parent summary stopping reads.
Single Alembic head and PostgreSQL full upgrade SQL generation pass; no migration.
Cloud rollout is pending at this feature commit and requires independent verification.

## SCR coverage cloud rollout verified — 2026-10-04 (Asia/Shanghai)

Feature `317780bb23b1b4b79ba1af3db305593c5e1d7d94` is pushed to main. GitHub
Workers Builds: softwarelifecycle completed successfully for that exact commit
at 2026-10-04T06:30:40Z. Render HTTPS readiness returns 200, API 0.18.17, schema
0018_asr_evidence_index. Render provider deployment ID/commit metadata was not
inspected; HTTPS version/feature behavior is the API rollout evidence.

SCR-142 UUID 8c923022-b24c-4358-b808-74d484285881 has 3 complete candidate releases.
ASR 2.3.3 (2bac628d-4335-43f6-90a5-efcdd490eaf8) has no frozen Snapshot: coverage
shows 1 criterion/0 assigned, 2 points/2 assigned, 1 distinct Issue/1 assigned,
4 owned-plan items and 2 gaps; execution totals remain unknown, matching legacy.
Six collections passed limit-1/full-count/beyond-end/invalid-limit checks; exact
selected criterion summary/items/history and foreign SCR/group rejection passed.
Chinese/English selected criterion pages, beyond-end gaps and independently invalid
repeated gap cursors passed. Empty Deployment POST returns 403 read_only_mode;
no business writes were performed.

Frozen context: ASR 2.3.4 UUID 271334c3-9a99-4dc0-a7dc-75ba5754377b, SNAP-008
UUID c6f38c25-c42e-4bdb-8327-e16f7e85dd7b / freeze 8. Full summary matches legacy:
4 items, 3 executed, 3 latest PASS; 1 of 2 assigned points passed and 1 Issue passed.
All four limit-1 item pages preserve exact execution_no/result/observation/time with
no missing/duplicate item UUID; selected point items also match. Chinese/English
actual first/next pages retain that same frozen UUID and group selection.

No migration, provider/grant configuration or public-write enablement. CI PR #1
was independently checked open/unmerged. Next Issue detail/impact, then remaining
organization/manufacturing reads. ROADMAP 34/44 (77%), read ledger 16/17 (94%).

Verification: full Python 3.12 backend **1025 passed**, **8617 warnings**, no skips,
including **124 real PostgreSQL 16.15 tests** on newly initialized disposable
instances/migrated schemas. New cases cover legacy parent/candidate/history/evidence
parity, multiple SCR relation types, full candidate counts beyond 200, normalized
distinct component pairs, latest exact execution scope/failure, historical/stale-none
Snapshot selection, orphan history metadata retention, strict pins/pagination/read-only
denial and 120-child growth with fixed SQL shapes/no ORM graph. Real PostgreSQL
verifies candidate windows, frozen components, newer FAIL precedence and no audit
writes. Existing command concurrency/replay/rollback/actor/scope suites pass.
Frontend **416 passed**, no skips; final Next/OpenNext Cloudflare production build
passed. Eight actual production Next SSR groups passed: Issue Chinese/English,
impact Chinese/English with exact preparation UUID, complete beyond-end history,
independently invalid component cursor, no-freeze without preparation, foreign Issue
summary stopping child reads. Single Alembic head and full PostgreSQL upgrade SQL
generation pass; no migration. Cloud rollout pending at this feature commit.


## 2026-10-04 — Verified Issue detail cloud rollout

Feature commit `121e7ac10674ea0868d499ac10143e7def4464ab` is on main.
Cloudflare Workers Builds for that exact commit succeeded at
2026-10-04T07:00:22Z. Live HTTPS verification completed on 2026-10-04:
Render `/health/ready` returned 200, API **0.18.18**, schema
`0018_asr_evidence_index`. Provider deployment metadata was not inspected;
API rollout evidence is the live version and behavior, not a claimed Render deploy ID.

Sample Issue #310 (`e9aea1f4-26cf-4a4d-97b1-b63ef3c1cddb`) has one linked
SCR relation, three candidates and zero manual judgments. New complete counts
match legacy reads. Limit-one pages, beyond-end empty pages, invalid limits,
foreign Issue pins and unknown Issue selection behaved as specified.
Selected ASR 2.3.4 (`271334c3-9a99-4dc0-a7dc-75ba5754377b`) uses FROZEN
SNAP-008 (`c6f38c25-c42e-4bdb-8327-e16f7e85dd7b`), hash
`ed7e8188c12661c328110366b0c17cc2299cc6faa37cea2e04130dc3d166cc21`.
Its two distinct frozen component pairs and one verification item match legacy
components and latest exact execution result/observation/time. Latest manual
judgment is absent in this sample; nonempty judgment/history behavior is covered
by local regression and production SSR fixtures. Invalid Snapshot selection
returns 409. No storage reference is exposed by component pages.

Cloudflare Chinese/English Issue and impact pages preserve complete counts,
selected Snapshot UUID and exact preparation target. Beyond-end history stays
empty with its full count; repeated component cursor fails only that collection.
An empty impact-assessment POST returns 403 `read_only_mode`. Public staging
remains sample-only read-only. No migration, grant or command contract change.
Full verification remains backend 1025 passed (124 real PostgreSQL), frontend
416 passed, production build and eight production SSR groups passed.

ROADMAP remains **34/44 (77%)**, read groups **16/17 (94%)**. Organization and
manufacturing catalogs/profiles remain in partial group 17. CI PR #1 remains
open/unmerged and is not counted as operational acceptance. Next continue those
bounded consumers, then approved identity/session and controlled submission,
recovery/correction/revocation, followed by operational acceptance.


### Organization site-link compatibility correction

Project owned-site rows retain UUID metadata, while links use the stored unique site code required by the existing manufacturing profile route. Regression tests and production SSR verify the encoded code link. No API/schema/write change.


## 2026-10-04 — Verified organization cloud rollout

Main contains feature `4620a35b06c92736a2076c1e6d856c1afe2f0dfd` and site-link
compatibility correction `50140be3ea8fef84653fc667d7e35f98c848e2cb`.
Cloudflare Workers Builds succeeded for the feature at 2026-10-04T09:01:40Z
and for the correction at **2026-10-04T09:11:26Z**. Live HTTPS readiness is
200, API **0.18.19**, schema `0018_asr_evidence_index`. Render provider deployment
metadata was not inspected; the API version/behavior is live rollout evidence.

Public sample has one supplier, one customer and one project. New full counts,
owned collection totals and latest versions match the legacy reads. Supplier
SUP-001 UUID `46fbde85-314c-440b-a3b8-df5be03a28a4` has one product; customer
CUS-001 UUID `a2b8a98d-bb2d-4581-bf7b-451bbc0d731e` has one project; project
PRJ-X UUID `c6448937-7b6e-4324-91cf-050177a0f0bc` has one site. Limit-one,
beyond-end counts/empty items, invalid/unknown filters and foreign parent pins
behave correctly. The larger parent/child windows and next-page transitions
are covered by local SQLite/PostgreSQL and production SSR fixtures; this single-row
live sample does not claim multi-page traversal.

All six Cloudflare views pass Chinese/English checks, retain exact materials UUIDs
and preserve parent context on invalid child cursors. Project site link uses the
stored unique code `/manufacturing/sites/FACTORY-A`, resolving the exact linked
site UUID `935fa56f-30e7-4f3a-b809-b6fd0ea3bd27`. Actual project HTML contains
that link; the site frontend returns HTTP 200 with Factory A and the legacy site
API returns the same UUID. This corrects an initial UUID URL incompatible with
the existing code-based site route. Final frontend 435 tests, production build
and 24 production SSR groups passed again after correction; backend remains
1048 passed (125 real PostgreSQL), no backend/schema change in the correction.
Empty deployment POST returns 403 `read_only_mode`. No business writes occurred.

ROADMAP **34/44 (77%)**, read groups **16/17 (94%)** remain; organization migration
is complete for six consumers, manufacturing site/line context remains. All 14
commands, schema 0018, sample-only public read-only mode and unmerged CI PR #1
remain unchanged. Next manufacturing reads, then approved identity/session,
controlled submission/recovery/corrections and operational acceptance.


## 2026-10-04 — Verified manufacturing cloud rollout

Feature main commit `1d4cfed98fed3ec961f7da89b44b8c06b88d683e` has successful
Cloudflare Workers Builds, completed **2026-10-04T12:28:32Z**. Live HTTPS
`/health/ready` returns 200, API **0.18.20**, schema
`0018_asr_evidence_index`. Render provider deployment metadata was not inspected;
this is live API version/behavior evidence, not a claimed provider deployment ID.

Public sample FACTORY-A UUID `935fa56f-30e7-4f3a-b809-b6fd0ea3bd27` is one site
with one line, one latest deployment, one stored MATCH, zero attention lines and
one current APPROVED-authorization line. Latest deployment UUID is
`7c8338a6-9070-4090-9f74-999d845be058`; recorded batch UUID is
`beb73c74-f10e-4ac7-a22a-02090ed1160f`. New scalar counts, latest line/authorization/
expected Snapshot projection, first-line context, first changeover and recorded
batch match legacy reads. UUID and legacy site-code summaries resolve identical
site context. Limit-one/beyond-end pages preserve full totals; invalid/unknown
fields and foreign site pins reject as specified. The one-line public sample does
not demonstrate real next-page traversal; local growth, PostgreSQL 209-line windows
and SSR fixtures cover larger pagination/tie cases.

Cloudflare catalog/profile pass default Chinese and selected English. Directory
links exact site UUID; old FACTORY-A links still open the same profile. Rendered
line expectation preparation carries exact line UUID, deployment/authorization
links use the stored unique numbers accepted by their existing profiles, Snapshot
link carries manifest_snapshot_id. Invalid/beyond-end line pages preserve parent
context/counts. Empty deployment POST returns 403 `read_only_mode`; verification
requests wrote no business data. No migration or command/grant/provider change.
Backend 1069 passed (126 real PostgreSQL), frontend 448 passed, final production
build and nine production SSR groups passed; schema head remains 0018.

Read-consumer ledger now **17/17 (100%)** under its original denominator. ROADMAP
remains **34/44 (77%)**, Phase 4 **8/9 (89%)**, because its separate literal endpoint
acceptance requires retirement/bounds on retained compatibility APIs. Their caller/
contract review remains pending, documented in compatibility-read-retirement.md.
CI PR #1 remains open/unmerged. Next compatibility endpoint review/transition,
approved identity/session, controlled submission/recovery/corrections and operations.

## Verified cloud rollout — API 0.18.21

Feature commit: `f28553c6aad27a6a39b8c140b2af606362d83e6a`; tree
`9c4a668dfa4d20528c841efd9243e0f5e7bcd5dc`. Cloudflare Workers Builds for this
exact commit completed success at `2026-10-04T13:04:30Z`. Live smoke completed
before this record at `2026-10-04T13:06:45+00:00`. Render provider deployment metadata was not
inspected; HTTPS readiness and runtime behavior establish observed API version,
not an asserted provider deployment ID or exact Render commit.

HTTPS ready returns API **0.18.21**, schema **0018_asr_evidence_index**. All eight
retired organization/manufacturing GET paths return 410 with successor instructions,
Link and no-store headers; invalid legacy query fields also return 410. All four
bounded catalogs, summaries and owned child pages remain usable; release-matrix
still returns 200. Live default-Chinese/selected-English checks pass for eight
consumers (16 rendered views). Strict extra filters reject 422, foreign site pin
rejects 404, beyond-end owned line window preserves total with empty items.

Supplier/customer/project each retain one owned record. FACTORY-A remains one
line, one deployed line, one stored MATCH, zero attention, one approved-authorization
line. Exact first deployment and recorded batch UUIDs match the previous verified
sample. UUID and old site-code links resolve the same bounded summary. Public
empty deployment POST rejects 403 `read_only_mode`; smoke creates no business data.
Small sample checks do not establish large next-page behavior; regression growth/PG
and 33 production SSR groups provide that evidence.

Final verified tests: backend 1086 (126 real PostgreSQL), frontend 448, no skips;
production build, 33 production SSR groups, single migration head and upgrade SQL
pass. Existing datetime.utcnow deprecation warnings (9112) remain. CI PR #1 was
checked open/unmerged this turn and is not counted complete. ROADMAP remains
34/44; next packages and acceptance/dependencies are in docs/development-plan.md.

## Verified cloud rollout — API 0.18.22

Feature commit: `b3b90e7c723001f8ffdd31ff7a1094a59b81b42d`; tree
`3f7498a54a599f442e25964ebccc79145b048b6c`. Cloudflare Workers Builds for this
exact commit completed success at `2026-10-04T13:37:54Z`. Live smoke completed
before this record at `2026-10-04T13:41:16+00:00`. Render provider metadata was not inspected;
HTTPS version and behavior are runtime evidence, not an asserted provider deployment
ID or exact Render commit.

API ready reports **0.18.22**, schema **0018_asr_evidence_index**. All **19**
reviewed tombstones return 410 with encoded successor URLs, Link and no-store
headers, including unknown parents, malformed query and invalid old revision.
Six bounded production/distribution catalogs and exact delivery revision profile/
artifacts, distribution/authorization/deployment profiles and exact Batch pass.
**22 live bilingual views** (11 views, Chinese default/selected English) pass.
Each of six exact history filters matches its profile full count: delivery
distributions, distribution authorizations, authorization deployments/batches,
deployment batches/changeovers each equals one in the current sample. The delivered
release/Snapshot decision scope passes. Beyond-end history keeps total with empty
items; invalid limit rejects 422. Release-matrix remains 200. Five empty POSTs
(deployment, actual report, delivery, distribution, authorization) all reject
403 `read_only_mode`; no business data is created. Small live samples do not prove
large pagination; backend growth/PG and production SSR fixtures cover those cases.

Final verified checks: backend **1111 passed** including **126 real PostgreSQL**;
frontend **448 passed**, no skips. Production Next/OpenNext build completes;
**24 production Next SSR groups** against real backend fixtures pass. Alembic has
one head and full upgrade SQL passes. Existing 9112 datetime deprecation warnings
remain. CI PR #1 remains open/unmerged at this turn's check. Progress stays
**34/44 (77%)**, read consumers **17/17**; first work group is still incomplete.
See development-plan.md for remaining order, dependencies and completion gates.

## Verified cloud rollout and mandatory plan report — API 0.18.23

Feature commit: `0e7366f49f52a4683f934c18eb4960adb05ae451`; tree
`1f58b554abb338de25f5df5da8f43ca4e01bc489`. Cloudflare Workers Builds for this
exact commit completed success at `2026-10-04T14:02:48Z`. Live checks completed
before this record at `2026-10-04T14:12:05+00:00`. Render provider metadata was not inspected;
HTTPS version/behavior is observed runtime evidence, not a provider deployment ID
or asserted exact Render commit.

Ready reports **0.18.23**, schema **0018_asr_evidence_index**. All **27** reviewed
legacy GETs return 410 with successor/Link/no-store, even invalid old identities/
queries. Two bounded catalogs, SCR/Issue summaries and all owned collections pass.
**14 initial bilingual page checks** plus **2 explicit historical SCR checks**
pass. The initial smoke had compared a translated Chinese title to English API
text; the rule was corrected to use localized/HTML-escaped text and the full smoke
rerun passed. This required no product change.

SCR-142 retains one criterion, one linked Issue, two change points and one plan.
Issue 310 retains one linked SCR, three candidate releases and zero judgments.
Issue impact selects exact ASR `271334c3-9a99-4dc0-a7dc-75ba5754377b` and frozen
Snapshot `c6f38c25-c42e-4bdb-8327-e16f7e85dd7b` (SNAP-008). Initial SCR selection
used a candidate without a freeze, preserving none. A separate explicit historical
SCR check selects that ASR/SNAP-008: snapshot-number selection equals UUID selection;
owned group/item pages and Chinese/English coverage retain exact pins; beyond-end
items preserve complete total. Foreign Issue pins reject 404, invalid limits 422.
Three empty POSTs (SCR assignment, Issue judgment, Deployment) all reject 403
read_only_mode; no business data is created. Small samples do not establish large
page traversal; backend growth/PG and SSR fixtures cover those cases.

Final verification: backend **1132 passed** (126 real PostgreSQL), frontend **448
passed**, no skips; production build, **21 production SSR groups**, single migration
head and upgrade SQL pass. Three final reporting checks were rerun after allowing
explicit bounded_evidence for retained active paths and removing hardcoded current
percentage assertions, so later legitimate progress can advance. Existing 9112
datetime deprecation warnings remain. CI PR #1 is open/unmerged at this turn's check.

### Seven-plan milestone report (include in every completion)

| 计划 | 已完成 / 验收里程碑 | 完成度 |
| --- | ---: | ---: |
| 1. 其余兼容读取治理 | 5/10 | **50%** |
| 2. 持续集成 | 0/4 | **0%** |
| 3. 身份、权限管理及会话 | 1/5 | **20%** |
| 4. 首批受控提交 | 2/6 | **33%** |
| 5. 覆盖全部 14 项命令 | 2/5 | **40%** |
| 6. 追加式更正和撤销 | 1/5 | **20%** |
| 7. 生产运营与公司迁移 | 0/6 | **0%** |

Plan 1 advances 40% → 50%; other rows establish fixed accounting of already
implemented foundations. Percentages are completed/equal acceptance milestones,
not effort, real-provider acceptance or production-readiness estimates. Retained
bounded paths require per-route code/test evidence; candidate inventory is 53 paths,
not a claim that all are unbounded. Roadmap/module progress stays **34/44 (77%)**:
100/100-demo/100-demo/89/89/60/0 by Phases 1–7. Read consumers stay **17/17**.
Next release/ASR, Snapshot, DVP, governance/audit families and inventory closure,
then CI, approved identity/session, submission/recovery, corrections and operations.

## 2026-10-04 — API 0.18.24 exact Snapshot retirement

Codex cloud continued from main 43bbe138e2e99942e541dbc48c0394d0ff1067af.
Two legacy Snapshot GET routes retire with DB-free HTTP410 and encoded successor
URLs. Exact manifests require snapshot_id; comparison files require source_id and
target_id. Internal legacy helpers remain comparison fixtures. Reviewed tombstones
27 → 29; all 14 commands remain. No migration or public-write enablement.

Validation: full backend 1137 passed, zero skipped, including 126 real PostgreSQL
regressions (16.15); existing 9112 datetime/deprecation warnings remain. Frontend
448 passed, zero skipped; OpenNext/Cloudflare build complete. Eight production Next
SSR groups pass against actual backend fixtures: historical/current manifests,
paired comparison, Chinese/English, empty windows, exact pins and no retired calls.
Alembic head remains 0018_asr_evidence_index; offline upgrade SQL passes.

Seven plans: compatibility 6/10=60% (50% → 60%), CI 0/4=0%, identity/session
1/5=20%, first controlled submit 2/6=33%, all14 commands 2/5=40%, corrections
1/5=20%, operations/company migration 0/6=0%. Denominators stay fixed; these are
acceptance milestones, not effort or production readiness. ROADMAP 34/44=77%; phase
percentages 100/100-demo/100-demo/89/89/60/0; read consumers 17/17.

DVP catalog/history are bounded, but replacement dvp_profile has unbounded linked
criteria/change-point/Issue arrays. Do not mark the DVP family complete or retire
its old GETs until these owned relations are paginated and the frontend migrated.
Next: DVP relation pages, then release/ASR, governance/audit, full inventory closure.
CI PR1 remains open/unmerged. Approved provider/session, real writes/recovery,
corrections and operations remain incomplete. Public staging remains read-only.
Cloud rollout evidence is recorded after publishing and live verification.

### Verified cloud rollout — Snapshot API 0.18.24

Feature commit ce57ab523ed610aa3f8da20fcf8e1e69ae87c089 (tree
c60515bfff14d9058d5d5c4f5b8c5eddb0a57002) is published to GitHub main.
Cloudflare Workers Builds: softwarelifecycle reports success for this exact commit,
completed 2026-10-04T14:31:30Z. HTTPS /health/ready reports API0.18.24 and exact
schema0018_asr_evidence_index; this is runtime behavior/version evidence, not a
claim about Render provider deployment identifiers or an exact Render commit.

Live checks: all 29 retired routes return HTTP410 with malformed old query fields;
SNAP-008 exact summary and artifact/rule pages preserve UUIDs/full counts, one-row
limits and empty end windows. Missing Snapshot pin returns422; wrong pin404.
Self-comparison summary/files carry both source_id/target_id; missing pair422 and
empty end window preserved. Four zh/en manifest/comparison views load successfully;
DVP bounded catalog remains200. Public empty snapshot POST returns403 read_only_mode.
The sample's small counts do not prove growth; SQL growth, historical comparison,
same-release, ambiguous identity and PostgreSQL regressions provide that evidence.

Plan delta: compatibility 50% → 60%; other plans remain 0/20/33/40/20/0%.
Next prioritize DVP owned relation pagination and consumer migration before retiring
its directory/detail. Then release/ASR, governance/audit and the 53-path closure.
ROADMAP remains34/44=77%, phase progress100/100-demo/100-demo/89/89/60/0;
read consumers17/17. Seven-plan report is reproducible with the reporting script.

## 2026-10-04 — API 0.18.25 DVP relations and legacy retirement

Codex cloud continued from main f4f9f786ef46ba13c9c6b652ba44b5b76d7922a1.
DVP profile replaces three full linked arrays with complete SQL relation_counts.
Independent criteria/points/issues pages require exact dvp_item_id, strict limits,
complete totals and stable display-number/UUID order. Frontend consumes these pages,
preserves independent offsets and historical execution filters, fails closed for
wrong parent and isolates unavailable children. History adds item_id; selected
Snapshot lookup now uses LIMIT1. Chinese default/English selectable remain.

Legacy DVP directory/detail GETs now return410 without DB work; cumulative reviewed
retirements29→31. Internal helper functions and all14 commands remain. External
profile array clients must migrate to counts and relation pages. No migration,
provider/grant change or public-write enablement.

Validation: backend1146 passed, zero skipped, including127 real PostgreSQL tests;
9141 existing/model deprecation and collection warnings remain. Frontend457 passed,
zero skipped; OpenNext/Cloudflare build succeeds. Ten production Next SSR groups
pass with real backend fixture: zh/en, independent pages, empty end windows,
historical OLD execution selection, invalid one-page isolation, stale parent fail
closed and no retired API requests. Growth covers105 records per relation,
nonunique criterion/change-point numbers, complete navigation, stable read-query
count and sibling isolation in SQLite/PostgreSQL. Read audit count stays unchanged.
Schema head0018_asr_evidence_index and full offline upgrade SQL pass.

Seven plans: compatibility7/10=70% (60%→70%); CI0/4=0%; identity/session1/5=20%;
first controlled submit2/6=33%; all14 commands2/5=40%; corrections1/5=20%;
operations/company migration0/6=0%. Fixed acceptance milestones are not effort or
production readiness. ROADMAP34/44=77%; phases100/100-demo/100-demo/89/89/60/0;
read consumers17/17. Release/ASR, governance/audit and full53-path closure remain.
Next review governance/audit callers and scoped bounded successors, then release/ASR
and full closure; CI, approved identity/session, real submissions/recovery,
corrections and operational/company acceptance remain. Public staging read-only.
Cloud rollout evidence is recorded after publishing and live verification.

### Verified cloud rollout — DVP API0.18.25

Feature commit7e5ed80a57a7a11f1c64aed663442d73b7d34d72 (tree
3f67f2b7ade4286b2b043e012fb04155b07c30df) is published to GitHub main.
Cloudflare Workers Builds: softwarelifecycle success for this exact commit,
completed2026-10-04T14:52:20Z. HTTPS health reports API0.18.25/schema0018.
This verifies runtime behavior/version; no exact Render provider commit/deployment
identifier is claimed. Final followup changes documentation only.

Live: all31 tombstones return410 with malformed old queries. DVP catalog and exact
profile return200; independent relation pages preserve item UUID, complete total,
one-row limits and empty end windows. Missing owned pins422, wrong owned pins404.
Execution history preserves item_id and original release/Snapshot context; explicit
recorded historical Snapshot selection succeeds. Six zh/en catalog/detail/empty-page
views pass. Empty public deployment POST remains403 read_only_mode. Small sample
counts do not prove growth;105-record SQLite/PostgreSQL regression supplies it.

Seven-plan report70/0/20/33/40/20/0%: plan1 advances60→70%; other rows unchanged.
ROADMAP34/44=77%, phases100/100-demo/100-demo/89/89/60/0, consumers17/17.
CI PR1 is still open/unmerged. Governance/audit, release/ASR and53-path closure
remain; then CI, approved identity/session, controlled command submissions/recovery,
corrections/revocation and operational/company acceptance. Public staging read-only.

## 2026-10-05 — API0.18.26 complete governance steps and legacy retirement

Codex cloud continued from main74c0b626ffa3a2c6bc8abf7cf36341fd04081086.
Approval detail now uses scalar original-target summary, owned paged steps and
independent action history. Complete totals and exact approval UUIDs preserve
navigation beyond200 steps. Cursors/action filters preserve each other; wrong parent
fails closed, invalid child is isolated. Visible pending-step preparation retains
its exact UUID without inferring execution authority. Existing bounded200-step
profile remains compatible; internal legacy helpers and all14 commands remain.
Three legacy approval/audit GETs retire with DB-free410; total31→34. Exact event
payloads/actor identities and bounded audit catalog remain. No migration, provider,
grant or public-write change. Chinese default/English selectable preserved.

Validation: backend1155 passed, zero skipped (128 real PostgreSQL regressions);
9168 existing model/deprecation/collection warnings. Frontend465 passed, zero skipped;
OpenNext/Cloudflare build complete. Sixteen production Next SSR groups pass:
zh/en catalogs/exact records,205-step navigation, empty window, invalid one-child
isolation, stale-parent failure and no retired HTTP calls. SQL growth tests verify
complete traversal and constant read query count; PostgreSQL reads leave audit count
unchanged. Alembic head0018_asr_evidence_index and offline full upgrade SQL pass.

Seven plans: compatibility8/10=80% (70→80); CI0/4=0%; identity/session1/5=20%;
first submit2/6=33%; all14 commands2/5=40%; corrections1/5=20%; ops/company0/6=0%.
Fixed acceptance milestones are not effort/production readiness. ROADMAP34/44=77%,
phases100/100-demo/100-demo/89/89/60/0; read consumers17/17. Fixed53 candidate paths
remain. Next release/ASR family review and full-inventory closure; then CI, approved
identity/session, real submissions/recovery, corrections and operational acceptance.
Public staging read-only. Cloud rollout evidence follows publication/verification.

### Verified cloud rollout — governance/audit API0.18.26

Feature commitf21a81a97dff0336693de703af862b892ddde6a7 (tree
e96281b446457473b133abee1c40691b42b944b4) is published to GitHub main.
Cloudflare Workers Builds: softwarelifecycle succeeds for this exact commit,
completed2026-10-04T21:20:38Z (2026-10-05 Asia/Shanghai). HTTPS health confirms
API0.18.26 and schema0018_asr_evidence_index. This is runtime behavior/version
verification, not an exact Render provider deployment/commit claim.

Live: all34 tombstones return410 with malformed old queries; scalar approval summary
preserves exact original binding/full counts. Steps/actions preserve approval UUID/no,
one-row limit and empty end windows; wrong pins404, missing required step pin422.
Bounded decision/audit catalogs remain200; exact event payload and principal-identity
fields remain accessible. Ten zh/en approval/decision/audit directory/detail/empty-page
views pass. Empty public approval-action POST remains403 read_only_mode.
Small sample counts are not growth evidence;205-step SQLite/PostgreSQL regression
verifies navigation beyond the retained legacy bounded200-step preview.

Seven plans80/0/20/33/40/20/0%: compatibility advances70→80, others unchanged.
ROADMAP34/44=77%, phase percentages100/100-demo/100-demo/89/89/60/0; consumers17/17.
CI PR1 remains open/unmerged. Next release/ASR candidate review with per-route bounded
proof or explicit retirement, then full53-path closure. Approved identity/session,
real controlled command submissions/recovery, corrections and operations remain.
Public sample remains read-only. Final followup changes documentation only.

## 2026-10-05 — Release/ASR retirement and fixed-candidate closure, API0.18.27

The 19 release-family candidates are resolved: 16 legacy GETs now return HTTP410
without database access; three active scalar reads remain: exact ASR profile,
ASR downstream-summary and release coverage. Retained reads use full SQL counts,
no growing child arrays or child ORM graph, and preserve stored UUID/Snapshot scope.
SQLite growth checks compare fixed read-query count before/after120 records;
PostgreSQL verifies complete aggregates and no audit mutation. Existing downstream
summary tests cover the fixed seven count queries and exact recorded parent chain.

Retired paths are the combined/standard/application directories, rich exact SSR,
ASR decision/decisions/components/evidence/snapshot-policy/downstream/readiness,
and five version-only overview/verification/artifacts/readiness/decision reads.
Bounded summaries/catalogs/children remain. Version consumers first use exact
release-catalog/application/resolve and explicitly handle unique/ambiguous/missing;
no arbitrary release or UUID is inferred. SSR/components pages use the UUID path
and returned identity, not unsupported query pins. Evidence/frozen policy pages
pin selected Snapshot; passport children pin Snapshot/decision together. Current
readiness fails closed on stale selection. Working artifact/policy aggregates
and frozen Snapshot manifests/rules remain different scopes. Coverage preserves
any-PASS semantics; this slice does not infer latest-result semantics or approval.

Fixed53 candidates now equal50 retired +3 audited bounded, disjoint and exact.
All nine families and full closure pass: plan1 10/10=100% (80→100).
The corresponding ROADMAP endpoint acceptance item completes: Phase4 9/9=100%,
overall35/44=80%. Consumers remain17/17. Other plans remain0/20/33/40/20/0;
phase percentages100/100-demo/100-demo/100/89/60/0. This completes the fixed
compatibility scope, not authenticated submissions, CI or production readiness.

Validation:1191 backend tests pass with no skips, including129 real PostgreSQL
checks;465 frontend tests; Cloudflare/OpenNext build;18 production Next SSR
checks across nine views in Chinese/English; single migration head0018 and full
upgrade SQL. Existing warnings are deprecations/collection notices (9661).
No schema, provider, credentials or grant change; all14 POSTs and shared command
helpers remain. Public sample remains read-only. Cloud rollout still requires
independent feature-commit build and live API/page checks recorded below.

### Verified cloud rollout — release closure API0.18.27

Feature commit `cb41bac08a45d527c1001aeb6a49db8a69e592de` is on GitHub main.
Its exact Cloudflare Workers Builds check completed success at2026-10-04T21:37:58Z.
Live Render ready endpoint returns HTTP200, version0.18.27 and schema0018.
Render provider deployment ID/commit metadata is unavailable; this is independent
runtime version/behavior evidence, not a claim of verified provider commit identity.

Live checks pass all50 tombstones (including unknown identifiers and invalid old
query fields), three retained scalar reads, ten summaries/resolver responses,
15 bounded first/end page pairs with complete stable totals, wrong/missing Snapshot
pins, stale readiness and unsupported component-query pins. A newer catalog sample
has no Snapshot; evidence/page checks explicitly use the2.3.4 frozen sample rather
than assuming every release is frozen. Directory responses need not echo limit;
requested row bounds, totals and end windows are checked per actual contract.

All nine release directory/SSR/ASR/components/policy/passport/readiness/history
views pass online in default Chinese and selectable English (18 checks). Empty
Snapshot-create and Deployment POSTs return403 read_only_mode; no business mutation
is submitted. No provider/credential/grant/company-target setup occurred.

Final progress: plans100/0/20/33/40/20/0; fixed denominators10/4/5/6/5/5/6.
ROADMAP35/44=80%; phases100/100-demo/100-demo/100/89/60/0; consumers17/17.
Next package: CI PR#1 is still open/unmerged; reconcile it with current main,
validate backend/PostgreSQL/migrations/frontend and establish mainline gates.
Then approved identity/session and controlled submissions, broader append-only
correction/revocation and production operations remain. The project is incomplete.

## 2026-10-05 — CI integrated and verified on main

Mode: Codex cloud. Started from a18cc71816b89472f02e2b6a61fec50f5faed9a1.
PR#1 was reconciled with current main without restoring old API0.18.13 documents
or undoing the fixed53 compatibility closure. Updated feature c156d1e01fa41ea8062f05c899bdeb47d95df5da
passed PR run37248117693. Merge 479e0a292e921b1f325985038903d71edafa7a8c passed main push run37248330054.
See https://github.com/Wang106/SoftwareLifeCycle/actions/runs/37248330054.

Python3.12/PostgreSQL16 backend1204 passed, no skips (1191 existing +13 CI gate/
target-guard tests);129 real PostgreSQL cases are retained, including ordinary
module database fixtures. The report gate's named _postgres count is a narrower
classification, not the total real-database count. Single0018 head, full upgrade
and head downgrade SQL, isolated upgrade/downgrade/re-upgrade, report gate and
artifact upload pass. Node22 frontend465 passed and OpenNext production build pass.
The stable CI acceptance job requires both validations to succeed. Local execution
of all16 success/failure/skipped/cancelled dependency combinations allows only
both-success; process regressions reject malformed/missing/empty/failed/error/
skipped/no-PostgreSQL reports and prevent remote/company database connection.

Actions run on main push, PR and manual dispatch, with SHA-pinned actions,
read-only repository token, no persisted checkout credentials and disposable
PostgreSQL data. No deployment/OIDC/company credentials or grants were introduced.
This does not install branch protection or make independent Render/Cloudflare
automatic deployment wait for CI. CI failures make the workflow/check red;
merge/deployment enforcement and recovery remain separate operations work.

CI plan2 now4/4=100% (0→100); plans100/100/20/33/40/20/0 retain fixed denominators.
The ROADMAP CI item completes:36/44=82%, phases100/100-demo/100-demo/100/89/60/17.
Plan7 still0/6 because its fixed environment/restore/monitor/release/network/data
milestones are broader than adding CI. Read consumers17/17 and53=50+3 remain.
API0.18.27/schema0018 and public sample read-only remain; deployment health and
Cloudflare build evidence are recorded separately below.

Next: approved OIDC provider/controlled target configuration, browser session and
audited grant administration, then first authenticated submissions/recovery/results;
all14 commands, broader append-only corrections and operational acceptance follow.
No approved provider or company target is inferred from CI success. Backup/restore,
monitoring, environment separation, gated deploy/rollback and company network/data
acceptance are still incomplete. This is not a production-ready certificate.

### Deployment/runtime evidence after CI merge

Merged-main Cloudflare Workers Builds completed success at2026-10-05T00:40:34Z
for479e0a292e921b1f325985038903d71edafa7a8c. Live API ready200 reports0.18.27
and0018_asr_evidence_index; no API or schema change. Default Chinese and English
release directory pages return200. Empty Deployment POST returns403 read_only_mode;
no business mutation is submitted. Render provider commit/deployment metadata was
not obtained; runtime health/version is the evidence. Follow-up is documentation/
fixed-ledger only. The successful main Actions run is37248330054.

## 2026-10-05 — Cloudflare Preview failure triage, unresolved provider log

Mode: Codex cloud; starting main91ad0b55. The user mail refers to c156d1e PR#1
Preview failure a3ca5368, not a current production failure. Main479e0a2 and91ad0b5
Cloudflare builds succeeded;91ad0b5 CI37248690400 succeeded. Fresh live checks pass
Chinese/English release catalog200, API0.18.27/schema0018 ready200 and empty
Deployment POST403 read_only_mode, without business mutation.

Draft PR#2 /40e23fe fixes a verified missing Worker Previews block and explicit
sample API binding, adds Wrangler configuration preflight and four regressions.
CI37249193295 passes backend1204/no skips, frontend469/no skips, preflight and
OpenNext build. Its Cloudflare Preview44a78aac still fails; no Preview URL exists.
This configuration fix is not a verified remote failure resolution and is unmerged.
Cloudflare log access requires login; the cloud browser verification fails even
after one reload. No error lines or actual Preview command were obtained.

See docs/cloudflare-preview-incident.md. Next obtain the first provider ERROR and
its surrounding log/command, fix based on evidence, verify a new Preview URL, then
merge. Current main includes incident documentation only; public settings remain.
Then approved identity/session/controlled submissions, corrections and operations
remain. Plans100/100/20/33/40/20/0; ROADMAP36/44=82%; module percentages
100/100-demo/100-demo/100/89/60/17, read consumers17/17 and53=50+3 unchanged.
No milestone is awarded for the unmerged Preview patch.

### Verified publication and main deployment — 2026-10-05

Feature commit7e6cc65063dbfb7036c878365c84297ee17fdbdd passed Actions37314835622:
backend1204/no skips, PostgreSQL/migration evidence, frontend471/no skips,
Wrangler preflight and OpenNext build. Cloudflare Preview build7a047640 succeeded;
deployment824250e1-18fc-4924-ad95-377b6ca1319f still reported No Preview URL / Enable.
PR#2 merged as7738bd9b6db43c773f88bb3c88522927eb0cfd91. All four exact-main checks
(CI acceptance, backend, frontend, Workers Builds) completed success. Production
Cloudflare builde072f852-331d-44ab-bf73-d47fbe00b577 completed2026-10-05T13:17:51Z.
The explicit Preview host configuration is now deployed; actual returned branch
URL verification remains outstanding. No accessible Preview URL was obtained.

Fresh sample API health returns200/version0.18.27/schema0018_asr_evidence_index.
An empty Deployment POST returns403 {"detail":"read_only_mode"} with no mutation.
This execution environment's HTTPS requests to the Chinese and English production
release pages both return403, so bilingual live-page acceptance is not claimed.
The cause of those403 responses is not established; do not assume an application
failure or a particular provider rule. Render provider commit identity was not
checked. Local471 tests/build and exact-main remote checks are independent evidence.

The Git CLI initially hit approval review; verified repository1392323013 owner,
public visibility and admin/push permission allowed a retry, which failed for absent
CLI credentials. Publication used the connected GitHub service with non-force
branch updates. This final follow-up changes documentation only.
ROADMAP36/44=82%; seven plans100/100/20/33/40/20/0; module percentages unchanged.
Next obtain returned Preview URL/page-access evidence, then the approved identity/
session and controlled-write development sequence described above.

### Verified identity API rollout and Preview mail — 2026-10-05

Feature6ec12bc56dc5308cd124c6d563e2424e3aebd79e passed PR Actions37317778657:
backend1250/no skips, frontend471/no skips, PostgreSQL/migration round trip and
OpenNext build. New self-read tests add46 cases:23 SQLite and23 real migrated
PostgreSQL. PR#3 merged as013d7abd0be28dc4645745bd455a95c75553aa16. Its exact-main
Actions37318388790 and all four checks succeeded (acceptance at13:42:24Z).
Cloudflare production buildd25323eb-8e2a-4fa7-bc77-2415223622b4, completed13:40:24Z, Version ID
327ce510-ca0e-4558-b24c-0017e00fcd87.

The user's Cloudflare email matches PR#3's provider comment: commit6ec12bc,
Preview deploymentc0aa288e-f92a-4bab-83b6-39fe34bf0832 at13:37:23Z,
Build Success and Deployment Success. The actual returned Preview URL is
https://codex-current-identity-20261005-softwarelifecycle.whf969.workers.dev
and immutable deployment URLhttps://c0aa288e-softwarelifecycle.whf969.workers.dev.
This confirms the earlier explicit preview_urls switch is now effective; the mail
is a success notification, not the previous missing-previews failure.

Fresh Render runtime ready returns200/version0.18.28/schema0018_asr_evidence_index.
GET /security/me and /grants return401 oidc_not_enabled in public auth-disabled
staging, with private,no-store, Vary Authorization and Bearer challenge. Empty
Deployment POST remains403 read_only_mode. No business mutation was submitted.
Render provider deployment/commit identity was not obtained; runtime version and
behavior are verified separately.

Preview release-page requests with slc_language=zh and=en both returned403 and
body error code1010 from this execution environment. Cloudflare documents1010 as
a browser-signature access rejection:
https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-1xxx-errors/error-1010/
No exact security rule was inspected or changed. An actual URL and successful
deployment are verified; bilingual live page access is not. Local/remote frontend
tests and production build pass independently of that runtime-access limitation.

Final follow-up is documentation only. ROADMAP36/44=82%; modules
100/100-demo/100-demo/100/89/60/17; seven plans100/100/20/33/40/20/0 unchanged.
Own-identity reads extend the existing foundation; provider/browser-session/grant
administration and controlled submissions remain incomplete. Next provider/controlled
target configuration and browser login/logout/expiration, followed by submission/
recovery, all14 commands, corrections and operational/company acceptance.

## Browser session foundation — 2026-10-05

`frontend/lib/browser-session.ts` is server-only integration code; no browser login,
callback, logout or session HTTP route is enabled by this change. Default
`BROWSER_SESSION_MODE=disabled` is unchanged in public deployments. Encrypted mode
requires an operator-managed random 32-byte base64url key, an HTTPS application
origin and an explicit server-only HTTPS API_BASE_URL (no NEXT_PUBLIC fallback).

The helper authenticates a HUMAN principal using `/api/v1/security/me` before
issuing an AES-256-GCM encrypted `__Host-slc_session` cookie. Attributes are Secure,
HttpOnly, SameSite=Lax, Path=/, no Domain; maximum lifetime is 15 minutes and is
capped by the validated token expiry supplied by the future provider adapter.
Each read authenticates again against the backend and checks the same principal;
identity/grant counts are projected from the current response, never cached as
authorization. Cookies bind to the configured origin/API and fail closed after
key rotation, tampering, expiry, rebinding or backend failure. Fetches disable
caching and redirects, have a five-second timeout and a 16KiB response cap.

This is a stateless foundation, not a completed login flow: copied cookies can
remain usable until expiry while the principal/token remains valid. Clearing the
local cookie is not server-side or provider-wide revocation. Provider authorization
code/PKCE/state/nonce verification, trusted token-expiration verification, CSRF
protection on future state-changing routes, replay/revocation strategy and real
provider/browser acceptance remain required. No token-entry UI, refresh tokens,
principal provisioning or business mutation is added. Eleven new boundary tests
cover encryption/tampering, expiry, configuration binding, identity rechecks,
malformed/oversized responses and projection of sensitive extra fields.

ROADMAP remains36/44=82%; modules100/100-demo/100-demo/100/89/60/17;
seven plans100/100/20/33/40/20/0. No acceptance milestone is closed by this slice.

Validation: frontend482/482 tests passed, Next production build/type checks passed,
and git diff whitespace checks passed. Backend code/schema and API0.18.28 are unchanged.

## OIDC browser routes and bilingual account — 2026-10-06 (Asia/Shanghai)

Adds default-disabled POST login, GET callback, GET session, POST logout and a
Chinese-default/English account page. Code flow uses PKCE S256, encrypted state/nonce
transaction and RS256 ID/API JWT verification, fixed HTTPS callback and same-origin
POSTs. Active USER identity is resolved against the existing API before issuance and
every session read; USER fixes the prior HUMAN discriminator contract bug.
No provider/secret/principal/grant/environment write settings are provisioned.
Local logout clears cookies; stateless copied-cookie revocation remains pending.
Implementation/configuration/limits/acceptance are recorded in
[OIDC browser authentication](docs/oidc-browser-auth.md).

Local frontend533 tests include50 signed-provider/boundary cases. Signed flow and actual default-disabled Next routes
are independently verified; production Next/OpenNext build and CI are checked before
merge. API0.18.28/schema0018 unchanged. Public staging remains read-only and login
is unavailable. No real provider/browser/revocation acceptance is claimed.
All64 page entrypoints have localization coverage. ROADMAP36/44=82%; modules
100/100-demo/100-demo/100/89/60/17; seven plans100/100/20/33/40/20/0 unchanged.
Session ledger now records partial implementation evidence and remaining acceptance.
Next: approved provider/controlled target, real browser and revocation acceptance,
then controlled submission/recovery, all14 commands, corrections and operations.


## 2026-10-09 交付、分发及生产授权双语提交界面（Codex）
起点 main 22ede3fa59794a35e4766ec8d655d10c18919720；精确 CI37864590056 后端、前端、acceptance 均成功，Cloudflare生产 build6faf172b-0f53-4cd6-81a6-962670a04462/version2ab583a4-b024-4c11-be83-ca73e4e53607 成功，Actions独立deploy跳过，开放PR0。
本轮接入Delivery Package/Distribution/Production Authorization双语确认发送、查询原审计、原请求明确重试及精确回执。三组独立默认关闭门禁通过唯一当前USER会话投影六个布尔值；凭据不传客户端。未知原请求跨表单/命令/上下文/能力刷新保持冻结，查询不重发业务写入，显式重试保持原ID和原字节，同步发送/查询/复制互锁。
结果保留原READY交付精确修订及冻结artifact集合、原READY分发及接收方、原DRAFT生产授权的customer/project/site/line/purpose、finite/null批次范围及原限制。精确业务详情/原审计链接独立新标签读取，交付附原snapshot链接；不推断发送文件、签收、量产批准、当前状态或replayed。
本地完整前端922通过/0fail/0skip（原895新增24组件事件/双语结果、2服务器门禁及1本地化覆盖，共27）；TypeScript --noEmit及进度--check通过。新增门禁测试先验证旧代码缺能力投影失败；实现后修正初次新UI测试使用同一target而未触发context变更的测试数据，未放宽断言。本地Next/OpenNext Cloudflare Worker构建及中英文禁用认证SSR成功；两条distribution路由GET405/POST503、private/no-store。保留既有autoprefixer mixed support警告，未修改无关CSS。本包精确head Actions/provider结果另记录；不复用旧main或Preview。
69页面/API代码0.18.36/schema0020不变；没有后台或迁移修改。八类代理/控制器及八类双语UI完成，剩余六类代理/UI（Test Release/Deployment/Changeover、Impact/Acceptance/Resource）；全部14类真实身份验收仍未完成。
仅页面内存，卸载/刷新/跨会话恢复导入待实现；beforeunload不保证应用内其他路由提醒。公共样例只读，OIDC及全部提交默认关闭，未配置实际身份/授权/秘密，真实浏览器/管理员/提供方/内网验收未进行。内网未安装，SSO/人员/Windows无Docker/系统架构待定。Render后台部署/版本未核验。原SoftwareLifeCycle_17全文检索服务报错，本轮按仓库最新交接继续；不是已经读取其全文。
36/44=82%；七模块100/100演示/100演示/100/89/60/17；七计划100/100/20/33/40/20/0，验收增量全部0；双语提交UI由5/14增至8/14。执行器为云端Linux完整checkout，Codex直接编写并运行本地前端测试；完整后端/真实PG回归由Actions验收。Git CLI没有推送凭据，通过已连接GitHub发布。
下一包实现Test Release/Deployment/Changeover独立默认关闭提交通道、原审计恢复、严格精确回执和冻结控制器，然后接入双语UI；再完成Impact/Acceptance/Resource、真实身份及内网验收、跨会话导入恢复、追加更正撤销、无Docker离线安装与运营迁移，VIN最后。
契约docs/distribution-command-submission.md。


## 2026-10-09 Test Release、Deployment、Changeover 提交基础（Codex）
起点main80772cd6cc2ac36b76f53e3da517ac3f2a7db8bb；完整CI37882684715三任务成功（2071后端/172 PostgreSQL-module cases/no skips，922前端），Cloudflare生产build3d981754-9799-4dfb-a9e8-758d3a67a896/versiond6a8566f-1fe9-4090-82c4-8b5ebb89768b成功，Actions独立deploy跳过，开放PR0。
新增独立默认关闭production-command提交/原审计恢复代理、Test Release/Deployment/Changeover严格正文与目标绑定、精确原回执和ProductionSubmission冻结控制器。Test Release原审计没有request，按原字段/声明/原因校验，HTTP201/200均需原审计；不推断replayed。Deployment原PENDING只表示期望，Changeover原COMPLETED只表示记录，原from/to、声明note及审计occurred_at保留，UTC六位微秒不丢失；不推断测试通过、物理刷写或actual报告。查询只GET原审计，重试保持原ID及原字节，unknown后拒绝仍unknown。
十一类代理/控制器已有（8→11/14，79%），双语UI仍8/14；三类页面按钮下一包接入，其余Impact/Acceptance/Resource代理尚待实现。69页面/API代码0.18.36/schema0020不变，没有后台/schema修改。
新增26传输/解析/原审计/精确回执/时间/冻结互锁及17实际RSA OIDC代理行为回归，43项定向通过；本地完整前端965通过/0fail/0skip、类型检查、Worker构建及中英文禁用认证SSR通过；两条新路由GET405/POST503、private/no-store。首轮旧session测试加载器白名单缺少两个新增模块，加入明确模块后全套通过，业务断言未放宽；最终规范UTC时间范围边界追加校验后，54项定向回归、965项完整前端及构建/禁用认证SSR再次通过。精确head Actions/provider证据另记录。迁移/后端回归由本包Actions核对，不能复用旧main。根目录误调用tsc未运行项目检查，随后在frontend正确运行；不修改依赖锁文件。本地完整checkout的Codex直接编写，Git CLI无推送凭据，使用GitHub连接发布。
公共样例只读，OIDC及全部提交默认关闭；不配置实际身份/权限/秘密，真实浏览器/管理员/提供方/内网验收未进行。内网未安装，SSO/人员/Windows无Docker/CPU架构待定，Render后台版本/部署未核验。仅内存，不支持跨卸载/刷新/会话恢复导入。
36/44=82%；七模块100/100演示/100演示/100/89/60/17，七计划100/100/20/33/40/20/0，验收增量0，代理/控制器覆盖+3。下一包将三类既有准备接入双语确认发送、原审计查询、原请求重试及精确结果，独立productionSubmissionConfigured和唯一当前USER只读投影，不以其他门控覆盖未知原请求；再做Impact/Acceptance/Resource、真实身份与内网验收、跨会话导入恢复、更正撤销、无Docker离线安装与运营迁移，VIN最后。契约docs/production-command-submission.md。
