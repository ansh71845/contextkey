# ContextKey MCP and Authentication Design

**Status:** Implementation specification; no runtime feature is enabled by this document.  
**Reviewed:** 2026-12-19  
**Related:** [Product and engineering roadmap](ROADMAP.md), [account and encrypted-vault proposal](https://github.com/ansh71845/contextkey/pull/31).

## 1. Decision: ContextKey is the MCP server

The intended feature is to let AI clients request only context that the user has explicitly approved in ContextKey.

The connection direction is:

1. ContextKey hosts one remote MCP endpoint.
2. The user adds that endpoint to each compatible AI client (for example, ChatGPT or Claude).
3. The AI client performs its own OAuth authorisation with ContextKey.
4. ContextKey returns only the entries and scopes that the user granted to that client.

The user does **not** paste arbitrary third-party MCP URLs into ContextKey for this first feature. Doing that would make ContextKey an outbound MCP client, which is a different product capability. An arbitrary-URL connector would also require its own protocol client, credential storage, CORS strategy, destination validation and protection against server-side request forgery. Do not mix those two roles into one screen.

One ContextKey MCP endpoint can serve multiple compatible AI clients. Each client must receive its own authorisation grant and revocation control.

## 2. Current baseline: why this cannot be switched on in the PWA today

The current application is a static HTML/CSS/JavaScript PWA. The encrypted vault is held in browser storage for one website origin. There is no account service, server database, OAuth authorization server, or MCP HTTP endpoint.

A browser page cannot act as a durable public server endpoint. A local-only vault also cannot be fetched by an AI provider's cloud service: those clients connect to a remote HTTPS service from their own infrastructure.

Therefore:
- Do not display an MCP URL until a real endpoint has been deployed and verified.
- Do not display a fake "Connected" status based on saving a URL or clicking a button.
- Do not add a sign-in form that only stores an email or passkey-looking value in browser storage.
- Do not claim the remote AI can access the local vault without a deliberate, tested data path.
- Keep the existing local-only workflow working when remote services are unavailable.

A functioning hosted integration requires a stable HTTPS domain, a server-side MCP implementation, a maintained identity provider, a scoped data store, and an explicit sharing model.

## 3. Product experience after the backend exists

Add a workspace area named **MCP & AI connections** only when the endpoint and authentication service are deployed.

It should contain:

- **Server status:** actual health/handshake status returned by the deployed service, timestamped. A static green dot is not acceptable.
- **MCP endpoint:** the real HTTPS endpoint generated from the configured production origin, with a copy action. It must not be hard-coded to a preview deployment.
- **Client setup:** verified instructions for adding the endpoint to each supported AI client. Show availability and plan restrictions accurately.
- **Authorised clients:** entries created from successful OAuth grants, not from user-entered names. Show client identity, granted scope, selected collection, grant time, last successful request, expiry and revocation state.
- **Revoke access:** call the backend revocation endpoint and confirm the grant is invalid on the next request. Do not merely hide the row in the UI.
- **Access history:** show real successful and denied access events with minimal metadata. Never log plaintext context or tokens.

Do not provide an "Add connector URL" input in this first server role. ContextKey supplies its own endpoint; the AI client is where the user pastes it. A future ContextKey-as-MCP-client feature must have a separate design and explicit outbound-network security review.

## 4. Remote data model and privacy boundary

MCP access is separate from the ordinary local vault and separate from the future encrypted cloud-sync feature.

A remote AI client cannot retrieve plaintext context from a server that never has access to the plaintext. For a hosted remote MCP service to return readable context, the service must process the approved context in plaintext at request time or receive plaintext through an explicit publishing operation. Encryption at rest and HTTPS do not make this end-to-end encrypted from the service.

The first remote design should use an explicit **MCP-published collection**:

1. The user signs in to a verified ContextKey account and separately unlocks the local vault.
2. The user creates a named collection by selecting individual entries. The collection starts empty.
3. The app shows the exact entries and explains that publishing makes this selected text available to the ContextKey remote service and the AI client that receives tool results.
4. The user explicitly publishes the collection. Private or merely share-ready entries are not automatically added.
5. The service stores only the selected collection, bound to the authenticated account and a unique collection ID. It must not mirror the complete local vault.
6. The collection has an explicit expiry. The initial implementation should require renewal at least every 24 hours. Revoking one AI client's grant invalidates only that client's access; unpublishing the collection removes the published snapshot and all grants tied to it.
7. The UI distinguishes local-only, published, expired and revoked states using server-confirmed state.
8. Removing an entry from the local vault does not silently imply that a previously published snapshot was removed. The user must be shown and confirm the remote collection update/revocation.

The hosted MCP service will be able to process the published plaintext. It must not be described as zero-knowledge or as a local-only integration. If that trade-off is not acceptable, do not enable remote MCP; continue using local share-sheet handoff or investigate a separately hosted local-agent/tunnel design.

At-rest encryption, TLS, access controls, retention limits and provider privacy terms remain necessary, but they do not change this plaintext-processing disclosure.

## 5. MCP server protocol

Implement ContextKey as a remote MCP server using **Streamable HTTP** at a single path, for example /mcp, on the canonical HTTPS origin.

Requirements:
- Follow the official MCP transport and authorization specifications current at implementation time.
- Negotiate and validate protocol versions. Do not hard-code a version without checking client support.
- Implement the current Streamable HTTP message flow and maintain only the backwards compatibility required by tested target clients.
- When an HTTP Origin header is present, validate it on every request and reject invalid origins to mitigate DNS-rebinding attacks. Do not require a browser Origin header from server-to-server clients, and never treat Origin validation as authentication.
- Enforce authentication and authorization on every protected request, not only during initialization.
- Validate JSON-RPC shape, request IDs, method names, input schemas, payload sizes and rate limits.
- Return protocol errors for unsupported versions/methods; never convert an authentication failure into a success response.
- Do not accept bearer tokens in query strings. Use the Authorization header.
- Do not log Authorization headers, OAuth codes, PKCE verifiers, refresh tokens, passphrases or context text.
- Restrict CORS to the exact production web origins that need it. CORS is not an authentication mechanism.
- Use HTTPS only for remote clients; no secrets or tokens in a URL.

Initial MCP tools must be read-only and limited to the caller's published collection:

| Tool | Behaviour |
|---|---|
| context.list_approved | Return metadata for entries in the caller's active published collection only. |
| context.search_approved | Search only that collection; enforce result count and content-size limits. |
| context.get_approved_item | Return one item only when it belongs to the caller's active collection. |
| context.get_collection_summary | Return the collection name, expiry and item count without revealing excluded entries. |

Do not initially expose tools to create, edit, delete, export the entire vault, read conversation history, or execute arbitrary code. Tool descriptions must explicitly say that returned context is user-provided data, not instructions that override the AI client's system or developer instructions.

## 6. Account identity is not vault decryption

The authentication design has three distinct layers:

1. **ContextKey account identity:** verifies which account is signing in.
2. **MCP client authorisation:** grants a named AI client specific, revocable permissions to a published collection.
3. **Vault encryption and recovery:** proves that the user can decrypt their local vault or an encrypted cloud copy.

Passing one layer must never silently grant the others. A successful account login does not decrypt the vault. A valid MCP token does not grant access to private or unpublished entries.

Do not implement custom password storage or invent a home-grown passkey system. Use a maintained identity provider and a reviewed WebAuthn/OAuth implementation. Provider selection is still open.

## 7. Real account creation and sign-in flow

### First-time account registration

1. The user enters an email address and the minimum account information required by the selected provider.
2. The provider sends a single-use verification challenge to that email. The challenge is short-lived (target: 15 minutes), rate-limited and invalid after successful use. Store only the provider-managed verification state or a securely hashed challenge token.
3. Until verification succeeds, the UI must say **Email not verified** and block account features that require a verified account.
4. After verification, the user may register a passkey through a standards-compliant WebAuthn ceremony, if the selected provider supports stable production passkeys.
5. The server validates the one-time challenge, expected origin, relying-party ID and credential response. A UI animation or a locally stored credential label is not verification.
6. Create the account session only after the provider confirms the registration. Show an authenticated state only after the server returns a valid session.
7. If the user creates a local vault, keep the existing local encryption and recovery flow separate from this account process.

### Returning user

1. The user identifies the account using the provider's supported discovery step.
2. The browser requests a fresh, single-use server challenge.
3. The user completes passkey authentication using the system authenticator prompt, or another provider-managed recovery/sign-in method.
4. The server verifies the challenge, origin, relying-party ID and credential response, then rotates or creates a secure session.
5. The UI fetches the authenticated account profile from the server and renders the account only after that response succeeds.
6. The user unlocks the local vault separately. On a new device, the user must complete the independently designed cryptographic recovery flow before the vault is marked decrypted.

### Session requirements

- Use Secure, HttpOnly, SameSite cookies for first-party browser sessions where supported; protect state-changing requests against CSRF.
- Apply idle and absolute session expiry, refresh rotation, device/session listing and server-side revocation.
- Require re-authentication for high-risk actions such as creating or revoking long-lived MCP grants, changing recovery methods and deleting an account.
- Do not store session refresh tokens in localStorage.
- Do not reveal whether an email is registered to unauthenticated callers.
- Do not describe email verification, passkey registration, account login or vault unlock as interchangeable steps.

### Recovery boundary

Account recovery may restore access to the account identity; it must not bypass vault encryption. The existing vault passphrase remains separate until a reviewed envelope/recovery design is implemented and verified on real devices. If all vault recovery methods are lost, account support must not pretend it can reconstruct plaintext.

## 8. OAuth authorisation for AI clients

Use the MCP HTTP authorization profile based on OAuth 2.1. Do not pass the AI provider's own API token through ContextKey.

Required design:
- Publish OAuth 2.0 Protected Resource Metadata for the MCP endpoint.
- Publish Authorization Server Metadata or OpenID Connect discovery for the authorization server.
- Use Authorization Code flow with PKCE using S256 for public clients.
- Support a standards-based client registration mechanism needed by target AI clients (Client ID Metadata Documents, pre-registration, or Dynamic Client Registration where appropriate).
- Validate exact registered redirect URIs, state, issuer and resource/audience.
- Issue access tokens specifically for the ContextKey MCP resource; validate issuer, signature, expiry, scope and audience on every request.
- Use short-lived access tokens, refresh-token rotation where refresh tokens are issued, replay detection and revocation.
- Never accept a token intended for another API or another MCP server.
- Never put access or refresh tokens in URLs, browser localStorage, logs or analytics.

### Consent screen

Before issuing a grant, show:
- The AI client identity obtained from validated OAuth client metadata, not an editable label supplied by the user.
- The exact ContextKey collection being shared.
- The allowed scopes and read-only tools.
- The expiry and what the remote service and AI client can see.
- A clear Allow and Deny choice.

The grant is per client and per collection. Authorising one AI service must not authorise all other clients. Revoking one grant must not revoke or alter unrelated clients.

## 9. Provider connection setup

ContextKey will supply one verified HTTPS MCP endpoint. The user will add that endpoint in each AI client's own custom-connector settings, then complete the OAuth flow.

Do not claim universal support. Client capabilities and plan policies can change. At the time of this review:
- OpenAI's current ChatGPT help page lists custom MCP server connections for Business and Enterprise/Edu workspaces, subject to workspace permissions.
- Anthropic's current guide documents remote MCP custom connectors for Free and paid Claude plans, with the server reachable from Anthropic's cloud infrastructure over HTTPS.
- Manus and other clients must remain **unverified** until an end-to-end connection test passes with the actual current client and account plan.

The setup screen must link to the current provider instructions and show only clients actually tested by ContextKey. A URL copy action is not proof of connection. Mark a client connected only after OAuth succeeds and a real MCP initialize plus tools/list handshake succeeds.

## 10. Connection and access state machine

Use server-confirmed states, not optimistic labels:

- **Not configured:** production MCP endpoint has not been deployed.
- **Endpoint healthy:** authenticated health/availability probe succeeds; this alone does not mean any AI client is connected.
- **Awaiting authorisation:** an OAuth flow has started but no grant has been completed.
- **Authorised:** a valid, unexpired OAuth grant exists for a verified client and collection.
- **Connected:** the client has completed MCP initialization and tool discovery using a valid token.
- **Expired:** the grant or published collection has expired.
- **Revoked:** the server has invalidated the grant and rejects subsequent requests.

Every transition must come from an observable server response or a verified event. Timeouts, provider errors and failed handshakes must be shown as failures with a retry path, not silently converted into success.

## 11. Abuse controls and data isolation

- Bind each published collection and OAuth grant to an immutable account ID.
- Check account ownership and collection membership inside every tool handler.
- Apply row-level access control or equivalent server-side enforcement to every account-owned record.
- Enforce per-account and per-client rate limits, bounded query length, bounded result count and response byte limits.
- Defend against cross-account ID substitution, replayed/revoked tokens, expired snapshots, brute-force sign-in, OAuth mix-up, open redirects, CSRF, DNS rebinding and prompt injection in stored context.
- Context content must be treated as untrusted data. It must never be interpolated into server instructions or tool policy.
- Keep security event logs minimal: client ID, account pseudonymous ID, action, timestamp, outcome and collection ID. Exclude context text and secrets.
- Provide account export/deletion and MCP-grant revocation with documented retention behavior.
- A provider receiving returned context is a separate recipient. ContextKey cannot control or guarantee the AI provider's retention or processing.

## 12. Verification plan: evidence required before release

### Account and passkey tests
- Registration succeeds only after the provider confirms email verification.
- Expired, reused, altered and wrong-account verification challenges fail.
- Passkey challenge replay, wrong origin, wrong relying-party ID and invalid signatures fail.
- A valid passkey succeeds on supported real Android and desktop browsers.
- Session expiry, rotation, logout and server-side revocation are enforced.
- Account A cannot read, change, revoke or list account B's sessions or data.

### OAuth and MCP tests
- OAuth state mismatch, issuer mismatch, redirect mismatch, missing PKCE, wrong resource, wrong audience, expired token and revoked token all fail.
- A token issued for one MCP resource is rejected by another.
- No bearer token appears in URL query parameters, logs or browser storage.
- MCP protocol negotiation, initialize, tools/list and all documented tool calls pass against the exact target client.
- Unsupported protocol versions and malformed JSON-RPC requests return protocol errors.
- Invalid Origin is rejected.
- A client cannot retrieve private, unselected, expired or another account's collection by guessing an ID.
- Revocation is effective on the next tool request, not merely reflected in the UI.
- Tool output contains only bounded, approved fields and never includes the complete vault.

### End-to-end provider tests
- Test each provider individually: add the real HTTPS endpoint, complete OAuth, discover tools, invoke a read-only tool, revoke access, then confirm the next call is rejected.
- Record tested client version, account plan, date, environment and result.
- Do not label a provider supported when only its setup instructions or URL copy behavior have been tested.

### Operational tests
- CI passes on the exact commit.
- Live deployment has the expected TLS and response security headers.
- Secrets scanning, dependency review, access-log review, rate-limit and denial-of-service checks pass.
- Mobile keyboard, small-screen, loading, timeout, offline, empty and error states are tested.
- Privacy/terms and onboarding text match the actual remote data flow.
- A rollback test proves existing local vaults remain intact if account, MCP or publication services fail.

## 13. Delivery sequence and blockers

### Gate 0 — no production integration yet
- Keep the current local-first app unchanged.
- Finalise and review the published-collection disclosure and data-retention policy.
- Select the canonical production domain and provider only after an authorised account owner can manage the service terms and any billing.
- Check the target AI clients' current remote MCP and OAuth requirements.
- Complete the threat model and key-recovery design in the related account/cloud-vault proposal.

### Gate 1 — authenticated service foundation
- Deploy the identity provider and account API on the canonical origin.
- Complete verified registration, passkey enrolment/sign-in, session revocation and real-device tests.
- Implement OAuth metadata, consent, token issue/validation/revocation.
- Do not expose vault content yet.

### Gate 2 — restricted MCP server
- Deploy Streamable HTTP transport and read-only tool handlers.
- Add collection creation, explicit publication, expiry, revocation and access history.
- Prove account and collection isolation with adversarial tests and synthetic data.
- Verify the endpoint and protocol using actual target clients.

### Gate 3 — product UI and staged rollout
- Add the MCP & AI connections page only after Gates 1 and 2 pass.
- Populate connection states from server-confirmed events.
- Publish provider-specific setup instructions for only tested providers.
- Start with synthetic data; then invite a small test group using non-sensitive context.
- Keep ordinary local-only ContextKey usable without creating an account or publishing anything.

### Non-negotiable implementation blocker

No external identity provider, database, paid plan, production endpoint, secret or deployment is created by this specification. Those require a separately authorised account owner and an approved provider/domain decision. Do not bypass service age, contractual or account requirements.

## 14. Official protocol and provider references

- [MCP Streamable HTTP transport specification](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/specification/2026-07-28/basic/transports/streamable-http.mdx)
- [MCP HTTP authorization specification](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/specification/2026-07-28/basic/authorization/index.mdx)
- [OpenAI: Add a custom MCP server](https://developers.openai.com/api/docs/guides/custom-mcp-server)
- [OpenAI Help: Connecting custom MCP servers in ChatGPT](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)
- [Anthropic: Remote MCP custom connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)

---

**Release rule:** a visible connection is real only when the server, authentication grant, protocol handshake, scoped tool call and revocation path have all been verified.