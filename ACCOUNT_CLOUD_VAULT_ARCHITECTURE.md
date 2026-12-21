# Account, Passkey and Encrypted Cloud Vault Architecture

**Status:** Proposed architecture; not production implementation  
**Scope:** Future multi-device ContextKey accounts and automatic encrypted vault synchronisation  
**Decision owner:** Product owner  
**Last updated:** 2026-12-08

## 1. Product outcome

A returning user should be able to open ContextKey on a supported device, authenticate to the same account, and see the same vault without manually exporting or importing a backup file during ordinary use.

This requires three separate capabilities:

1. **Account identity:** establish which user is signing in.
2. **Vault authorisation:** ensure that account can access only its own encrypted vault.
3. **Cryptographic recovery:** let an authorised new device decrypt the user's vault without giving the server the plaintext or encryption key.

A successful login alone does not solve item 3.

## 2. Terminology and uniqueness

- **Username / handle:** optional user-chosen public identifier. Enforce case-insensitive uniqueness in the database with a unique index on a normalised value. Show a clear "username is already taken" response during registration.
- **Email:** verified account identifier managed by the authentication provider; duplicate registrations must be handled by Auth.
- **Password:** if offered as a fallback, it is a private secret. Different users may use the same password. Never query or disclose whether a password is already used.
- **Passkey:** a WebAuthn public-key credential held by an authenticator or password manager. The user creates it through the platform prompt; it is not a string such as `XYZ123`. The server stores credential metadata/public key, never the private key.

Do not build a custom password table or store plaintext passwords. Use a maintained authentication provider.

## 3. Proposed user journeys

### New account

1. User enters email and optional username.
2. Verify email using a supported authentication flow.
3. Enforce username uniqueness server-side; client-side availability checks are advisory only and must not be treated as a reservation.
4. User creates the first vault on their device.
5. Generate a cryptographically random vault data-encryption key (DEK) on the client.
6. Encrypt vault contents locally before any network request.
7. Establish a recovery method for the DEK before enabling cloud sync.
8. Upload only the encrypted vault envelope after the user has reviewed and accepted cloud sync.
9. Offer passkey registration after the account is confirmed, where supported.

### Returning account on an existing device

1. User signs in with a registered passkey (or verified fallback method).
2. Fetch only that account's encrypted vault envelope.
3. Unlock locally using a device-held wrapped key or supported recovery method.
4. Decrypt in the browser; never send the DEK or plaintext vault to the server.
5. Reconcile local and remote revisions without silently overwriting either copy.

### Returning account on a new device

1. User signs in to the same account.
2. Fetch the encrypted vault envelope.
3. Recover or unwrap the DEK using an explicit, previously enrolled recovery mechanism.
4. Decrypt locally and verify the vault before marking the device ready.
5. No manual vault-file download/upload is required for normal sync.

**Important:** a passkey authenticates an account. It is not automatically an encryption key and does not automatically make the old device's private key available on a new device. Passkey-only recovery must not be promised unless a tested key-recovery design supports it.

## 4. Encryption and recovery requirements

### Data encryption

- Generate a random 256-bit DEK in the browser using Web Crypto.
- Encrypt the vault client-side with AES-256-GCM and a fresh 96-bit nonce for every encryption.
- Authenticate immutable envelope metadata as AES-GCM Additional Authenticated Data (AAD), including format version, vault ID, and algorithm identifiers.
- Use a versioned envelope format. Do not silently reinterpret or downgrade old envelopes.
- Store only ciphertext, nonce, salt/wrapped-key material, and non-secret metadata on the server.
- Never place plaintext entries, context packs, passphrases, DEKs, recovery secrets, or provider API keys in logs, analytics, crash reports, or server functions.

The existing MVP derives its AES key directly from a user passphrase and currently has no AAD. Do not silently change that format. A future migration must decrypt the existing local vault, validate it, encrypt it into the new version, verify the new ciphertext by decrypting it locally, and preserve the old encrypted record until the user explicitly confirms success.

