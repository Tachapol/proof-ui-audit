# Phase 3 M4 owner approval API

M4 lets the local designer approve a Cart and Checkout primary CTA background target and an exception for one observed slot. The observed layer still contains the original evidence. Inferred candidates remain advisory. Approval and comparison leave source HTML, CSS, capture receipts, and PNGs untouched. `constraintsOptimization` remains `false`.

This contract supersedes the policy write and approved-evaluation rules in the [M2 contract](m2-intent-api-contract.md). Capture, artifact delivery, and read-only observed behavior retain their M2 contracts.

## Local owner session

Run one Node.js server on a loopback interface with a private data directory. The browser origin must be exactly the value of server-only `PROOFUI_INTENT_OWNER_ORIGIN`, for example `http://127.0.0.1:3123`. Use the literal IPv4 loopback host `127.0.0.1` with an explicit port. The operator generates a separate random 32-byte owner credential as 64 lowercase hex characters and sets it in `PROOFUI_INTENT_OWNER_SECRET`. Never reuse `PROOFUI_INTENT_AUTH_TOKEN` as the owner credential. The feature is off unless `PROOFUI_INTENT_POLICY_WRITES_ENABLED=1`. Authorization is required when the feature is on. Approval identity comes from server-only `PROOFUI_INTENT_REVIEWER_ID`, which defaults to `local-designer`.

| Method and path | Request and successful response |
| --- | --- |
| `GET /api/intent/owner-session` | `200` with `{ writesEnabled, browserApprovalAvailable, session }`. The first two fields are booleans. `session` is `null` or `{ reviewerId, expiresAt }`, where `expiresAt` is an ISO UTC timestamp. |
| `POST /api/intent/owner-session` | Same-origin JSON `{ "ownerSecret": "<operator-entered credential>" }`. `200` with the same status shape and a new cookie. A successful sign-in replaces the previous session. |
| `DELETE /api/intent/owner-session` | Same-origin request with no body. Clears the client cookie, revokes the supplied session if valid, and returns `204`. |

The session cookie is opaque, host-only, `HttpOnly`, `Secure`, `SameSite=Strict`, scoped to `/api`, and valid for 30 minutes. Use Chromium’s trusted loopback origin for local HTTP. Sessions live in the server process and expire on restart. Minting a session and browser policy POSTs require both `Host` and `Origin` to match the configured origin. Supplied browser `Sec-Fetch-Site` must be `same-origin` for mutations. The endpoints do not enable CORS. Login and policy POSTs require `Content-Type: application/json`.

The existing server-side bearer credential remains available for local command-line policy clients. A bearer request must have no browser origin, browser fetch metadata, or cookie and must provide a configured valid token. Browser requests use the owner session. The browser must never receive the bearer token or put either credential in persistent storage. The owner credential should be entered manually for sign-in and cleared from UI state immediately after submission. Approval responses expose the reviewer label and timestamps.

## Create a policy version

Use `POST /api/projects/{projectId}/intent/policy-decisions`. The request body is strict JSON with the fields below. Use the current `latestVersion` for `expectedPriorVersion`, or `0` for the first approval. The server rejects client-provided identity, decision IDs, versions, timestamps, and other extra fields.

Both actions require exactly one `applicableRevisionIds` entry, the project’s current locked revision, and exactly one `evidenceRefs` entry `{ revisionId, captureSetId, observationIds }`. The evidence revision must match the selected revision. Every referenced observation must be verified primary CTA evidence from that capture set, with an intact screenshot, normalized fill, and the reviewed Cart link or Checkout button mapping. Scope IDs, element keys, roles, states, and viewports must be copied from that evidence. Colors use uppercase `#RRGGBB`. Rationale is trimmed and must be 3–2,000 characters.

### Standardize

| Field | Value |
| --- | --- |
| `action` | `"standardize"` |
| `cohort`, `property` | `"checkout_progression"`, `"background-color"` |
| `targetColor` | Explicit designer-selected color. It may differ from the measured color. |
| `scope` | `{ pageIds, elementKeys, browserRoles, stateIds, viewports }`, each an explicit non-empty array. Use the distinct values from the referenced observations. |
| Evidence | Both Cart and Checkout from the same capture set at each included viewport, with the same verified state. Select one or both supported viewports. |

Success is `201 Created` with a `Location` pointing to the new version and the complete policy version as JSON. The result has `status: "approved"`, a rule containing the target and scope, and `exceptions: []`. A new standardization replaces the active target for its revision and starts a fresh exception list. Existing versions retain their original approvals.

