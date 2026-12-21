import { readFileSync, existsSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';

const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
const workflow = readFileSync(new URL('../.github/workflows/pages.yml', import.meta.url), 'utf8');
const vercel = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
test('security policy documents the actual fail-closed storage and hosting boundaries', () => {
  const policy = readFileSync(new URL('../SECURITY.md', import.meta.url), 'utf8');
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  assert.match(policy, /Vault writes require the Web Locks API and fail closed/);
  assert.doesNotMatch(policy, /fall back to a synchronous snapshot check/);
  assert.match(policy, /GitHub Pages deployment is a convenience mirror/);
  assert.match(policy, /frame-ancestors/);
  assert.match(readme, /not security-equivalent/);
  assert.match(readme, /recommended hosted route is the primary Vercel deployment/);
});

test('secret scanning pins the scanner image and scans all fetched Git refs and history', () => {
  const scanner = readFileSync(new URL('../.github/workflows/secret-scanning.yml', import.meta.url), 'utf8');
  assert.match(scanner, /actions\/checkout@[0-9a-f]{40}/);
  assert.match(scanner, /fetch-depth: 0/);
  assert.match(scanner, /GIT_CONFIG_KEY_0: safe\.directory/);
  assert.match(scanner, /GIT_CONFIG_VALUE_0: \/github\/workspace/);
  assert.match(scanner, /docker:\/\/ghcr\.io\/gitleaks\/gitleaks@sha256:[0-9a-f]{64}/);
  assert.match(scanner, /args: git --redact --exit-code 2 --log-opts=--all \./);
  assert.doesNotMatch(scanner, /gitleaks-action/);
  assert.match(scanner, /pull_request:/);
  assert.match(scanner, /push:/);
  assert.match(scanner, /schedule:/);
  assert.match(scanner, /permissions:\s+contents: read/);
});

function relativeLuminance(hex) {
  const channels = hex.replace('#', '').match(/.{2}/g).map((part) => parseInt(part, 16) / 255);
  const linear = channels.map((channel) => channel <= 0.04045
    ? channel / 12.92
    : ((channel + 0.055) / 1.055) ** 2.4);
  return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
}

function contrastRatio(foreground, background) {
  const values = [relativeLuminance(foreground), relativeLuminance(background)].sort((a, b) => b - a);
  return (values[0] + 0.05) / (values[1] + 0.05);
}

test('returning users have a visible encrypted-vault restore path on first setup', () => {
  assert.match(html, /id="returning-user-restore"/);
  assert.match(html, /Restore my existing vault/);
  assert.match(html, /Your passphrase is not an online account login/);
  assert.match(html, /stored separately by each browser and website address/);
  assert.match(css, /\.returning-user-panel\s*\{/);
  assert.match(app, /showGate\(existing \? 'unlock' : 'setup'\)/);
  assert.match(app, /localStorage\.getItem\(STORAGE_KEY\)/);
});

test('secondary GitHub Pages origin warns about separate browser vault storage', () => {
  assert.match(html, /id="origin-notice"/);
  assert.match(html, /separate browser storage from the primary Vercel app/);
  assert.match(html, /not the recommended primary deployment/);
  assert.match(html, /export an encrypted backup before switching sites/);
  assert.match(html, /https:\/\/contextkey-security-preview\.vercel\.app\//);
  assert.match(app, /window\.location\.hostname !== 'ansh71845\.github\.io'/);
  assert.match(css, /\.origin-notice\s*\{/);
});

test('vault envelopes use bounded versioned PBKDF2 iterations and preserve the active work factor', () => {
  assert.ok(app.includes('PBKDF2_ITERATIONS = 310000'));
  assert.ok(app.includes('SUPPORTED_PBKDF2_ITERATIONS = Object.freeze([310000, 600000])'));
  assert.ok(app.includes('function isSupportedPbkdf2Iterations(iterations)'));
  assert.ok(app.includes('!isSupportedPbkdf2Iterations(envelope.iterations)'));
  assert.ok(app.includes('iterations: envelope.iterations'));
  assert.ok(app.includes('iterations = PBKDF2_ITERATIONS'));
  assert.ok(app.includes('let vaultIterations = null'));
  assert.ok(app.includes('vaultIterations = unlocked.iterations'));
  assert.ok(app.includes('vaultIterations = targetIterations'));
  assert.ok(app.includes('PBKDF2-SHA256'));
  assert.ok(app.includes('AES-256-GCM'));
});

test('vault envelopes validate salt, IV, and ciphertext lengths before decrypting', () => {
  assert.match(app, /salt\.length !== 16/);
  assert.match(app, /iv\.length !== 12/);
  assert.match(app, /data\.length < 16/);
  assert.match(app, /data\.length > 5 \* 1024 \* 1024/);
});

test('locking removes decrypted DOM content and clears local editing state', () => {
  const start = app.indexOf('function clearSession()');
  const end = app.indexOf('\nfunction finishPendingLock()', start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const clear = app.slice(start, end);
  for (const id of ['context-list', 'pack-items', 'pack-preview', 'item-name', 'item-content', 'search-items']) {
    assert.ok(clear.includes(id), `lock cleanup must clear ${id}`);
  }
  assert.match(clear, /item-form.*reset/s);
  assert.match(clear, /closePortableImport\(\)/);
  assert.match(clear, /closeMarkdownImport\(\)/);
  assert.ok(clear.includes('closeRestoreDialog()'));
  assert.match(app, /let portableImportGeneration = 0/);
  assert.match(app, /let markdownImportGeneration = 0/);
  assert.match(app, /fileGeneration !== portableImportGeneration \|\| importSession !== sessionGeneration \|\| !vault/);
  assert.match(app, /fileGeneration !== markdownImportGeneration \|\| importSession !== sessionGeneration \|\| !vault/);

  assert.ok(app.includes("function lockVault(mode = 'unlock', broadcast = true, error = '')"));
  assert.match(app, /lockRequested = true/);
  assert.match(app, /function finishPendingLock\(\)/);
});

test('saves encrypt the proposed vault before committing it to in-memory state', () => {
  assert.match(app, /async function persistVault\(nextVault = vault/);
  assert.match(app, /const encrypted = await encryptObject\(nextVault, key, salt, targetIterations\)/);
  assert.match(app, /localStorage\.setItem\(STORAGE_KEY, serialized\)/);
  const saveStart = app.indexOf('async function handleItemSubmit');
  const saveEnd = app.indexOf('\nfunction editItem', saveStart);
  const save = app.slice(saveStart, saveEnd);
  assert.ok(save.indexOf('await persistVault(nextVault)') < save.indexOf('vault = nextVault'));
});

test('restore requires successful decryption and explicit replacement confirmation', () => {
  assert.match(app, /await decryptVaultEnvelope\(backupToVerify, passphrase, validateBackupVault\)/);
  const verifyStart = app.indexOf('async function verifyBackup');
  const verifyEnd = app.indexOf('\nasync function confirmRestore', verifyStart);
  const verify = app.slice(verifyStart, verifyEnd);
  assert.match(verify, /restoreVerified = true/);
  const restoreStart = app.indexOf('function confirmRestore');
  const restoreEnd = app.indexOf('\nasync function wipeVault', restoreStart);
  const restore = app.slice(restoreStart, restoreEnd);
  assert.ok(restore.indexOf('!restoreVerified') < restore.indexOf('localStorage.setItem'));
  assert.doesNotMatch(app, /window\.prompt\(/);
});

test('context packs begin empty and include only explicitly selected share-ready entries', () => {
  const builderStart = app.indexOf('function renderPackBuilder');
  const builderEnd = app.indexOf('\nfunction updatePackPreview', builderStart);
  const builder = app.slice(builderStart, builderEnd);
  assert.match(builder, /selectedIds = new Set\(\)/);
  const packStart = app.indexOf('function makePack');
  const packEnd = app.indexOf('\nfunction renderPackBuilder', packStart);
  const pack = app.slice(packStart, packEnd);
  assert.match(pack, /selectedIds\.has\(item\.id\) && item\.shareable/);
});

test('save-ready selection is a deliberate action and has a clear-selection control', () => {
  assert.match(html, /id="select-suggested"/);
  assert.match(html, /id="clear-selection"/);
  assert.match(app, /addEventListener\('click', selectSuggestedEntries\)/);
  assert.match(app, /addEventListener\('click', clearPackSelection\)/);
});

test('backup size is rejected before reading and invalid envelopes are checked before showing restore', () => {
  const start = app.indexOf('async function restoreBackup(file)');
  const end = app.indexOf('\nasync function verifyBackup', start);
  const restore = app.slice(start, end);
  assert.ok(restore.indexOf('file.size > 7 * 1024 * 1024') < restore.indexOf('await file.text()'));
  assert.ok(restore.indexOf('decodeVaultEnvelope(backup)') < restore.indexOf('showModal()'));
});

test('storage errors do not commit an unsaved entry to the in-memory vault', () => {
  const start = app.indexOf('async function handleItemSubmit');
  const end = app.indexOf('\nfunction editItem', start);
  const save = app.slice(start, end);
  assert.ok(save.indexOf('await persistVault(nextVault)') < save.indexOf('vault = nextVault'));
  assert.match(save, /catch \(error\)/);
  assert.match(save, /Could not save this entry/);
});

test('service worker cache is versioned and offline HTML fallback is navigation-only', () => {
  assert.match(sw, /contextkey-shell-v12/);
  assert.match(sw, /event\.request\.mode === 'navigate'/);
  const fetchHandler = sw.slice(sw.indexOf("self.addEventListener('fetch'"));
  assert.match(fetchHandler, /if \(event\.request\.mode === 'navigate'\) return caches\.match\('\.\/index\.html'\)/);
});

test('design system includes responsive layout, visible focus and reduced-motion support', () => {
  assert.match(css, /--canvas: #f2efe7/);
  assert.match(css, /--green: #1f5846/);
  assert.match(css, /--sea-glass: #89aa9b/);
  assert.doesNotMatch(css, /seal-drift|radial-gradient/);
  assert.match(css, /:focus-visible/);
  assert.match(css, /@media \(max-width: 700px\)/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
});

test('app remains self-hosted without external font or script dependencies', () => {
  assert.match(html, /script-src 'self'/);
  assert.match(html, /font-src 'self'/);
  assert.doesNotMatch(html, /https:\/\/(fonts\.googleapis|fonts\.gstatic|cdn\.)/i);
});

test('secondary typography and input hints meet WCAG AA contrast on primary surfaces', () => {
  const token = (name) => {
    const matches = [...css.matchAll(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`, 'g'))];
    assert.ok(matches.length, `missing ${name} colour token`);
    return matches[matches.length - 1][1];
  };
  const canvas = token('canvas');
  const surface = token('surface');
  const soft = token('soft');
  const muted = token('muted');
  assert.ok(contrastRatio(soft, canvas) >= 4.5, 'secondary labels must meet 4.5:1 on the canvas');
  assert.ok(contrastRatio(soft, surface) >= 4.5, 'secondary labels must meet 4.5:1 on white surfaces');
  assert.ok(contrastRatio(muted, canvas) >= 4.5, 'body copy must meet 4.5:1 on the canvas');
  assert.ok(contrastRatio(muted, surface) >= 4.5, 'input hints must meet 4.5:1 on white surfaces');
  assert.match(css, /::placeholder[^}]*color: var\(--muted\)/s);
});

test('library filters distinguish private, share-ready, and category entries', () => {
  assert.match(html, /id="library-filter"/);
  assert.match(app, /const matchesFilter = filter === 'all'/);
  assert.match(app, /filter === 'private' && !item\.shareable/);
  assert.match(app, /filter === 'shareable' && item\.shareable/);
});

test('entry editor exposes a live character count and imported vaults have a bounded entry count', () => {
  assert.match(html, /id="content-count"/);
  assert.match(app, /function updateContentCount\(\)/);
  assert.match(app, /value\.items\.length > 500/);
  assert.match(app, /value\.items\.length > 500/);
});


test('document head contains no literal escaped newlines before metadata tags', () => {
  assert.equal(html.includes(String.fromCharCode(92, 110) + '  <meta'), false);
});

test('portable context format v1 is versioned and excludes private entries unless explicitly included', () => {
  assert.match(app, /PORTABLE_FORMAT = 'contextkey-context'/);
  assert.match(app, /schemaVersion: PORTABLE_SCHEMA_VERSION/);
  assert.match(app, /filter\(\(item\) => includePrivate \|\| item\.shareable\)/);
  assert.match(html, /id="portable-include-private"/);
  assert.match(html, /JSON exports are not encrypted/);
});

test('portable imports validate schema, size bounds, categories, timestamps, and unique IDs', () => {
  assert.match(app, /PORTABLE_MAX_BYTES = 2 \* 1024 \* 1024/);
  assert.match(app, /PORTABLE_MAX_ENTRIES = 500/);
  assert.match(app, /SECTION_ORDER\.includes\(item\.section\)/);
  assert.match(app, /seenIds\.has\(item\.id\)/);
  assert.match(app, /item\.content\.length > 1400/);
});

test('portable import previews duplicates and ID conflicts without overwriting existing entries', () => {
  assert.match(app, /exactDuplicates/);
  assert.match(app, /contentDuplicates/);
  assert.match(app, /idConflicts/);
  assert.match(app, /existingById/);
  assert.match(app, /pendingPortableItems\.filter/);
  assert.match(html, /Existing entries are never replaced/);
  assert.match(html, /id="portable-import-confirm"/);
});

test('portable import requires explicit item selection and confirmation', () => {
  assert.match(html, /id="portable-select-all"/);
  assert.match(html, /id="portable-select-none"/);
  assert.match(app, /querySelectorAll\('\[data-import-id\]:checked'\)/);
  assert.match(html, /Import selected/);
});


test('backup loading rejects malformed and oversized entries instead of silently dropping or repairing them', () => {
  const start = app.indexOf('function validateBackupVault(value)');
  const end = app.indexOf('\nasync function decryptVaultEnvelope', start);
  const loader = app.slice(start, end);
  assert.match(loader, /value\.version !== 1/);
  assert.match(loader, /value\.items\.map/);
  assert.doesNotMatch(loader, /value\.items\.filter/);
  assert.match(loader, /No vault data was changed/);
  assert.match(loader, /item\.title\.length > 70/);
  assert.match(loader, /item\.content\.length > 1400/);
  assert.match(loader, /ids\.has\(item\.id\)/);
  assert.doesNotMatch(loader, /item\.(?:title|content)\.slice/);
});

test('locking waits for pending encrypted saves and then invalidates the decrypted session', () => {
  assert.match(app, /let sessionGeneration = 0/);
  assert.match(app, /sessionGeneration \+= 1/);
  assert.match(app, /saveGeneration !== sessionGeneration/);
  assert.ok(app.includes("function lockVault(mode = 'unlock', broadcast = true, error = '')"));
  assert.match(app, /lockRequested = true/);
  assert.match(app, /finishPendingLock\(\)/);
});

test('Markdown import preserves preamble text and does not split headings inside fenced code', () => {
  const start = app.indexOf('function parseMarkdownMemory(text, filename)');
  const end = app.indexOf('\nfunction closeMarkdownImport()', start);
  const parser = app.slice(start, end);
  assert.match(parser, /const preamble = \[\]/);
  assert.match(parser, /const fenceLine = line\.match/);
  assert.match(parser, /title: 'Introduction'/);
  assert.match(parser, /current\.lines\.push\(line\)/);
});

test('Markdown and text imports are local, bounded, editable, selectable, and private by default', () => {
  assert.match(html, /id="markdown-import-file"/);
  assert.match(html, /id="markdown-import-dialog"/);
  assert.match(html, /id="markdown-import-confirm"/);
  assert.match(app, /function parseMarkdownMemory\(/);
  assert.match(app, /file\.size > 100 \* 1024/);
  assert.match(app, /shareable: false/);
  assert.match(app, /data-markdown-title/);
  assert.match(app, /data-markdown-content/);
  assert.match(app, /await persistVault\(nextVault\)/);
  assert.match(sw, /contextkey-shell-v12/);
});


test('release foundation includes mobile navigation, legal links, favicon metadata, and overflow guard', () => {
 assert.match(html,/id="mobile-menu-toggle"/); assert.match(html,/id="workspace-navigation"/);
 assert.match(html,/href="\.\/privacy\.html"/); assert.match(html,/href="\.\/terms\.html"/);
 assert.match(html,/rel="apple-touch-icon"/); assert.match(app,/function closeMobileMenu\(/);
 assert.match(app,/event\.key === 'Escape'/); assert.match(css,/overflow-x:hidden/);
 assert.match(workflow,/privacy\.html terms\.html 404\.html legal\.css legal\.js/);
 assert.match(sw,/contextkey-shell-v12/);
});


test('public page copy avoids em dashes and fabricated endorsement language', () => {
  for (const page of ['index.html', 'privacy.html', 'terms.html', '404.html']) {
    const content = readFileSync(new URL('../' + page, import.meta.url), 'utf8');
    assert.doesNotMatch(content, /—/);
    assert.doesNotMatch(content, /made with ai|made with al|customer reviews|trusted by \d+/i);
  }
});


test('all local links and assets on public HTML pages resolve', () => {
  const pages = ['index.html', 'privacy.html', 'terms.html', '404.html'];
  for (const page of pages) {
    const source = readFileSync(new URL('../' + page, import.meta.url), 'utf8');
    const ids = new Set([...source.matchAll(/id="([^"]+)"/g)].map((match) => match[1]));
    for (const match of source.matchAll(/(?:href|src)="([^"]+)"/g)) {
      const target = match[1];
      if (target.includes(':') || target.startsWith('//')) continue;
      if (target.startsWith('#')) {
        assert.ok(ids.has(target.slice(1)), page + ' has a broken in-page link: ' + target);
        continue;
      }
      const resolved = new URL(target, new URL('../' + page, import.meta.url));
      const fileUrl = resolved.pathname.endsWith('/') ? new URL('index.html', resolved) : resolved;
      assert.ok(existsSync(fileUrl), page + ' has a broken local reference: ' + target);
    }
  }
});


test('encrypted backup decoding rejects non-canonical base64 and strict vault validation rejects silent repair', () => {
  assert.ok(app.includes('bytesToBase64(salt) !== envelope.salt'));
  assert.ok(app.includes('bytesToBase64(iv) !== envelope.iv'));
  assert.ok(app.includes('bytesToBase64(data) !== envelope.data'));
  assert.ok(app.includes('function validateBackupVault(value)'));
  assert.ok(app.includes('ids.has(item.id)'));
  assert.ok(app.includes('!SECTION_ORDER.includes(item.section)'));
  assert.ok(app.includes("typeof item.shareable !== 'boolean'"));
});

test('normal vault unlock keeps legacy normalization separate from strict backup restore validation', () => {
  assert.ok(app.includes('function normalizeStoredVault(value)'));
  const unlockStart = app.indexOf('async function unlockVault');
  const unlockEnd = app.indexOf('function clearSession', unlockStart);
  const unlock = app.slice(unlockStart, unlockEnd);
  assert.match(unlock, /decryptVaultEnvelope\(stored, pass, normalizeStoredVault\)/);
  const restoreStart = app.indexOf('async function verifyBackup');
  const restoreEnd = app.indexOf('function confirmRestore', restoreStart);
  const restore = app.slice(restoreStart, restoreEnd);
  assert.match(restore, /decryptVaultEnvelope\(backupToVerify, passphrase, validateBackupVault\)/);
});

test('stale asynchronous backup verification cannot mutate a newer restore attempt', () => {
  assert.match(app, /let restoreGeneration = 0/);
  assert.match(app, /function clearRestoreState\(\)\s*\{\s*restoreGeneration \+= 1/);
  const start = app.indexOf('async function verifyBackup');
  const end = app.indexOf('\nasync function confirmRestore', start);
  const verify = app.slice(start, end);
  assert.match(verify, /const verificationGeneration = restoreGeneration/);
  assert.match(verify, /const backupToVerify = pendingBackup/);
  assert.match(verify, /verificationGeneration !== restoreGeneration \|\| pendingBackup !== backupToVerify/);
  assert.match(verify, /if \(verificationGeneration === restoreGeneration\)/);
  assert.match(app, /if \(fileGeneration !== restoreGeneration\) return/);
  assert.match(app, /addEventListener\('close', \(\) => \{\s*if \(pendingBackup \|\| restoreVerified \|\| restoreInProgress\) clearRestoreState\(\)/);
});

test('restore binds confirmation to the exact verified backup snapshot', () => {
  assert.ok(app.includes('restoreVerifiedSnapshot = JSON.stringify(backupToVerify)'));
  assert.ok(app.includes('JSON.stringify(pendingBackup) !== restoreVerifiedSnapshot'));
  const start = app.indexOf('function confirmRestore');
  const end = app.indexOf('async function wipeVault', start);
  const restore = app.slice(start, end);
  assert.ok(restore.indexOf('decodeVaultEnvelope(pendingBackup)') < restore.indexOf('localStorage.setItem'));
  assert.ok(restore.includes('localStorage.setItem(STORAGE_KEY, backupSnapshot)'));
});

test('same-origin tabs serialize writes, reject stale snapshots, and coordinate locks without sharing vault data', () => {
  assert.match(app, /const VAULT_STORAGE_LOCK = 'contextkey-vault-write-v1'/);
  assert.match(app, /navigator\.locks\.request\(VAULT_STORAGE_LOCK, \{ mode: 'exclusive' \}/);
  assert.match(app, /const expectedSnapshot = vaultStorageSnapshot/);
  assert.match(app, /currentSnapshot !== expectedSnapshot/);
  assert.match(app, /name = 'VaultConflictError'/);
  assert.match(app, /function initCrossTabCoordination\(\)/);
  assert.match(app, /addEventListener\('storage'/);
  assert.match(app, /new BroadcastChannel\('contextkey-session-v1'\)/);
  assert.match(app, /postMessage\(\{ type: 'lock', version: 1 \}\)/);
  assert.match(app, /event\.data\?\.type !== 'lock'/);
  assert.match(app, /Vault changed in another tab/);
  assert.match(app, /vaultStorageSnapshot = storedSnapshot/);
  assert.match(app, /localStorage\.getItem\(STORAGE_KEY\) !== storedSnapshot/);
});

test('vault writes compare encrypted snapshots inside an origin-wide lock', () => {
  assert.match(app, /async function withVaultStorageLock\(operation\)/);
  assert.match(app, /navigator\.locks\.request\(VAULT_STORAGE_LOCK, \{ mode: 'exclusive' \}/);
  assert.match(app, /const expectedSnapshot = vaultStorageSnapshot/);
  assert.match(app, /currentSnapshot !== expectedSnapshot/);
  assert.match(app, /name = 'VaultConflictError'/);
  assert.match(app, /vaultStorageSnapshot = serialized/);
});

test('same-origin session changes clear the stale vault and broadcast lock-only messages', () => {
  assert.match(app, /function initCrossTabCoordination\(\)/);
  assert.match(app, /addEventListener\('storage'/);
  assert.match(app, /new BroadcastChannel\('contextkey-session-v1'\)/);
  assert.match(app, /postMessage\(\{ type: 'lock', version: 1 \}\)/);
  assert.match(app, /event\.data\?\.type !== 'lock'/);
  assert.match(app, /vaultStorageSnapshot = storedSnapshot/);
  assert.match(app, /localStorage\.getItem\(STORAGE_KEY\) !== storedSnapshot/);
});


test('backup restore rejects storage changes that occur during asynchronous verification', () => {
  assert.match(app, /let restoreExpectedStorageSnapshot = null/);
  assert.match(app, /let hasRestoreExpectedStorageSnapshot = false/);
  const clearStart = app.indexOf('function clearRestoreState()');
  const clearEnd = app.indexOf('\nfunction closeRestoreDialog()', clearStart);
  const clear = app.slice(clearStart, clearEnd);
  assert.match(clear, /restoreExpectedStorageSnapshot = null/);
  assert.match(clear, /hasRestoreExpectedStorageSnapshot = false/);
  const verifyStart = app.indexOf('async function verifyBackup()');
  const verifyEnd = app.indexOf('\nasync function confirmRestore()', verifyStart);
  const verify = app.slice(verifyStart, verifyEnd);
  assert.ok(verify.indexOf('localStorage.getItem(STORAGE_KEY)') < verify.indexOf('await decryptVaultEnvelope'));
  assert.match(verify, /hasRestoreExpectedStorageSnapshot = true/);
  const restoreStart = app.indexOf('async function confirmRestore()');
  const restoreEnd = app.indexOf('\nasync function wipeVault()', restoreStart);
  const restore = app.slice(restoreStart, restoreEnd);
  assert.ok(restore.indexOf('withVaultStorageLock') < restore.indexOf('localStorage.getItem(STORAGE_KEY)'));
  assert.match(restore, /localStorage\.getItem\(STORAGE_KEY\) !== restoreExpectedStorageSnapshot/);
  assert.match(restore, /conflict\.name = 'VaultConflictError'/);
  assert.match(restore, /lockVault\('unlock', false, error\.message\)/);
});

test('Vercel response headers cover every route without conflicting service-worker cache rules', () => {
  const swIndex = vercel.headers.findIndex((rule) => rule.source === '/sw.js');
  const globalIndex = vercel.headers.findIndex((rule) => rule.source === '/(.*)');
  assert.ok(swIndex >= 0, 'the service worker needs an explicit scope header');
  assert.ok(globalIndex > swIndex, 'the specific service-worker rule must precede the final catch-all');
  assert.equal(globalIndex, vercel.headers.length - 1, 'the catch-all rule must be last');

  const swHeaders = new Map(vercel.headers[swIndex].headers.map(({ key, value }) => [key.toLowerCase(), value]));
  assert.equal(swHeaders.get('service-worker-allowed'), '/');
  assert.equal(swHeaders.has('cache-control'), false,
    'avoid duplicate Cache-Control rules for the service worker');

  const globalHeaders = new Map(vercel.headers[globalIndex].headers.map(({ key, value }) => [key.toLowerCase(), value]));
  assert.equal(globalHeaders.get('cache-control'), 'public, max-age=0, must-revalidate');
  assert.equal(globalHeaders.get('x-content-type-options'), 'nosniff');
  assert.equal(globalHeaders.get('x-frame-options'), 'DENY');
  assert.equal(globalHeaders.get('referrer-policy'), 'no-referrer');
  assert.equal(globalHeaders.get('strict-transport-security'), 'max-age=31536000');
  assert.doesNotMatch(globalHeaders.get('strict-transport-security'), /includeSubDomains/i);
  assert.equal(globalHeaders.get('permissions-policy'),
    'camera=(), microphone=(), geolocation=(), payment=(), usb=()');

  const policy = globalHeaders.get('content-security-policy');
  assert.ok(policy, 'Vercel must send a Content-Security-Policy response header');
  for (const directive of [
    "default-src 'self'", "script-src 'self'", "style-src 'self'",
    "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'"
  ]) assert.ok(policy.includes(directive), 'missing CSP directive: ' + directive);
  assert.doesNotMatch(policy, /unsafe-inline|unsafe-eval/);

  for (const page of ['index.html', 'privacy.html', 'terms.html', '404.html']) {
    const source = readFileSync(new URL('../' + page, import.meta.url), 'utf8');
    const metaPolicy = source.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/);
    assert.ok(metaPolicy, page + ' must have a static-host CSP meta policy');
    assert.match(metaPolicy[1], /default-src 'self'/);
    assert.match(metaPolicy[1], /object-src 'none'/);
    assert.doesNotMatch(metaPolicy[1], /unsafe-inline|unsafe-eval/);
  }
});


test('vault writes fail closed when Web Locks are unavailable', () => {
  const start = app.indexOf('async function withVaultStorageLock');
  const end = app.indexOf('async function persistVault', start);
  const lock = app.slice(start, end);
  assert.ok(lock.includes("error.name = 'SafeStorageLockUnavailableError'"));
  assert.ok(lock.includes('navigator.locks.request'));
  assert.equal(lock.includes('return operation()'), false);
  assert.ok(app.includes("error?.name === 'SafeStorageLockUnavailableError'"));
});

test('locking clears transient notifications as well as decrypted UI state', () => {
  assert.ok(app.includes('function clearToast()'));
  const start = app.indexOf('function clearSession()');
  const end = app.indexOf('\nfunction finishPendingLock()', start);
  const clear = app.slice(start, end);
  assert.ok(clear.includes('clearToast()'));
  assert.ok(clear.includes('share-pack'));
});

test('system sharing receives only the selected share-ready context pack', () => {
  const start = app.indexOf('function makePack()');
  const end = app.indexOf('\nfunction renderPackBuilder', start);
  const pack = app.slice(start, end);
  assert.ok(pack.includes('item.shareable'));
  const shareStart = app.indexOf('async function sharePack()');
  const shareEnd = app.indexOf('\nfunction downloadText', shareStart);
  const share = app.slice(shareStart, shareEnd);
  assert.ok(share.includes('navigator.share'));
  assert.ok(share.includes('text: pack'));
  assert.equal(share.includes('navigator.clipboard'), false);
  assert.ok(share.includes('AbortError'));
  const renderStart = app.indexOf('function updatePackPreview()');
  const renderEnd = app.indexOf('\nfunction selectSuggestedEntries', renderStart);
  assert.ok(app.slice(renderStart, renderEnd).includes("$('share-pack').disabled = !pack"));
});
