# ContextKey Product and Engineering Roadmap

**Status:** Planning document; no application behavior is changed by this file.  
**Baseline:** `main` at `e5c2ef66043b24999dc90a167da0ea7e8f23eb3b` (2026-12-18 review).  
**Related proposals:** [PR #29](https://github.com/ansh71845/contextkey/pull/29), [PR #30](https://github.com/ansh71845/contextkey/pull/30), [PR #31](https://github.com/ansh71845/contextkey/pull/31).

## 1. Product direction

ContextKey should become a **user-controlled context compiler**, not merely a notes vault and not another chatbot.

The product loop is:

1. Keep useful context in a private, encrypted vault.
2. Define the task the context is intended to support.
3. Find relevant candidate entries with understandable reasons.
4. Explicitly approve what is included.
5. Review the exact output and hand it to the destination app.
6. Keep the source vault under the user's control.

The differentiator is the controlled transformation from stored context to a task-specific, reviewable brief. Automatic inclusion, opaque AI selection, or sending private vault contents to a server would undermine that proposition.

## 2. Current baseline and boundaries

The current MVP is local-first. Vault content is encrypted in browser storage for one exact site origin. There is no account system, cloud sync, server database, or provider-native ChatGPT/Claude/Manus integration.

The Android share action uses the operating system's Web Share API. It hands off the reviewed context-pack preview; it is not an MCP connection or a guaranteed direct integration with a particular assistant.

The MVP is experimental and has not been professionally security-audited. Use non-sensitive sample information while testing. Do not describe it as a secure, audited, or production-grade vault.

## 3. Work already proposed

| Proposal | Scope | Current status | Decision boundary |
|---|---|---|---|
| [PR #30](https://github.com/ansh71845/contextkey/pull/30) | Make the existing encrypted-backup restore path discoverable to first-time users; explain same-origin storage and passphrase limitations. | Open, mergeable, not merged at review time. | Does not add online accounts or automatic cross-device sync. |
| [PR #29](https://github.com/ansh71845/contextkey/pull/29) | Task objective in context briefs, larger entries, and a total local-vault payload ceiling. | Open, mergeable, not merged at review time. | Deterministic brief generation only; not semantic retrieval or AI summarisation. |
| [PR #31](https://github.com/ansh71845/contextkey/pull/31) | Proposed account, passkey and encrypted cloud-vault architecture. | Open draft, not merged at review time. | Architecture proposal only; not implementation approval. |

These proposals are independent pull requests against the same main baseline. Do not assume that one has been merged because another is ready. Re-check base/head status and run integration tests against the combined result after any authorised merges.

## 4. Recommended sequence

### Phase 0 — Establish a reliable baseline

**Goal:** Preserve the working local-first MVP while changes are reviewed.

- Keep main deployable and protected by pull-request review.
- Require quality and security workflows to pass on the exact PR head.
- Keep live Vercel response-header checks in the security workflow.
- Confirm that the preview deployment corresponds to the exact commit under review.
- Do not inspect user vault contents or use real personal data in test fixtures.
- Do not clear browser storage or perform destructive vault migrations during routine testing.

**Exit criteria:** CI is green on the exact commit, preview is ready, and the changed behavior has a reproducible browser test.

### Phase 1 — Finish the local-first usability and context workflow

**Recommended order:**

1. **Returning-user restore UX (PR #30).** Verify the first-run restore entry point, same-origin unlock flow, invalid backup handling, and confirmation before replacing an existing vault.
2. **Task-aware briefs and long entries (PR #29).** Verify task objective placement, explicit selection, the per-entry limit, total 1.2 MB UTF-8 vault ceiling, import boundaries, and storage-quota failure behavior.
3. **Combined regression pass.** Once both changes are authorised and integrated, test create, reload, unlock, backup, restore, import, export, share-sheet handoff, and quota/error paths together.

Do not describe the restore action as a traditional account login. It still requires the encrypted backup and original passphrase when moving between origins or devices.

**Exit criteria:** The user can reliably create and unlock a same-origin vault, discover the encrypted restore path on a new origin, build a task-specific brief, and hand off only explicitly selected share-ready entries.

### Phase 2 — Make context selection meaningfully more useful

Build this phase on top of the stable local-first flow. Prefer explainable, deterministic behavior before adding AI.

Candidate increments:

- **Explainable suggestions:** show why an entry is suggested (for example, matching task tags or an explicitly selected category); never silently include it.
- **Freshness signals:** show when an entry was last updated and let the user flag information as stale. Do not infer that old information is false.
- **Conflict and duplication review:** detect likely duplicate or conflicting entries and show the evidence; let the user decide what to retain.
- **Brief quality controls:** show included-entry provenance, total size, and warnings for missing or potentially outdated context.
- **Reusable task templates:** let users save task objectives and selection rules locally, with explicit review before each export.

Avoid claiming semantic understanding, correctness, or AI-powered retrieval unless a separately scoped implementation and evaluation demonstrate it.

**Exit criteria:** Suggestions are explainable, opt-in, reversible, and covered by tests proving that private or unselected entries never enter an exported pack.

### Phase 3 — Resolve the cloud-vault design before implementation

PR #31 is a starting architecture note, not a complete implementation specification. Resolve the following design blockers in writing before creating a backend:

1. **DEK recovery envelope:** define the exact versioned key-wrapping format, KDF and parameters, salt/nonce handling, authenticated metadata, validation, and failure behavior.
2. **Key rotation:** define what happens when a recovery secret or credential is replaced or compromised, including when re-wrapping is sufficient and when vault data must be re-encrypted.
3. **Rollback detection:** compare-and-swap revisions prevent stale writes, but specify how a client detects replay of an older valid server ciphertext and what trusted state anchors the newest revision.
4. **Recovery loss:** define the honest outcome if the user loses both the passkey and every recovery method. Account authentication must never bypass encryption.
5. **Envelope binding:** authenticate immutable account and vault identifiers to prevent ciphertext substitution between accounts or vaults.
6. **Username normalization:** define Unicode normalization, case handling, reserved names, and race-safe uniqueness enforcement.
7. **Threat model and abuse controls:** document account takeover, malicious clients, server compromise, denial of service, metadata leakage, rate limits, device revocation, and deletion semantics.
8. **Real-device compatibility:** verify passkey and any PRF-based recovery behavior on supported Android browsers and authenticators. Do not assume a passkey automatically makes encryption keys available on another device.

**Gate:** No cloud implementation begins until the recovery, rollback, and account-loss decisions are reviewed and testable.

### Phase 4 — Backend implementation, only after the design gate

If a backend is later approved and an authorised account owner can manage its terms and billing:

- Choose and control one canonical production domain before passkey enrolment.
- Select the authentication and storage provider only after a compatibility and threat-model review.
- Enforce per-user access control on every database and object-storage operation.
- Upload ciphertext only; keep plaintext, DEKs, passphrases, and recovery secrets out of server logs and telemetry.
- Use atomic revision checks and preserve both sides of sync conflicts.
- Make cloud sync a clear opt-in migration. Preserve the original local vault until remote ciphertext is downloaded, authenticated, decrypted, and verified on the client.
- Provide device/session revocation and explicit account/vault deletion behavior.
- Test account recovery, lost-device recovery, concurrent edits, stale snapshots, rollback attempts, account isolation, and migration interruption.

A successful sign-in is not proof that the user's vault can be decrypted. Cross-device recovery must pass real-device tests before it is advertised.

## 5. Non-negotiable product and security rules

- Private by default; no entry is exported unless the user explicitly approves it.
- Preview the exact output before share, copy, or download.
- Never send the whole vault to an assistant or backend as a shortcut.
- Never silently overwrite a vault, discard a sync conflict, or downgrade an encryption envelope.
- No custom password storage or plaintext key escrow.
- No fake metrics, fake reviews, placeholder controls, or claims of integrations that have not been tested.
- Keep the interface mobile-first, accessible, and visually restrained.
- Keep privacy and security claims aligned with the actual implementation and tests.
- No destructive production or user-data action without explicit user confirmation.

## 6. Release gates

A release is not ready merely because the page loads. Require:

- CI quality and security workflows green on the exact release commit.
- Browser tests for normal, failure, boundary, and recovery paths.
- Live deployment verification for response security headers.
- Preview or production deployment tied to the reviewed commit.
- Mobile layout and keyboard/accessibility checks.
- No exposed API keys, credentials, plaintext vault data, or sensitive logs.
- No broken links, inert buttons, misleading success messages, or unhandled import/export errors.
- README and privacy wording updated to match shipped behavior.
- A rollback plan that does not require deleting or rewriting the user's local vault.

## 7. Immediate next actions

1. Keep PRs #29 and #30 separate; review and merge only with explicit authorisation.
2. Keep PR #31 in draft while the cryptographic design blockers are unresolved.
3. After any approved merges, run the combined regression suite and verify the resulting deployment.
4. Only then scope Phase 2 as small, testable pull requests.

## 8. Explicitly out of scope for this roadmap

- A chatbot or general-purpose AI assistant inside ContextKey.
- Direct provider-native ChatGPT, Claude, or Manus APIs/MCP without a separately designed and secured integration.
- Automatic cloud upload of the existing local vault.
- Passkey-only recovery promises.
- Server-side access to plaintext context.
- Claims of professional security certification or audit.

---

**Decision rule:** Prefer a smaller local-first feature that can be tested and explained over a cloud feature whose key recovery, rollback behavior, or data ownership remains ambiguous.