### Approve a scoped exception

| Field | Value |
| --- | --- |
| `action` | `"approve_scoped_exception"` |
| `ruleId` | ID of the rule in `expectedPriorVersion`, which must be the current approved version |
| `allowedColor` | Exact measured normalized color of the supported slot. Must differ from the rule’s target. |
| `scope` | `{ pageId, elementKey, browserRole, stateId, viewport }`, each an exact value copied from the referenced observation. `viewport` includes `width`, `height`, and `deviceScaleFactor`. |
| Evidence | Exactly one observation and every scope dimension must match it. The exception must be within the approved rule’s scope and must not overlap an existing exception. |

Success is `201 Created` with a `Location` and the complete new approved policy version. The original rule is carried forward along with existing exceptions and the new exception. An exception’s `policyVersion` identifies its introduction; it still applies to later selected versions that carry it. Historical versions created before that approval do not see it.

## History, provenance, and evaluation

- `GET /api/projects/{projectId}/intent/policy-decisions` returns `{ contractVersion, projectId, latestVersion, constraintsOptimization: false, versions }` with versions in ascending order.
- `GET /api/projects/{projectId}/intent/policy-decisions/{policyVersion}` returns that exact published record, or `404` if absent.
- Version responses reuse the M2 shape. `decisionId`, `policyVersion`, `priorPolicyVersion`, `decidedBy`, `decidedAt`, the rule or exception’s `approvedBy` and `approvedAt`, and `authMode` are assigned on the server. New `authMode` values are `owner_session` for browser approvals and `token_authenticated` for CLI approvals. Legacy records remain readable. The two M4 approval actions are the supported mutations.
- `GET /api/projects/{projectId}/intent/evaluations?revisionId=…&captureSetId=…&policyVersion=N` selects exactly the published version requested. Omit `policyVersion` for observed and advisory evaluation. No implicit latest-version evaluation runs.
- When the revision or viewport is outside the selected policy, the approved layer reports `applicable: false`, `outcome: null`, and `inapplicabilityReason: "revision_not_applicable"` or `"scope_not_applicable"`. The effective outcome remains observed. Missing or invalid evidence in a covered comparison remains `not_evaluated`. Equal measured colors may jointly conform to or violate an approved target.
- History publication is atomic in the supported single-server deployment. If a client loses the response or receives a server error, reload history before submitting again. A version record that was staged but never published is not readable through the API.

## Error responses

All responses use `Cache-Control: no-store`. JSON errors use the existing `{ error: { code, message, ...details } }` envelope and contain no credentials or local paths.

| Status and code | Condition |
| --- | --- |
| `400 invalid_request` | Invalid JSON or action, extra fields, wildcard scope, stale or mismatched revision/evidence scope, unverified observation, or incompatible allowed color |
| `401 unauthorized` | Missing, expired, or invalid session or credentials |
| `403 policy_writes_disabled` | Gate is off. Checked before authentication, parsing, and policy storage. |
| `403 policy_origin_mismatch` | Browser request lacks the exact origin and host or carries inconsistent browser fetch metadata |
| `404 not_found` | Unknown project, capture, observation, or published policy version |
| `409 conflict` | Version conflict, missing or different current rule, or overlapping exception. Version conflicts include `currentPolicyVersion` and `expectedPriorVersion`. |
| `413 payload_too_large` | Policy JSON exceeds 64 KiB or sign-in JSON exceeds 1 KiB |
| `422 artifact_integrity_mismatch` or `capture_identity_mismatch` | Referenced artifact is invalid, ownership does not match, or stored policy is corrupt |
| `503 policy_auth_unavailable` | Browser sign-in or approval is requested while owner origin or credential configuration is invalid |

## Dashboard handoff

Keep explicit project, revision, capture set, and policy version identifiers through reload and after approval. Use same-origin requests and let the browser manage the cookie. The session response controls availability and sign-in UI. When the gate or owner session is unavailable, keep the read experience usable. On `401`, require sign-in before resubmitting. On `409`, refresh history and require a new explicit approval. After `201`, the dashboard may explicitly select the returned version and refetch evaluation for the same capture. Render measured colors, advisory findings, rule compliance, and exceptions as distinct layers. Display approval identity and time from policy history.

The MVP assumes one trusted local workspace and one server process. Public deployment, multiple servers sharing policy storage, and organization identity are outside this contract.