### Recovery decision

Passkey authentication and key recovery must be designed and tested independently.

Candidate approaches:
- **User-held recovery secret:** generate a high-entropy recovery key/phrase, derive a wrapping key with a standard KDF, and use it to wrap the DEK. Display it once with clear recovery warnings. This does not require a file, but the user must preserve the secret and enter it on a new device when needed.
- **WebAuthn PRF-based wrapping:** investigate deriving wrapping material from a passkey PRF extension. This may provide a smoother passkey-based device recovery experience, but browser/authenticator support and provider SDK support must be verified. Do not assume ordinary passkey sign-in exposes the PRF output.
- **Additional trusted-device recovery:** consider later, with explicit device approval, short-lived transfer authorisation, revocation, and replay protection.

Do not implement server-side plaintext key escrow as a shortcut. Do not claim that account login alone recovers encrypted data until cross-device cryptographic recovery has passed real-device tests. Recovery secrets must never be stored in plaintext in the account database.

## 5. Backend and access-control model

Supabase is a candidate backend because it provides managed Auth, Postgres, Storage and Row Level Security. No ContextKey Supabase project currently exists; do not reuse the Counter or JARVIS-AI projects.

Proposed logical records:
- `profiles`: Auth user ID, normalised username, display name, timestamps. Unique index on normalised username.
- `vaults`: immutable vault ID, owner Auth user ID, envelope version, ciphertext/envelope reference, revision, timestamps.
- `devices` (optional later): user-owned device labels, registration/revocation state and non-secret metadata. Do not store device private keys.
- `sync_events` (optional later): minimal operational audit metadata, never plaintext context or secrets.

Security requirements:
- Enable RLS on every user-owned table.
- Every read/write/delete policy must bind the row owner to the authenticated subject.
- Use private Storage only if object storage is needed; enforce per-user path ownership through Storage RLS. Never use a public bucket for vault data.
- Keep service-role/secret keys on trusted servers only. A browser receives only the publishable/anon key.
- Validate payload size, envelope structure, revision and rate limits server-side.
- Use atomic compare-and-swap revision updates or an equivalent transaction. Reject stale writes; do not use last-write-wins for vault snapshots.
- Handle concurrent devices by preserving both versions and presenting a conflict-resolution flow. Never silently discard the only copy.
- Provide account deletion and vault deletion semantics only after an explicit confirmation and a tested retention/deletion policy.

## 6. Authentication choice and passkey constraints

Supabase Auth is a candidate, not yet an approved production dependency.

As of this document's review, Supabase's official passkey guide labels passkey support **experimental**. It states that passkey registration requires an existing, confirmed, non-anonymous account, and that the WebAuthn relying-party ID is cryptographically bound to the credential. Changing the RP ID invalidates existing passkeys.

Therefore:
- First prove stable account creation and verified email recovery.
- Treat passkeys as an optional sign-in method until a compatibility spike and production-stability review pass.
- Keep a tested recovery/sign-in fallback; never make a single passkey the only way into an account.
- Select and control the canonical production domain before passkey enrolment. Preview URLs and GitHub Pages must not be treated as interchangeable relying-party domains.
- Test Chrome on Android, desktop Chrome, Safari/iOS if supported, credential sync, passkey removal, lost-device recovery, and account recovery.
- If Supabase's experimental passkey API is unsuitable, evaluate a maintained WebAuthn implementation or another provider. Do not hand-roll WebAuthn challenge verification.

Official reference: https://supabase.com/docs/guides/auth/passkeys

## 7. Sync protocol and conflict safety

- Treat each vault upload as a complete encrypted snapshot with a monotonically increasing server revision.
- Client sends its expected base revision. Server accepts the update only if it still matches; otherwise return a conflict.
- Download the current ciphertext and let the client decrypt and compare. Never merge ciphertext as if it were plaintext.
- A merge happens only after local decryption, schema validation and user-visible conflict review. Re-encrypt the merged result with a fresh nonce.
- Use idempotency keys for retryable writes.
- Do not let offline stale tabs overwrite a newer remote revision.
- Keep an encrypted local cache for offline use. Sync state must be visible and distinguish "saved on this device" from "synced to account".
- A failed sync must never delete the local vault.

