# Phase 3 M4 Integration & Functional Acceptance Report

**Decision: GO for Phase 3 M4 functional acceptance.**

Accepted candidate code commit: **`8c0966c`** on branch `phase3/m4-integration` (worktree `/private/tmp/proofui-phase3-m4-integration`).  
Accepted integration baseline: **`08e4d0d`** (`semester2/integration`).

## Integrated Commits

| Role | Branch / Commit | Summary |
| --- | --- | --- |
| Integration baseline | `semester2/integration` (`08e4d0d`) | Accepted Phase 3 M2/M3.2 release baseline |
| M4 contract | `76335a7` | [M4 policy API & owner auth contract](m4-policy-api-contract.md) |
| M4 backend | `phase3/m4-policy-backend` (`54cd9e3`) | Local owner-session auth, default-off write gate, atomic policy store, explicit-version evaluator ([handoff](m4-policy-backend-handoff.md)) |
| M4 frontend MVP | `phase3/m4-policy-dashboard` (`fe446ae`) | `/intent` owner session bar, native `Standardize` & `Scoped Exception` dialogs, separated Observed / Inferred / Approved evaluation layers, policy version history |
| Integration merge | `phase3/m4-integration` (`06102d1`) | Clean `--no-ff` merge of `fe446ae` onto `54cd9e3` (zero conflicts) |
| Eligibility parity | `phase3/m4-integration` (`8c0966c`) | Frontend `policy.ts` aligned with backend `policy-store.ts` (`ctaRole === 'primary_cta'`, non-empty `stateFingerprint`, distinct pair routes, matching pair `stateFingerprint`) |

## Default-Off Write Gate Confirmation

`PROOFUI_INTENT_POLICY_WRITES_ENABLED` remains unset/disabled by default. In default configuration, `GET /api/intent/owner-session` returns `{ writesEnabled: false, browserApprovalAvailable: false, session: null }`, direct `POST /api/projects/{projectId}/intent/policy-decisions` returns `403 policy_writes_disabled` without creating or mutating policy storage, and the dashboard keeps read-only evidence inspection, policy history, and explicit-version evaluations usable.

## Focused Verification Evidence

No full-repo regression suite was re-run for this focused acceptance. All checks below executed on `phase3/m4-integration` (`8c0966c`).

| Check | Result |
| --- | --- |
| `npm run typecheck` | Exit 0 |
| `npm run lint` | Exit 0 (0 new warnings; 4 inherited warnings plus existing `next lint` deprecation) |
| `NEXT_TELEMETRY_DISABLED=1 npm run build` | Exit 0 (24/24 pages, including `/api/intent/owner-session` and `/intent` 23.6 kB) |
| Focused serial Vitest (`src/lib/project/intent/__tests__/`, `src/lib/intent-dashboard/__tests__/`) | 9/9 files, 67 passed \| 2 skipped (skipped pending `PROOFUI_FROZEN_FIXTURE_DIR`) |
| Previously skipped frozen-fixture API tests (`api.test.ts` with `PROOFUI_FROZEN_FIXTURE_DIR=/Users/mysteriouz/Projects/proof-ui-audit/artifacts/fixtures/ecommerce-bench-v1`) | **12/12 passed, 0 skipped** (3.63 s); included `checks the whole locked benchmark revision before pair admission` (67 ms) and `evaluates real frozen agreement independently from the selected owner-approved target` (1,705 ms). Frozen fixture SHA-256 digests were byte-identical before and after. |
| Isolated Playwright (`tests/intent-dashboard.spec.ts`) | **15/15 passed** (11 M3/M3.1/M3.2 + 4 M4 specs; logs: `/private/var/folders/7b/kg8n1b8x6plb46knn6n7sxc80000gn/T/proofui-controlled-Ua6E99`) |

## Live Zero-Mock Integration & Security Checks

Executed against the production build in `/private/tmp/proofui-phase3-m4-integration` on literal `127.0.0.1` loopback using disposable copies of accepted M1.2 evidence (`/private/tmp/proofui-m12-evidence.N7HeIX/after`):

1. **Write gate OFF (default env):**
   - `GET /api/intent/owner-session` returned `200 { writesEnabled: false, browserApprovalAvailable: false, session: null }`.
   - Dashboard rendered `Policy writes disabled.`, real `#9E3F1C` tokens, decoded PNGs (`brokenImgs: 0`), zero mutations, and zero console/page errors.
   - Direct `POST /api/projects/.../intent/policy-decisions` returned `403 policy_writes_disabled`; `latestVersion` stayed `0`.
