# Security policy

## Scope

ContextKey is an experimental, local-first MVP. It encrypts vault data stored by the app in browser local storage. It is not a professionally audited security product and does not protect against a compromised device, malicious browser extensions, malicious same-origin scripts, or an attacker who obtains the unlocked device or passphrase.

Context packs copied or downloaded from the app are plaintext. Users should review them before sharing and avoid storing highly sensitive information in ContextKey.

Same-origin tabs coordinate lock events and listen for changes to the encrypted browser-storage record. Vault writes require the Web Locks API and fail closed when it is unavailable; ContextKey does not fall back to an unlocked synchronous write. Writes also reject encrypted starting snapshots that have become stale. Different origins, such as the Vercel and GitHub Pages deployments, have separate browser storage and cannot coordinate sessions.

## Hosting security boundary

The Vercel deployment is the recommended hosted copy because this repository configures application-specific response headers in `vercel.json`, including a response-header Content Security Policy with `frame-ancestors 'none'`.

The GitHub Pages deployment is a convenience mirror, not a security-equivalent or recommended primary deployment. GitHub Pages does not let this project configure arbitrary HTTP response headers. Its HTML meta CSP is only a partial fallback: CSP directives such as `frame-ancestors` cannot be enforced from a meta element, and a meta policy cannot replace response-header protections. Do not interpret the Pages copy as having the same clickjacking, transport, or response-header policy as Vercel. This does not make the Vercel deployment professionally audited or risk-free.

## Automated checks

Pull requests and main-branch updates run the repository's regression checks. A separate Gitleaks workflow scans the full Git history on pull requests, main-branch pushes, manual dispatch, and a weekly schedule. Secret scanning is a detection control, not a guarantee that secrets are absent. If a real credential is exposed, revoke or rotate it immediately; deleting it from the latest commit does not remove it from Git history.

## Reporting a vulnerability

Please do not publish exploit details, private vault contents, passphrases, or backup files in public issues or discussions.

If GitHub's **Report a vulnerability** option is available in this repository's Security tab, use that private reporting route. If it is not available, do not post sensitive technical details publicly; first contact the repository owner through an appropriate private channel.

## Supported version

Security fixes are currently developed against the main branch. There are no release guarantees or formal service-level commitments while the project remains an experimental MVP.