## 8. Existing-user migration

Current users have a local encrypted vault scoped to the exact browser origin. There is no account identity or server copy.

Migration must be opt-in and additive:
1. User signs in or creates an account.
2. App detects a local vault without reading or exporting its plaintext to a server.
3. Explain exactly what cloud sync means and request explicit consent.
4. User unlocks the existing vault locally.
5. Client converts it to the new versioned envelope and verifies a decrypt round-trip locally.
6. Upload ciphertext only, using a create-if-absent or revision-checked operation.
7. Read the uploaded ciphertext back and verify it locally.
8. Mark migration complete only after verification.
9. Keep the original local encrypted vault untouched until the user independently confirms the account vault is correct.

If an account already has a remote vault, do not replace it. Offer a conflict review or an explicit merge workflow. Never infer that two vaults are the same because their passphrases match.

## 9. Privacy, abuse and operational controls

- Rate-limit sign-up, sign-in, username checks, recovery and sync endpoints.
- Avoid username/email enumeration where possible; do not expose whether an email is registered to unauthenticated callers.
- Username availability responses may reveal handle occupancy; minimise returned information and rate-limit the endpoint.
- Use email verification, session expiry/refresh controls, passkey revocation, and user-visible session/device management.
- Apply CSP updates deliberately when adding the Supabase API origin; do not broadly allow arbitrary network origins.
- Document the new data flows accurately. The existing "no server database/no uploads" privacy statements become false once cloud sync ships.
- Establish a retention and account deletion policy before launch.
- Test backups, restore, lost-device, account deletion, revoked credentials, network interruption, duplicate usernames, cross-account access, RLS bypass attempts, stale writes, and malformed ciphertext.

## 10. Phased delivery and release gates

### Phase 0 — decisions and feasibility (current)
- Select canonical custom domain and hosting origin.
- Select Supabase organisation/project and verify cost/region.
- Test passkey support and recovery options on real devices.
- Finalise the envelope v2 and recovery threat model.
- Review the migration and account-deletion policy.

### Phase 1 — isolated backend foundation
- Create a dedicated ContextKey backend project.
- Configure verified email auth and least-privilege RLS.
- Add username uniqueness and automated concurrency tests.
- Add encrypted-envelope storage and revision-checked writes.
- No production vault migration yet.

### Phase 2 — authentication and encrypted sync
- Implement registration, verified sign-in, passkey enrolment, fallback recovery and device/session management.
- Implement local encryption, encrypted upload/download and sync conflict handling.
- Add automated isolation tests proving account A cannot read or mutate account B's vault.
- Test that backend/database/storage/logs never contain plaintext entries or keys.

### Phase 3 — controlled rollout
- Release behind an explicit opt-in feature flag.
- Test with synthetic data first, then a small invited group using non-sensitive data.
- Measure sync failures, conflict frequency, recovery success and data-loss incidents.
- Only then offer migration to existing users.

### Non-negotiable release gates
- No plaintext vault data or encryption keys reach the backend.
- RLS and cross-account isolation tests pass.
- New-device recovery works on actual supported devices.
- Offline edits and simultaneous-device conflicts never silently lose data.
- Existing local vault remains intact if migration or sync fails.
- Privacy policy, terms, CSP, deployment configuration and support/recovery instructions are updated.
- No public launch claim of "passkey-only recovery" unless proven end-to-end.

## 11. Explicit non-goals

- No globally unique passwords.
- No storage of plaintext passwords or vault keys.
- No silent upload of an existing local vault.
- No automatic migration or overwrite.
- No plaintext server-side AI processing as part of account sync.
- No reuse of another app's Supabase project.
- No production deployment or passkey enrolment before the canonical domain and recovery model are settled.