2. **Write gate ON (`PROOFUI_INTENT_POLICY_WRITES_ENABLED=1`, separate random 64-hex `PROOFUI_INTENT_OWNER_SECRET` and `PROOFUI_INTENT_AUTH_TOKEN`):**
   - Invalid credential returned `401 unauthorized` and cleared input immediately.
   - Valid sign-in returned `200`, minted `proofui_intent_owner` cookie (`HttpOnly`, `Secure`, `SameSite=Strict`), and leaked zero secrets/tokens into HTML, URL, `localStorage`, `sessionStorage`, or `Authorization` headers on browser `POST`s.
   - Browser approvals persisted end-to-end: `v1` standardize `#9E3F1C` → `201` (`Conforms`, preserved across reload), `v2` standardize `#7B3F00` → `201` (`Policy Violation` while observed stayed `Observed Match`), `v3` scoped exception mobile Checkout `#9E3F1C` → `201` (`approved_exception`).
   - Historical version switching (`Evaluate v1` → `Conforms`; `None` → observed-only) worked accurately.
   - Concurrent CLI bearer `v4` (`node:http`, no `sec-fetch-*` headers) followed by open browser submit returned `409 conflict` (`v3` vs `v4`), preserved dialog with conflict alert, auto-refreshed history to `v4`, and explicit resubmit succeeded as `v5` (`201`).
   - Bearer request carrying `Sec-Fetch-Mode: cors` was rejected with `403 policy_origin_mismatch`.
   - Sign-out (`DELETE /api/intent/owner-session` → `204`) cleared browser session; subsequent unauthenticated browser `POST` returned `401`.
   - Server restart invalidated the process-local session (`session: null`) while preserving all 5 published policy versions (`authModes: ['owner_session', 'owner_session', 'owner_session', 'token_authenticated', 'owner_session']`).
   - Byte-for-byte immutability confirmed: 6 frozen fixture files, 1 project JSON file, and 12 capture receipt/PNG files were unchanged.
3. **Targeted cross-origin policy mutation check (carrying valid owner session cookie + valid `standardize` payload):**

| Vector | Response | Policy storage after request |
| --- | --- | --- |
| `Origin: https://evil.example`, `Sec-Fetch-Site: cross-site` | `403 policy_origin_mismatch` | Unchanged (`latestVersion: 0`, no `policy/` directory) |
| `Origin: http://127.0.0.1:59999`, `Sec-Fetch-Site: same-site` | `403 policy_origin_mismatch` | Unchanged (`latestVersion: 0`, no `policy/` directory) |
| Missing `Origin`, `Sec-Fetch-Site: cross-site` | `403 policy_origin_mismatch` | Unchanged (`latestVersion: 0`, no `policy/` directory) |
| `Host: localhost:<port>`, `Origin: http://127.0.0.1:<port>`, `Sec-Fetch-Site: same-origin` | `403 policy_origin_mismatch` | Unchanged (`latestVersion: 0`, no `policy/` directory) |
| Control: matching `Host`, `Origin`, `Sec-Fetch-Site: same-origin` | `201 Created` (`policyVersion: 1`, `authMode: owner_session`) | `policy/index.json` and `policy/versions/` created |

## Documented Non-Blocking Limitations

- **UX layout & refinement:** M3.1 section order is preserved (`Observed Design Tokens` → `Cross-Page CTA Comparison` → `Candidate Design Intent` → `Slot & Screenshot Evidence` → `Approved Policy`), `Technical details` in `ScreenshotInspectorDialog` remain expanded, policy history scrolls internally inside `.tableWrap` on narrow mobile widths (zero document overflow), and target color uses a hex text input with preview swatch (no native color picker).
- **Local single-owner deployment model:** Sessions are process-local, expire after 30 minutes or on restart, and are replaced by a new sign-in. Operator provisions/rotates `PROOFUI_INTENT_OWNER_SECRET` locally; loopback cookie scope spans ports on `127.0.0.1` (trusted local workspace assumption). Public/multi-tenant/multi-reviewer deployment is outside M4 scope.
- **Policy scope & history:** MVP covers one active Cart/Checkout primary CTA `background-color` rule per project version on the locked revision (`constraintsOptimization: false`). Full policy history is returned unpaginated; a filesystem failure after publication should be reconciled by rereading history.
- **Release scope note:** This acceptance covers M4 functional integration without re-running the full repository regression suite. No remote push performed; M5 is not started.
