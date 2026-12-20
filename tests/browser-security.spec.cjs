const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const BASE_URL = 'http://127.0.0.1:4173/';
const PASS_A = 'contextkey-test-passphrase-A-2026';
const PASS_B = 'contextkey-test-passphrase-B-2026';

async function createVault(page, passphrase) {
  await page.goto(BASE_URL);
  await page.locator('a[href="./privacy.html"]').first().waitFor({ state: 'visible' });
  await page.locator('a[href="./terms.html"]').first().waitFor({ state: 'visible' });
  await page.locator('#new-pass').fill(passphrase);
  await page.locator('#confirm-pass').fill(passphrase);
  await page.locator('#create-vault').click();
  await page.locator('#app').waitFor({ state: 'visible' });
}

async function navigate(page, view) {
  const menu = page.locator('#mobile-menu-toggle');
  if (await menu.isVisible() && await menu.getAttribute('aria-expanded') !== 'true') await menu.click();
  await page.locator('button[data-view="' + view + '"]').click();
  if (await menu.isVisible()) assert.equal(await menu.getAttribute('aria-expanded'), 'false', 'mobile menu should close after navigation');
}

async function addEntry(page, title, content, shareable) {
  await navigate(page, 'library');
  await page.locator('#item-name').fill(title);
  await page.locator('#item-content').fill(content);
  const countText = await page.locator('#content-count').innerText();
  assert.equal(countText.split('/')[0].replace(/\D/g, ''), String(content.length),
    'the live character count must match the entered content regardless of locale formatting');
  assert.match(countText, /\/\s*50,000$/, 'the live counter must show the 50,000-character limit');
  if (shareable) await page.locator('.share-toggle').click();
  await page.locator('#item-form').locator('button[type="submit"]').click();
  await page.getByText(title, { exact: true }).waitFor();
  assert.equal(await page.locator('#content-count').innerText(), '0 / 50,000');
}

async function verifyDataIntegrityHelpers(page) {
  const now = new Date().toISOString();
  const valid = await page.evaluate((timestamp) => {
    const result = validateBackupVault({
      version: 1,
      items: [
        { id: 'first-id', section: 'About', title: 'First note', content: 'Preserve every character. ', shareable: false, createdAt: timestamp, updatedAt: timestamp },
        { id: 'second-id', section: 'Goals', title: 'Second note', content: 'Keep this entry too.', shareable: true, createdAt: timestamp, updatedAt: timestamp }
      ]
    });
    return { count: result.items.length, content: result.items[0].content, idsDiffer: result.items[0].id !== result.items[1].id };
  }, now);
  assert.equal(valid.count, 2, 'strict backup validation must retain all valid entries');
  assert.equal(valid.content, 'Preserve every character. ', 'backup validation must preserve content exactly');
  const legacy = await page.evaluate(() => {
    const result = normalizeStoredVault({
      version: 1,
      items: [
        { id: 'duplicate-id', section: 'Unknown category', title: 'Legacy note', content: 'Preserve every character. ', shareable: 'yes', createdAt: 'invalid-date', updatedAt: 'invalid-date' },
        { id: 'duplicate-id', section: 'Goals', title: 'Second note', content: 'Keep this entry too.', shareable: true, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }
      ]
    });
    return {
      count: result.items.length,
      firstContent: result.items[0].content,
      firstSection: result.items[0].section,
      firstShareable: result.items[0].shareable,
      idsDiffer: result.items[0].id !== result.items[1].id,
      firstCreatedAtValid: Number.isFinite(Date.parse(result.items[0].createdAt)),
      firstUpdatedAtValid: Number.isFinite(Date.parse(result.items[0].updatedAt))
    };
  });
  assert.equal(legacy.count, 2, 'legacy vault loading must preserve every valid entry');
  assert.equal(legacy.firstContent, 'Preserve every character. ', 'legacy normalization must preserve content exactly');
  assert.equal(legacy.firstSection, 'About', 'unknown legacy categories must retain the established fallback');
  assert.equal(legacy.firstShareable, false, 'unknown legacy sharing values must remain private');
  assert.equal(legacy.idsDiffer, true, 'legacy duplicate IDs must be repaired without dropping entries');
  assert.equal(legacy.firstCreatedAtValid, true, 'legacy invalid creation timestamps must be normalized');
  assert.equal(legacy.firstUpdatedAtValid, true, 'legacy invalid update timestamps must be normalized');


  const markdownSource = [
    'Intro text before the first heading.',
    '',
    '# Profile',
    'A profile detail.',
    '',
    '```md',
    '## This heading belongs to code',
    '```',
    '',
    '## Project',
    'A project detail.'
  ].join('\n');
  const markdown = await page.evaluate((source) => parseMarkdownMemory(source, 'notes.md')
    .map((entry) => ({ title: entry.title, content: entry.content })), markdownSource);
  assert.equal(markdown.length, 3, 'Markdown preamble and both real headings should become entries');
  assert.equal(markdown[0].title, 'Introduction');
  assert.match(markdown[0].content, /Intro text before the first heading/);
  assert.match(markdown[1].content, /## This heading belongs to code/, 'headings inside fenced code must remain content');
  assert.equal(markdown[2].title, 'Project');

  const duplicateIds = await page.evaluate((timestamp) => {
    try {
      validateBackupVault({
        version: 1,
        items: [
          { id: 'duplicate', section: 'About', title: 'First', content: 'Keep me', shareable: false, createdAt: timestamp, updatedAt: timestamp },
          { id: 'duplicate', section: 'Goals', title: 'Second', content: 'Do not silently repair', shareable: true, createdAt: timestamp, updatedAt: timestamp }
        ]
      });
      return 'accepted';
    } catch (error) {
      return error.message;
    }
  }, now);
  assert.match(duplicateIds, /Backup entry 2 is invalid or unsupported/);

  const malformed = await page.evaluate((timestamp) => {
    try {
      validateBackupVault({ version: 1, items: [{ id: 'valid', section: 'Unknown', title: 'Valid', content: 'Keep me', shareable: true, createdAt: timestamp, updatedAt: timestamp }] });
      return 'accepted';
    } catch (error) {
      return error.message;
    }
  }, now);
  assert.match(malformed, /Backup entry 1 is invalid or unsupported/);

  const oversized = await page.evaluate((timestamp) => {
    try {
      validateBackupVault({ version: 1, items: [{ id: 'long', section: 'About', title: 'Valid', content: 'x'.repeat(50001), shareable: false, createdAt: timestamp, updatedAt: timestamp }] });
      return 'accepted';
    } catch (error) {
      return error.message;
    }
  }, now);
  assert.match(oversized, /Backup entry 1 is invalid or unsupported/);
}
async function main() {
  const browser = await chromium.launch({ headless: true });
  try {
    const firstVisitContext = await browser.newContext();
    const firstVisitPage = await firstVisitContext.newPage();
    await firstVisitPage.goto(BASE_URL);
    await firstVisitPage.locator('#setup-fields').waitFor({ state: 'visible' });
    assert.equal(await firstVisitPage.locator('#unlock-fields').isVisible(), false,
      'a fresh browser should not offer unlock for a vault that is not stored locally');
    assert.equal(await firstVisitPage.locator('#returning-user-restore').innerText(), 'Restore my existing vault',
      'fresh setup must show a clear returning-user restore path');
    const restoreChooser = firstVisitPage.waitForEvent('filechooser');
    await firstVisitPage.locator('#returning-user-restore').click();
    const chooser = await restoreChooser;
    assert.equal(chooser.isMultiple(), false, 'vault restore should accept one encrypted backup at a time');
    await firstVisitContext.close();
    const mobile = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
    const kdfContext = await browser.newContext({ ...mobile, acceptDownloads: true });
    const kdfPage = await kdfContext.newPage();
    await createVault(kdfPage, PASS_A);
    await kdfPage.reload();
    await kdfPage.locator('#unlock-fields').waitFor({ state: 'visible' });
    assert.equal(await kdfPage.locator('#setup-fields').isVisible(), false,
      'returning users with a same-origin vault must be shown the unlock flow');
    await kdfPage.locator('#unlock-pass').fill(PASS_A);
    await kdfPage.locator('#unlock-vault').click();
    await kdfPage.locator('#app').waitFor({ state: 'visible' });
    await kdfPage.locator('#lock-button').click();
    await kdfPage.locator('#unlock-fields').waitFor({ state: 'visible' });
    await kdfPage.locator('#unlock-pass').fill(PASS_A);
    await kdfPage.locator('#unlock-vault').click();
    await kdfPage.locator('#app').waitFor({ state: 'visible' });
    assert.equal(await kdfPage.evaluate(() =>
      JSON.parse(localStorage.getItem('contextkey.encrypted.v1')).iterations
    ), 310000, 'new vaults must retain the current tested default until device benchmarking approves a change');

    await kdfPage.evaluate(async (passphrase) => {
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const key = await deriveKey(passphrase, salt, 600000);
      const timestamp = new Date().toISOString();
      const syntheticVault = {
        version: 1,
        items: [{
          id: 'synthetic-kdf-compatibility-fixture',
          section: 'About',
          title: 'Synthetic KDF fixture',
          content: 'Only test data. This fixture verifies envelope iteration compatibility.',
          shareable: false,
          createdAt: timestamp,
          updatedAt: timestamp
        }]
      };
      const envelope = await encryptObject(syntheticVault, key, salt, 600000);
      localStorage.setItem('contextkey.encrypted.v1', JSON.stringify(envelope));
      lockVault('unlock', false);
    }, PASS_A);
    await kdfPage.locator('#unlock-pass').fill(PASS_A);
    await kdfPage.locator('#unlock-vault').click();
    await kdfPage.locator('#app').waitFor({ state: 'visible' });
    await addEntry(kdfPage, 'KDF iteration-preserving save', 'Saving must keep the same KDF count as the CryptoKey that encrypted the vault. '.repeat(250), true);
    await navigate(kdfPage, 'share');
    await kdfPage.locator('#pack-task').fill('Review the selected context and explain the relevant constraints.');
    await kdfPage.locator('[data-pack-id]').first().check();
    assert.match(await kdfPage.locator('#pack-preview').inputValue(), /Task objective: Review the selected context/);
    const kdfPersisted = await kdfPage.evaluate(async (passphrase) => {
      const envelope = JSON.parse(localStorage.getItem('contextkey.encrypted.v1'));
      const decoded = decodeVaultEnvelope(envelope);
      const unlocked = await decryptVaultEnvelope(envelope, passphrase, normalizeStoredVault);
      return {
        envelopeIterations: envelope.iterations,
        decodedIterations: decoded.iterations,
        unlockedIterations: unlocked.iterations,
        titles: unlocked.vault.items.map((item) => item.title)
      };
    }, PASS_A);
    assert.equal(kdfPersisted.envelopeIterations, 600000,
      'a save must not stamp the default iteration count over a key derived with 600000 iterations');
    assert.equal(kdfPersisted.decodedIterations, 600000);
    assert.equal(kdfPersisted.unlockedIterations, 600000);
    assert.ok(kdfPersisted.titles.includes('Synthetic KDF fixture'));
    assert.ok(kdfPersisted.titles.includes('KDF iteration-preserving save'));
    const unsupportedIterationsRejected = await kdfPage.evaluate(() => {
      const envelope = JSON.parse(localStorage.getItem('contextkey.encrypted.v1'));
      envelope.iterations = 999999999;
      try {
        decodeVaultEnvelope(envelope);
        return false;
      } catch {
        return true;
      }
    });
    assert.equal(unsupportedIterationsRejected, true,
      'unsupported iteration counts must be rejected before unbounded PBKDF2 work is started');

    // Exercise the actual encrypted-backup download and restore UI with a
    // synthetic 600,000-iteration vault. This catches metadata/key mismatches
    // across the portable backup boundary, not just in localStorage saves.
    await navigate(kdfPage, 'overview');
    const [kdfBackupDownload] = await Promise.all([
      kdfPage.waitForEvent('download'),
      kdfPage.locator('#backup-button').click()
    ]);
    const kdfBackupPath = await kdfBackupDownload.path();
    assert.ok(kdfBackupPath, 'encrypted backup download should produce a readable test artifact');
    const kdfBackupBuffer = fs.readFileSync(kdfBackupPath);
    const kdfBackupEnvelope = JSON.parse(kdfBackupBuffer.toString('utf8'));
    assert.equal(kdfBackupEnvelope.iterations, 600000,
      'encrypted backup export must preserve the vault KDF work factor');

    const kdfRestoreContext = await browser.newContext(mobile);
    const kdfRestorePage = await kdfRestoreContext.newPage();
    await kdfRestorePage.goto(BASE_URL);
    await kdfRestorePage.locator('#setup-fields').waitFor({ state: 'visible' });
    const returningRestoreChooser = kdfRestorePage.waitForEvent('filechooser');
    await kdfRestorePage.locator('#returning-user-restore').click();
    const returningChooser = await returningRestoreChooser;
    assert.equal(returningChooser.isMultiple(), false,
      'the first-run returning-user action must open the single-file encrypted restore picker');
    await kdfRestorePage.locator('#restore-file').setInputFiles({
      name: kdfBackupDownload.suggestedFilename(),
      mimeType: 'application/json',
      buffer: kdfBackupBuffer
    });
    await kdfRestorePage.locator('#restore-dialog').waitFor({ state: 'visible' });
    await kdfRestorePage.locator('#restore-passphrase').fill(PASS_A);
    await kdfRestorePage.locator('#verify-backup').click();
    await kdfRestorePage.getByRole('heading', { name: 'Backup verified' }).waitFor();
    await kdfRestorePage.locator('#confirm-restore').click();
    await kdfRestorePage.locator('#gate').waitFor({ state: 'visible' });
    await kdfRestorePage.locator('#unlock-pass').fill(PASS_A);
    await kdfRestorePage.locator('#unlock-vault').click();
    await kdfRestorePage.locator('#app').waitFor({ state: 'visible' });
    const restoredKdfState = await kdfRestorePage.evaluate(async (passphrase) => {
      const envelope = JSON.parse(localStorage.getItem('contextkey.encrypted.v1'));
      const decrypted = await decryptVaultEnvelope(envelope, passphrase, normalizeStoredVault);
      return {
        iterations: envelope.iterations,
        unlockedIterations: decrypted.iterations,
        titles: decrypted.vault.items.map((item) => item.title)
      };
    }, PASS_A);
    assert.equal(restoredKdfState.iterations, 600000,
      'restoring a 600,000-iteration backup must preserve its envelope metadata');
    assert.equal(restoredKdfState.unlockedIterations, 600000,
      'restored backup must be decryptable using its original PBKDF2 work factor');
    assert.ok(restoredKdfState.titles.includes('Synthetic KDF fixture'));
    assert.ok(restoredKdfState.titles.includes('KDF iteration-preserving save'));
    await addEntry(kdfRestorePage, 'Post-restore KDF save', 'Writes after restore must use the restored key derivation parameters.', false);
    const postRestoreIterations = await kdfRestorePage.evaluate(() =>
      JSON.parse(localStorage.getItem('contextkey.encrypted.v1')).iterations
    );
    assert.equal(postRestoreIterations, 600000,
      'subsequent saves after restoring a 600,000-iteration backup must not silently revert metadata');
    await kdfRestoreContext.close();
    await kdfContext.close();

    const noWebLocksContext = await browser.newContext(mobile);
    await noWebLocksContext.addInitScript(() => {
      Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
    });
    const noWebLocksPage = await noWebLocksContext.newPage();
    await noWebLocksPage.goto(BASE_URL);
    await noWebLocksPage.locator('#new-pass').fill(PASS_A);
    await noWebLocksPage.locator('#confirm-pass').fill(PASS_A);
    await noWebLocksPage.locator('#create-vault').click();
    await noWebLocksPage.locator('#gate-error').filter({
      hasText: /cannot safely coordinate vault changes between tabs/
    }).waitFor();
    assert.equal(await noWebLocksPage.evaluate(() => localStorage.getItem('contextkey.encrypted.v1')), null,
      'vault creation must not write when atomic cross-tab coordination is unavailable');
    await noWebLocksContext.close();

    const toastLockContext = await browser.newContext(mobile);
    const toastLockPage = await toastLockContext.newPage();
    await createVault(toastLockPage, PASS_A);
    await toastLockPage.evaluate(() => showToast('Transient private-context message'));
    await toastLockPage.locator('#lock-button').click();
    await toastLockPage.locator('#gate').waitFor({ state: 'visible' });
    assert.equal(await toastLockPage.locator('#toast').getAttribute('class'), 'toast',
      'locking must hide a transient message that could contain private context');
    assert.equal(await toastLockPage.locator('#toast').innerText(), '',
      'locking must clear transient toast text');
    await toastLockContext.close();

    const packContext = await browser.newContext({ ...mobile, acceptDownloads: true });
    await packContext.addInitScript(() => {
      window.__contextKeyShareCalls = [];
      window.__cancelContextKeyShare = false;
      Object.defineProperty(Navigator.prototype, 'share', {
        configurable: true,
        value: async function (payload) {
          window.__contextKeyShareCalls.push(payload);
          if (window.__cancelContextKeyShare) throw new DOMException('Share dismissed', 'AbortError');
        }
      });
    });
    const packPage = await packContext.newPage();
    await createVault(packPage, PASS_A);
    await verifyDataIntegrityHelpers(packPage);
    await addEntry(packPage, 'Shareable sample', 'This text is approved for export.', true);
    await addEntry(packPage, 'Private sample', 'This text must stay private.', false);
    await packPage.locator('#library-filter').selectOption('private');
    assert.equal(await packPage.locator('.context-item').count(), 1, 'private filter should show only private entries');
    await packPage.getByText('Private sample', { exact: true }).waitFor();
    await packPage.locator('#library-filter').selectOption('shareable');
    assert.equal(await packPage.locator('.context-item').count(), 1, 'share-ready filter should show only approved entries');
    await packPage.getByText('Shareable sample', { exact: true }).waitFor();
    await packPage.locator('#library-filter').selectOption('all');
    await navigate(packPage, 'share');

    assert.equal(await packPage.locator('#pack-preview').inputValue(), '', 'context pack must start empty');
    assert.equal(await packPage.locator('#share-pack').isDisabled(), true, 'sharing is disabled until an approved pack is selected');
    assert.equal(await packPage.locator('#pack-items [data-pack-id]').count(), 1, 'private entries must not appear in the picker');
    await packPage.locator('#pack-items [data-pack-id]').check();
    const preview = await packPage.locator('#pack-preview').inputValue();
    assert.match(preview, /Shareable sample/);
    assert.doesNotMatch(preview, /Private sample/);
    assert.equal(await packPage.locator('#share-pack').isEnabled(), true, 'a selected approved pack can be handed to an installed app');
    await packPage.locator('#share-pack').click();
    const sharedPayload = await packPage.evaluate(() => window.__contextKeyShareCalls[0]);
    assert.equal(sharedPayload.title, 'ContextKey context pack');
    assert.match(sharedPayload.text, /Shareable sample/);
    assert.doesNotMatch(sharedPayload.text, /Private sample/, 'private context must never enter the share-sheet payload');
    await packPage.evaluate(() => { window.__cancelContextKeyShare = true; });
    await packPage.locator('#share-pack').click();
    await packPage.getByText('Share cancelled. Nothing was sent.').waitFor();
    assert.match(await packPage.locator('#pack-preview').inputValue(), /Shareable sample/,
      'cancelling the share sheet must not clear or mutate the current preview');
    assert.match(preview, /Purpose: General assistant/);
    assert.equal(await packPage.locator('#pack-length').innerText(), `${preview.length} characters`);

    await packPage.locator('#pack-purpose').selectOption('study');
    assert.match(await packPage.locator('#pack-preview').inputValue(), /Purpose: Learning \/ study/);
    await packPage.locator('#clear-selection').click();
    assert.equal(await packPage.locator('#pack-preview').inputValue(), '');
    assert.equal(await packPage.locator('#share-pack').isDisabled(), true,
      'clearing selection must disable the share action');
    await packPage.locator('#select-suggested').click();
    assert.match(await packPage.locator('#pack-preview').inputValue(), /Shareable sample/);

    const [packDownload] = await Promise.all([
      packPage.waitForEvent('download'),
      packPage.locator('#download-pack').click()
    ]);
    assert.match(packDownload.suggestedFilename(), /^contextkey-study-\d{4}-\d{2}-\d{2}\.md$/);

    await packPage.locator('#lock-button').click();
    await packPage.locator('#gate').waitFor({ state: 'visible' });
    assert.equal(await packPage.locator('#pack-preview').inputValue(), '');
    assert.equal(await packPage.locator('#item-name').inputValue(), '');
    assert.equal(await packPage.locator('#item-content').inputValue(), '');
    assert.equal(await packPage.locator('#context-list').innerText(), '');
    await packContext.close();

    const lockRaceContext = await browser.newContext(mobile);
    const lockRacePage = await lockRaceContext.newPage();
    await createVault(lockRacePage, PASS_A);
    await navigate(lockRacePage, 'library');
    await lockRacePage.locator('#item-name').fill('Saved during lock');
    await lockRacePage.locator('#item-content').fill('The save must finish without restoring the unlocked session.');
    await lockRacePage.evaluate(() => {
      const originalPersist = persistVault;
      persistVault = async (...args) => {
        await new Promise((resolve) => setTimeout(resolve, 350));
        return originalPersist(...args);
      };
    });
    await lockRacePage.locator('#item-form button[type="submit"]').click();
    await lockRacePage.waitForFunction(() => isSaving === true);
    await lockRacePage.locator('#lock-button').click();
    assert.equal(await lockRacePage.locator('#app').isVisible(), true,
      'the current save must finish before the vault transitions to its locked screen');
    await lockRacePage.locator('#gate').waitFor({ state: 'visible' });
    await lockRacePage.waitForTimeout(500);
    assert.equal(await lockRacePage.locator('#app').isVisible(), false, 'the app must remain locked after the pending save completes');
    assert.equal(await lockRacePage.locator('#context-list .context-item').count(), 0,
      'a pending save must not repopulate decrypted entry content after locking');
    const persistedTitles = await lockRacePage.evaluate(async (passphrase) => {
      const envelope = JSON.parse(localStorage.getItem('contextkey.encrypted.v1') || 'null');
      if (!envelope) return [];
      const decrypted = await decryptVaultEnvelope(envelope, passphrase, normalizeStoredVault);
      return decrypted.vault.items.map((item) => item.title);
    }, PASS_A);
    assert.ok(persistedTitles.includes('Saved during lock'),
      'the pending save must finish writing its encrypted record before the session is unlocked');
    await lockRacePage.locator('#unlock-pass').fill(PASS_A);
    await lockRacePage.locator('#unlock-vault').click();
    await lockRacePage.locator('#app').waitFor({ state: 'visible' });
    await navigate(lockRacePage, 'library');
    assert.equal(await lockRacePage.getByText('Saved during lock', { exact: true }).count(), 1,
      'the encrypted save should still be available after a deliberate unlock');
    await lockRaceContext.close();

    const xssImportTimestamp = new Date().toISOString();
    const portableFixture = (id, title) => Buffer.from(JSON.stringify({
      format: 'contextkey-context',
      schemaVersion: 1,
      exportedAt: xssImportTimestamp,
      items: [{ id, section: 'About', title, content: 'Private import fixture content.', shareable: false, createdAt: xssImportTimestamp, updatedAt: xssImportTimestamp }]
    }));
    const competingImportContext = await browser.newContext(mobile);
    const competingImportPage = await competingImportContext.newPage();
    await createVault(competingImportPage, PASS_A);
    await competingImportPage.evaluate(() => {
      const originalText = File.prototype.text;
      File.prototype.text = function () {
        const result = originalText.call(this);
        if (this.name === 'slow-first.json') {
          return new Promise((resolve, reject) => setTimeout(() => result.then(resolve, reject), 600));
        }
        return result;
      };
    });
    await competingImportPage.locator('#portable-import-file').setInputFiles({
      name: 'slow-first.json', mimeType: 'application/json',
      buffer: portableFixture('slow-id', 'Stale first file')
    });
    await competingImportPage.locator('#portable-import-file').setInputFiles({
      name: 'fast-second.json', mimeType: 'application/json',
      buffer: portableFixture('fast-id', 'Current second file')
    });
    await competingImportPage.locator('#portable-import-dialog').waitFor({ state: 'visible' });
    assert.equal(await competingImportPage.locator('#portable-import-list').getByText('Current second file').count(), 1,
      'the newest selected JSON file should own the preview');
    await competingImportPage.waitForTimeout(700);
    assert.equal(await competingImportPage.locator('#portable-import-list').getByText('Stale first file').count(), 0,
      'a slower earlier JSON read must not overwrite the newer preview');
    assert.equal(await competingImportPage.locator('#portable-import-list').getByText('Current second file').count(), 1);
    await competingImportPage.locator('#portable-import-cancel').click();
    await competingImportContext.close();

    const portableLockContext = await browser.newContext(mobile);
    const portableLockPage = await portableLockContext.newPage();
    await createVault(portableLockPage, PASS_A);
    await portableLockPage.evaluate(() => {
      const originalText = File.prototype.text;
      File.prototype.text = function () {
        const result = originalText.call(this);
        if (this.name === 'delayed-private.json') {
          return new Promise((resolve, reject) => setTimeout(() => result.then(resolve, reject), 600));
        }
        return result;
      };
    });
    await portableLockPage.locator('#portable-import-file').setInputFiles({
      name: 'delayed-private.json', mimeType: 'application/json',
      buffer: portableFixture('locked-json-id', 'Sensitive JSON preview')
    });
    await portableLockPage.waitForFunction(() => portableImportGeneration > 0);
    await portableLockPage.locator('#lock-button').click();
    await portableLockPage.locator('#gate').waitFor({ state: 'visible' });
    await portableLockPage.waitForTimeout(700);
    assert.equal(await portableLockPage.locator('#portable-import-dialog').isVisible(), false,
      'locking must close a pending JSON import preview');
    assert.equal(await portableLockPage.evaluate(() => pendingPortableItems.length), 0,
      'locking must clear pending JSON import data');
    assert.equal(await portableLockPage.getByText('Sensitive JSON preview').count(), 0,
      'a stale JSON read must not reinsert imported content after lock');
    await portableLockContext.close();

    const markdownLockContext = await browser.newContext(mobile);
    const markdownLockPage = await markdownLockContext.newPage();
    await createVault(markdownLockPage, PASS_A);
    const markdownFixture = '# Sensitive Markdown preview\nPrivate imported note.';
    assert.deepEqual(await markdownLockPage.evaluate((text) => parseMarkdownMemory(text, 'fixture.md'), markdownFixture), [
      { title: 'Sensitive Markdown preview', content: 'Private imported note.', section: 'About', shareable: false }
    ]);
    await markdownLockPage.evaluate(() => {
      const originalText = File.prototype.text;
      File.prototype.text = function () {
        const result = originalText.call(this);
        if (this.name === 'delayed-private.md') {
          return new Promise((resolve, reject) => setTimeout(() => result.then(resolve, reject), 600));
        }
        return result;
      };
    });
    await markdownLockPage.locator('#markdown-import-file').setInputFiles({
      name: 'delayed-private.md', mimeType: 'text/markdown',
      buffer: Buffer.from(markdownFixture)
    });
    await markdownLockPage.waitForFunction(() => markdownImportGeneration > 0);
    await markdownLockPage.locator('#lock-button').click();
    await markdownLockPage.locator('#gate').waitFor({ state: 'visible' });
    await markdownLockPage.waitForTimeout(700);
    assert.equal(await markdownLockPage.locator('#markdown-import-dialog').isVisible(), false,
      'locking must close a pending Markdown import preview');
    assert.equal(await markdownLockPage.evaluate(() => pendingMarkdownItems.length), 0,
      'locking must clear pending Markdown import data');
    assert.equal(await markdownLockPage.getByText('Sensitive Markdown preview').count(), 0,
      'a stale Markdown read must not reinsert imported content after lock');
    await markdownLockContext.close();

    const backupContext = await browser.newContext({ ...mobile, acceptDownloads: true });
    const backupPage = await backupContext.newPage();
    await createVault(backupPage, PASS_B);
    await addEntry(backupPage, 'Restored sample', 'Only the verified backup should replace the vault.', true);
    await navigate(backupPage, 'overview');
    const [backupDownload] = await Promise.all([
      backupPage.waitForEvent('download'),
      backupPage.locator('#backup-button').click()
    ]);
    const backupPath = await backupDownload.path();
    assert.ok(backupPath, 'encrypted backup download should produce a file');
    const backupBuffer = fs.readFileSync(backupPath);
    await backupContext.close();

    const staleRestoreReadContext = await browser.newContext(mobile);
    const staleRestoreReadPage = await staleRestoreReadContext.newPage();
    await createVault(staleRestoreReadPage, PASS_A);
    await addEntry(staleRestoreReadPage, 'Current before stale read', 'A delayed read failure must not disturb this vault.', true);
    await staleRestoreReadPage.evaluate(() => {
      const originalText = File.prototype.text;
      window.__staleRestoreReadStarted = false;
      File.prototype.text = function () {
        if (this.name === 'delayed-stale-failure.ckvault') {
          window.__staleRestoreReadStarted = true;
          return new Promise((resolve, reject) => setTimeout(
            () => reject(new Error('stale restore file read failure')), 700
          ));
        }
        return originalText.call(this);
      };
      const toast = document.getElementById('toast');
      toast.classList.remove('show');
      toast.textContent = '';
    });
    await staleRestoreReadPage.locator('#restore-file').setInputFiles({
      name: 'delayed-stale-failure.ckvault',
      mimeType: 'application/json',
      buffer: Buffer.from('delayed invalid backup')
    });
    await staleRestoreReadPage.waitForFunction(() => window.__staleRestoreReadStarted === true);
    await staleRestoreReadPage.locator('#restore-file').setInputFiles({
      name: 'latest-valid-backup.ckvault',
      mimeType: 'application/json',
      buffer: backupBuffer
    });
    await staleRestoreReadPage.locator('#restore-dialog').waitFor({ state: 'visible' });
    assert.equal(await staleRestoreReadPage.evaluate(() => pendingBackup?.format), 'contextkey-vault',
      'the latest valid backup should own the restore dialog');
    await staleRestoreReadPage.waitForTimeout(800);
    assert.equal(await staleRestoreReadPage.evaluate(() => {
      const toast = document.getElementById('toast');
      return toast.classList.contains('show') && toast.textContent.includes('stale restore file read failure');
    }), false, 'a stale file-read rejection must not replace the active restore UI with an old error');
    await staleRestoreReadPage.locator('#restore-passphrase').fill(PASS_B);
    await staleRestoreReadPage.locator('#verify-backup').click();
    await staleRestoreReadPage.getByRole('heading', { name: 'Backup verified' }).waitFor();
    await staleRestoreReadPage.locator('#cancel-restore').click();
    assert.equal(await staleRestoreReadPage.getByText('Current before stale read', { exact: true }).count(), 1,
      'the current vault must remain intact after a stale rejected file read');
    await staleRestoreReadContext.close();

    const restoreContext = await browser.newContext(mobile);
    const restorePage = await restoreContext.newPage();
    await createVault(restorePage, PASS_A);
    await addEntry(restorePage, 'Current sample', 'This entry must survive a rejected restore.', true);

    await restorePage.locator('#restore-file').setInputFiles({
      name: 'invalid-json.ckvault',
      mimeType: 'application/json',
      buffer: Buffer.from('{not-json')
    });
    await restorePage.locator('#toast').filter({ hasText: /JSON|Unexpected token|valid/i }).waitFor();
    assert.equal(await restorePage.getByText('Current sample', { exact: true }).count(), 1,
      'invalid JSON must not alter the existing vault');

    await restorePage.locator('#restore-file').setInputFiles({
      name: 'unsupported-format.ckvault',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ format: 'other', version: 99 }))
    });
    await restorePage.getByText('This backup uses an unsupported or invalid encryption format.').waitFor();
    assert.equal(await restorePage.getByText('Current sample', { exact: true }).count(), 1,
      'unsupported backup metadata must not alter the existing vault');

    const nonCanonicalEnvelope = JSON.parse(backupBuffer.toString('utf8'));
    nonCanonicalEnvelope.salt = nonCanonicalEnvelope.salt.slice(0, -3) + 'B==';
    await restorePage.locator('#restore-file').setInputFiles({
      name: 'corrupt-base64.ckvault',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(nonCanonicalEnvelope))
    });
    await restorePage.getByText('This backup has invalid encryption data or exceeds the supported size.').waitFor();
    assert.equal(await restorePage.getByText('Current sample', { exact: true }).count(), 1,
      'non-canonical base64 must be rejected before restore verification');

    const malformedBackup = await restorePage.evaluate(async (passphrase) => {
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const key = await deriveKey(passphrase, salt);
      return JSON.stringify(await encryptObject({
        version: 1,
        items: [
          { id: 'valid-entry', section: 'About', title: 'Valid backup entry', content: 'This content must remain intact.', shareable: false, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
          null
        ]
      }, key, salt));
    }, PASS_B);
    await restorePage.locator('#restore-file').setInputFiles({
      name: 'malformed-but-encrypted.ckvault',
      mimeType: 'application/json',
      buffer: Buffer.from(malformedBackup)
    });
    await restorePage.locator('#restore-dialog').waitFor({ state: 'visible' });
    await restorePage.locator('#restore-passphrase').fill(PASS_B);
    await restorePage.locator('#verify-backup').click();
    await restorePage.getByText('Backup entry 2 is invalid or unsupported. No vault data was changed.').waitFor();
    assert.equal(await restorePage.getByText('Current sample', { exact: true }).count(), 1,
      'malformed encrypted backup must not change the current vault');
    await restorePage.locator('#cancel-restore').click();

    await restorePage.locator('#restore-file').setInputFiles({
      name: 'contextkey-test.ckvault',
      mimeType: 'application/json',
      buffer: backupBuffer
    });
    await restorePage.locator('#restore-dialog').waitFor({ state: 'visible' });
    await restorePage.locator('#restore-passphrase').fill('incorrect-passphrase');
    await restorePage.locator('#verify-backup').click();
    await restorePage.getByText('That passphrase did not unlock this backup.').waitFor();
    assert.equal(await restorePage.getByText('Current sample', { exact: true }).count(), 1);

    await restorePage.locator('#restore-passphrase').fill(PASS_B);
    await restorePage.locator('#verify-backup').click();
    await restorePage.locator('#restore-confirm-step').waitFor({ state: 'visible' });
    await restorePage.getByText('This encrypted backup contains 1 entry.').waitFor();

    const sameTabRestoreRaceContext = await browser.newContext(mobile);
    const sameTabRestoreRacePage = await sameTabRestoreRaceContext.newPage();
    await createVault(sameTabRestoreRacePage, PASS_A);
    await addEntry(sameTabRestoreRacePage, 'Same-tab baseline', 'This newer vault must not be overwritten.', true);
    await sameTabRestoreRacePage.evaluate(() => {
      window.__originalDecryptForRestoreRace = decryptVaultEnvelope;
      window.__restoreVerificationStarted = false;
      decryptVaultEnvelope = async (...args) => {
        window.__restoreVerificationStarted = true;
        await new Promise((resolve) => setTimeout(resolve, 500));
        return window.__originalDecryptForRestoreRace(...args);
      };
    });
    await sameTabRestoreRacePage.locator('#restore-file').setInputFiles({
      name: 'same-tab-race.ckvault', mimeType: 'application/json', buffer: backupBuffer
    });
    await sameTabRestoreRacePage.locator('#restore-passphrase').fill(PASS_B);
    await sameTabRestoreRacePage.locator('#verify-backup').click();
    await sameTabRestoreRacePage.waitForFunction(() => window.__restoreVerificationStarted === true);
    const newerSameTabSnapshot = await sameTabRestoreRacePage.evaluate(async (passphrase) => {
      const current = JSON.parse(localStorage.getItem('contextkey.encrypted.v1'));
      const unlocked = await window.__originalDecryptForRestoreRace(current, passphrase, normalizeStoredVault);
      const now = new Date().toISOString();
      const nextVault = {
        version: 1,
        items: [...unlocked.vault.items, {
          id: 'same-tab-newer-entry', section: 'About', title: 'Same-tab newer entry',
          content: 'This write happened during backup verification.', shareable: true,
          createdAt: now, updatedAt: now
        }]
      };
      const serialized = JSON.stringify(await encryptObject(nextVault, unlocked.key, unlocked.salt));
      localStorage.setItem('contextkey.encrypted.v1', serialized);
      return serialized;
    }, PASS_A);
    await sameTabRestoreRacePage.getByRole('heading', { name: 'Backup verified' }).waitFor();
    await sameTabRestoreRacePage.locator('#confirm-restore').click();
    await sameTabRestoreRacePage.locator('#gate').waitFor({ state: 'visible' });
    assert.equal(await sameTabRestoreRacePage.evaluate(() => localStorage.getItem('contextkey.encrypted.v1')), newerSameTabSnapshot,
      'same-tab storage changes during verification must never be overwritten');
    assert.match(await sameTabRestoreRacePage.locator('#gate-error').innerText(), /Vault changed while the backup was being verified/,
      'a same-tab restore conflict must lock the stale session and explain the conflict');
    const sameTabCommittedTitles = await sameTabRestoreRacePage.evaluate(async (passphrase) => {
      const envelope = JSON.parse(localStorage.getItem('contextkey.encrypted.v1'));
      const result = await window.__originalDecryptForRestoreRace(envelope, passphrase, normalizeStoredVault);
      return result.vault.items.map((item) => item.title);
    }, PASS_A);
    assert.ok(sameTabCommittedTitles.includes('Same-tab newer entry'));
    assert.equal(sameTabCommittedTitles.includes('Restored sample'), false);
    await sameTabRestoreRaceContext.close();

    const emptyStorageRestoreContext = await browser.newContext(mobile);
    const emptyStorageRestorePage = await emptyStorageRestoreContext.newPage();
    await createVault(emptyStorageRestorePage, PASS_A);
    await emptyStorageRestorePage.evaluate(() => localStorage.removeItem('contextkey.encrypted.v1'));
    await emptyStorageRestorePage.locator('#restore-file').setInputFiles({
      name: 'restore-into-empty-storage.ckvault', mimeType: 'application/json', buffer: backupBuffer
    });
    await emptyStorageRestorePage.locator('#restore-passphrase').fill(PASS_B);
    await emptyStorageRestorePage.locator('#verify-backup').click();
    await emptyStorageRestorePage.getByRole('heading', { name: 'Backup verified' }).waitFor();
    await emptyStorageRestorePage.locator('#confirm-restore').click();
    await emptyStorageRestorePage.locator('#gate').waitFor({ state: 'visible' });
    await emptyStorageRestorePage.locator('#unlock-pass').fill(PASS_B);
    await emptyStorageRestorePage.locator('#unlock-vault').click();
    await emptyStorageRestorePage.locator('#app').waitFor({ state: 'visible' });
    await navigate(emptyStorageRestorePage, 'library');
    assert.equal(await emptyStorageRestorePage.getByText('Restored sample', { exact: true }).count(), 1,
      'a null initial storage snapshot must be valid when storage remains empty until restore');
    await emptyStorageRestoreContext.close();

    await restorePage.evaluate(() => {
      window.__originalStorageSetItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === 'contextkey.encrypted.v1') throw new DOMException('Storage full', 'QuotaExceededError');
        return window.__originalStorageSetItem.call(this, key, value);
      };
    });
    await restorePage.locator('#confirm-restore').click();
    await restorePage.getByText(/low on browser storage|could not restore this backup/i).waitFor();
    assert.equal(await restorePage.getByText('Current sample', { exact: true }).count(), 1,
      'failed storage write must leave the current vault in memory');
    await restorePage.evaluate(() => { Storage.prototype.setItem = window.__originalStorageSetItem; });
    await restorePage.locator('#confirm-restore').click();
    await restorePage.locator('#gate').waitFor({ state: 'visible' });
    await restorePage.locator('#unlock-pass').fill(PASS_B);
    await restorePage.locator('#unlock-vault').click();
    await restorePage.locator('#app').waitFor({ state: 'visible' });
    await navigate(restorePage, 'library');
    assert.equal(await restorePage.getByText('Restored sample', { exact: true }).count(), 1);
    assert.equal(await restorePage.getByText('Current sample', { exact: true }).count(), 0);
    await restoreContext.close();

    const restoreRaceContext = await browser.newContext(mobile);
    const restoreRacePage = await restoreRaceContext.newPage();
    await createVault(restoreRacePage, PASS_A);
    await restoreRacePage.evaluate(() => {
      const originalDecrypt = decryptVaultEnvelope;
      let calls = 0;
      decryptVaultEnvelope = async (...args) => {
        calls += 1;
        if (calls === 1) await new Promise((resolve) => setTimeout(resolve, 500));
        return originalDecrypt(...args);
      };
    });
    await restoreRacePage.locator('#restore-file').setInputFiles({
      name: 'stale-verification.ckvault',
      mimeType: 'application/json',
      buffer: backupBuffer
    });
    await restoreRacePage.locator('#restore-dialog').waitFor({ state: 'visible' });
    await restoreRacePage.locator('#restore-passphrase').fill(PASS_B);
    await restoreRacePage.locator('#verify-backup').click();
    await restoreRacePage.waitForFunction(() => restoreInProgress === true);
    await restoreRacePage.locator('#cancel-restore').click();
    await restoreRacePage.locator('#restore-dialog').waitFor({ state: 'hidden' });
    await restoreRacePage.locator('#restore-file').setInputFiles({
      name: 'new-verification.ckvault',
      mimeType: 'application/json',
      buffer: backupBuffer
    });
    await restoreRacePage.locator('#restore-dialog').waitFor({ state: 'visible' });
    await restoreRacePage.locator('#restore-passphrase').fill('incorrect-passphrase');
    await restoreRacePage.locator('#verify-backup').click();
    await restoreRacePage.getByText('That passphrase did not unlock this backup.').waitFor();
    await restoreRacePage.waitForTimeout(650);
    assert.equal(await restoreRacePage.locator('#restore-verify-step').isVisible(), true,
      'a stale successful verification must not advance a newly opened restore dialog');
    assert.equal(await restoreRacePage.locator('#restore-confirm-step').isVisible(), false,
      'a stale verification must not enable confirmation for a different restore attempt');
    assert.equal(await restoreRacePage.locator('#restore-error').innerText(),
      'That passphrase did not unlock this backup.',
      'a stale completion must not overwrite the current restore error');
    assert.equal(await restoreRacePage.locator('#verify-backup').isEnabled(), true,
      'the current restore attempt must retain control of its verification button');
    await restoreRaceContext.close();

    const blockedContext = await browser.newContext(mobile);
    await blockedContext.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        get() { throw new DOMException('Storage disabled', 'SecurityError'); }
      });
    });
    const blockedPage = await blockedContext.newPage();
    await blockedPage.goto(BASE_URL);
    await blockedPage.getByText('Browser storage is blocked or unavailable').waitFor();
    assert.equal(await blockedPage.locator('#create-vault').isDisabled(), true);
    await blockedContext.close();

    const failedSaveContext = await browser.newContext(mobile);
    const failedSavePage = await failedSaveContext.newPage();
    await createVault(failedSavePage, PASS_A);
    await failedSavePage.evaluate(() => {
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === 'contextkey.encrypted.v1') throw new DOMException('Storage full', 'QuotaExceededError');
        return original.call(this, key, value);
      };
    });
    await navigate(failedSavePage, 'library');
    await failedSavePage.locator('#item-name').fill('Unsaved sample');
    await failedSavePage.locator('#item-content').fill('This should not appear as a saved entry.');
    await failedSavePage.locator('.share-toggle').click();
    await failedSavePage.locator('#item-form button[type="submit"]').click();
    await failedSavePage.getByText('This device is low on browser storage. Free up space and try again.').waitFor();
    assert.equal(await failedSavePage.locator('.context-item').count(), 0, 'failed write must not commit entry in memory');
    assert.equal(await failedSavePage.locator('#item-name').inputValue(), 'Unsaved sample', 'failed save should preserve the draft for retry');
    await failedSaveContext.close();

    const untrustedContentContext = await browser.newContext(mobile);
    const untrustedContentPage = await untrustedContentContext.newPage();
    await createVault(untrustedContentPage, PASS_A);
    const hostileTitle = '<img src=x onerror="window.__contextKeyXss=1">';
    const hostileContent = '<svg onload="window.__contextKeyXss=2"></svg><script>window.__contextKeyXss=3</script>';
    await addEntry(untrustedContentPage, hostileTitle, hostileContent, true);
    const libraryInjection = await untrustedContentPage.evaluate(() => ({
      elements: document.querySelectorAll('#context-list img, #context-list svg, #context-list script').length,
      titleText: document.querySelector('#context-list h3')?.textContent,
      contentText: document.querySelector('#context-list .context-item p')?.textContent
    }));
    assert.equal(libraryInjection.elements, 0, 'untrusted library text must never create active HTML elements');
    assert.equal(libraryInjection.titleText, hostileTitle, 'library title should be rendered as literal text');
    assert.equal(libraryInjection.contentText, hostileContent, 'library content should be rendered as literal text');
    assert.equal(await untrustedContentPage.evaluate(() => window.__contextKeyXss || 0), 0,
      'library entry text must not execute markup event handlers');

    await navigate(untrustedContentPage, 'share');
    const packInjection = await untrustedContentPage.evaluate(() => ({
      elements: document.querySelectorAll('#pack-items img, #pack-items svg, #pack-items script').length,
      text: document.querySelector('#pack-items')?.textContent || ''
    }));
    assert.equal(packInjection.elements, 0, 'context pack choices must render untrusted values as text');
    assert.ok(packInjection.text.includes(hostileTitle));
    assert.equal(await untrustedContentPage.evaluate(() => window.__contextKeyXss || 0), 0);

    const untrustedPreviewFixtureTimestamp = new Date().toISOString();
    const portableAttackId = 'id"><img src=x onerror="window.__contextKeyXss=4">';
    const portableAttackTitle = 'Portable <img src=x onerror="window.__contextKeyXss=5">';
    const portableAttackContent = 'Imported <svg onload="window.__contextKeyXss=6"></svg>';
    await untrustedContentPage.locator('#portable-import-file').setInputFiles({
      name: 'untrusted-context.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({
        format: 'contextkey-context',
        schemaVersion: 1,
        exportedAt: untrustedPreviewFixtureTimestamp,
        items: [{
          id: portableAttackId, section: 'About', title: portableAttackTitle,
          content: portableAttackContent, shareable: false,
          createdAt: untrustedPreviewFixtureTimestamp, updatedAt: untrustedPreviewFixtureTimestamp
        }]
      }))
    });
    await untrustedContentPage.locator('#portable-import-dialog').waitFor({ state: 'visible' });
    const portableInjection = await untrustedContentPage.evaluate(() => ({
      elements: document.querySelectorAll('#portable-import-list img, #portable-import-list svg, #portable-import-list script').length,
      text: document.querySelector('#portable-import-list')?.textContent || '',
      id: document.querySelector('#portable-import-list [data-import-id]')?.getAttribute('data-import-id')
    }));
    assert.equal(portableInjection.elements, 0, 'portable import preview must not create elements from untrusted IDs or text');
    assert.ok(portableInjection.text.includes(portableAttackTitle));
    assert.equal(portableInjection.id, portableAttackId, 'escaped import IDs must retain their exact data value');
    assert.equal(await untrustedContentPage.evaluate(() => window.__contextKeyXss || 0), 0);
    await untrustedContentPage.locator('#portable-import-cancel').click();

    const markdownAttackTitle = '<svg onload="window.__contextKeyXss=7">';
    const markdownAttackContent = 'Markdown <img src=x onerror="window.__contextKeyXss=8">';
    await untrustedContentPage.locator('#markdown-import-file').setInputFiles({
      name: 'untrusted-notes.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from('# ' + markdownAttackTitle + '\n' + markdownAttackContent)
    });
    await untrustedContentPage.locator('#markdown-import-dialog').waitFor({ state: 'visible' });
    const markdownInjection = await untrustedContentPage.evaluate(() => ({
      elements: document.querySelectorAll('#markdown-import-list img, #markdown-import-list svg, #markdown-import-list script').length,
      title: document.querySelector('#markdown-import-list [data-markdown-title="0"]')?.value || '',
      content: document.querySelector('#markdown-import-list [data-markdown-content="0"]')?.value || ''
    }));
    assert.equal(markdownInjection.elements, 0, 'Markdown preview must render imported content as literal text');
    assert.equal(markdownInjection.title, markdownAttackTitle, 'Markdown heading should remain literal input text');
    assert.equal(markdownInjection.content, markdownAttackContent, 'Markdown content should remain literal textarea text');
    assert.equal(await untrustedContentPage.evaluate(() => window.__contextKeyXss || 0), 0);
    await untrustedContentPage.locator('#markdown-import-cancel').click();
    await untrustedContentContext.close();

    const oversizedContext = await browser.newContext(mobile);
    const oversizedPage = await oversizedContext.newPage();
    await oversizedPage.goto(BASE_URL);
    await oversizedPage.locator('.restore-from-gate').first().click();
    await oversizedPage.locator('#restore-file').setInputFiles({
      name: 'oversized.ckvault',
      mimeType: 'application/json',
      buffer: Buffer.alloc(7 * 1024 * 1024 + 1)
    });
    await oversizedPage.getByText('This backup is larger than the supported 7 MiB limit.').waitFor();
    await oversizedContext.close();

    const offlineContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const offlinePage = await offlineContext.newPage();
    await createVault(offlinePage, PASS_A);
    await offlinePage.evaluate(async () => { await navigator.serviceWorker.ready; });
    await offlinePage.goto(BASE_URL + 'privacy.html');
    await offlinePage.waitForFunction(() => navigator.serviceWorker.controller !== null);
    await offlineContext.setOffline(true);
    await offlinePage.reload();
    assert.match(await offlinePage.title(), /Privacy Policy/, 'offline privacy navigation must not be replaced by the app shell');
    await offlinePage.goto(BASE_URL);
    assert.match(await offlinePage.title(), /ContextKey/, 'the offline app entry point must remain intact');
    await offlineContext.close();

    const responsiveContext = await browser.newContext({ viewport: { width: 360, height: 780 } });
    const responsivePage = await responsiveContext.newPage();
    await createVault(responsivePage, PASS_A);
    assert.equal(await responsivePage.locator('#mobile-menu-toggle').isVisible(), true, 'mobile menu control should be visible at phone widths');
    assert.equal(await responsivePage.locator('#mobile-menu-toggle').getAttribute('aria-expanded'), 'false');
    await responsivePage.locator('#mobile-menu-toggle').click();
    assert.equal(await responsivePage.locator('#mobile-menu-toggle').getAttribute('aria-expanded'), 'true');
    await responsivePage.locator('#mobile-menu-toggle').press('Escape');
    assert.equal(await responsivePage.locator('#mobile-menu-toggle').getAttribute('aria-expanded'), 'false', 'Escape should close the mobile menu');
    assert.equal(await responsivePage.evaluate(() => document.activeElement.id), 'mobile-menu-toggle', 'Escape should return focus to the menu control');
    await navigate(responsivePage, 'library');
    const mobileWidth = await responsivePage.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      content: document.documentElement.scrollWidth
    }));
    assert.ok(mobileWidth.content <= mobileWidth.viewport, 'mobile app must not overflow horizontally');
    await responsivePage.goto(BASE_URL + 'privacy.html');
    assert.match(await responsivePage.title(), /Privacy Policy/);
    assert.ok(await responsivePage.locator('meta[name="description"]').getAttribute('content'));
    const legalWidth = await responsivePage.evaluate(() => ({ viewport: document.documentElement.clientWidth, content: document.documentElement.scrollWidth }));
    assert.ok(legalWidth.content <= legalWidth.viewport, 'privacy page must not overflow horizontally');
    await responsivePage.goto(BASE_URL + 'terms.html');
    assert.match(await responsivePage.title(), /Terms and Conditions/);
    const termsWidth = await responsivePage.evaluate(() => ({ viewport: document.documentElement.clientWidth, content: document.documentElement.scrollWidth }));
    assert.ok(termsWidth.content <= termsWidth.viewport, 'terms page must not overflow horizontally');
    await responsivePage.goto(BASE_URL + '404.html');
    assert.match(await responsivePage.title(), /Page Not Found/);
    const notFoundWidth = await responsivePage.evaluate(() => ({ viewport: document.documentElement.clientWidth, content: document.documentElement.scrollWidth }));
    assert.ok(notFoundWidth.content <= notFoundWidth.viewport, '404 page must not overflow horizontally');
    await responsivePage.goto(BASE_URL);
    await responsivePage.locator('#unlock-pass').fill(PASS_A);
    await responsivePage.locator('#unlock-vault').click();
    await responsivePage.locator('#app').waitFor({ state: 'visible' });

    const responsiveWidths = [320, 360, 390, 430, 700, 701, 768, 980, 1024, 1440];
    for (const width of responsiveWidths) {
      await responsivePage.setViewportSize({ width, height: 900 });
      const dimensions = await responsivePage.evaluate(() => ({
        viewport: document.documentElement.clientWidth,
        content: document.documentElement.scrollWidth
      }));
      assert.ok(dimensions.content <= dimensions.viewport,
        'app must not overflow horizontally at ' + width + 'px');
      assert.equal(await responsivePage.locator('#mobile-menu-toggle').isVisible(), width <= 700,
        'mobile menu visibility must switch at the documented breakpoint (' + width + 'px)');
      for (const view of ['overview', 'library', 'share']) {
        await navigate(responsivePage, view);
        const viewDimensions = await responsivePage.evaluate(() => ({
          viewport: document.documentElement.clientWidth,
          content: document.documentElement.scrollWidth
        }));
        assert.ok(viewDimensions.content <= viewDimensions.viewport,
          view + ' must not overflow horizontally at ' + width + 'px');
      }
    }
    await responsivePage.locator('.topbar .brand').click();
    await responsivePage.locator('#view-overview').waitFor({ state: 'visible' });
    await responsiveContext.close();

    const crossTabContext = await browser.newContext(mobile);
    const primaryTab = await crossTabContext.newPage();
    await createVault(primaryTab, PASS_A);
    await addEntry(primaryTab, 'Cross-tab baseline', 'This entry is shared between same-origin tabs.', false);

    const secondTab = await crossTabContext.newPage();
    await secondTab.goto(BASE_URL);
    await secondTab.locator('#unlock-pass').fill(PASS_A);
    await secondTab.locator('#unlock-vault').click();
    await secondTab.locator('#app').waitFor({ state: 'visible' });
    await navigate(secondTab, 'library');
    await secondTab.locator('#item-name').fill('Update from second tab');
    await secondTab.locator('#item-content').fill('A write in one tab must invalidate the other tab session.');
    await secondTab.locator('#item-form button[type="submit"]').click();
    await secondTab.getByText('Update from second tab', { exact: true }).waitFor();

    await primaryTab.locator('#gate').waitFor({ state: 'visible' });
    assert.equal(await primaryTab.locator('#app').isVisible(), false,
      'a storage update from another tab must lock the stale session');
    assert.equal(await primaryTab.evaluate(() => vault === null && cryptoKey === null), true,
      'the stale tab must clear both decrypted vault state and its CryptoKey');
    assert.equal(await primaryTab.locator('#context-list').innerText(), '',
      'the stale tab must remove decrypted entry content from the DOM');

    await primaryTab.locator('#unlock-pass').fill(PASS_A);
    await primaryTab.locator('#unlock-vault').click();
    await primaryTab.locator('#app').waitFor({ state: 'visible' });

    await navigate(primaryTab, 'overview');
    await primaryTab.evaluate(() => {
      window.__originalDecryptForCrossTabRestore = decryptVaultEnvelope;
      window.__restoreVerificationStarted = false;
      decryptVaultEnvelope = async (...args) => {
        window.__restoreVerificationStarted = true;
        await new Promise((resolve) => setTimeout(resolve, 700));
        return window.__originalDecryptForCrossTabRestore(...args);
      };
    });
    await primaryTab.locator('#restore-file').setInputFiles({
      name: 'cross-tab-race.ckvault', mimeType: 'application/json', buffer: backupBuffer
    });
    await primaryTab.locator('#restore-passphrase').fill(PASS_B);
    await primaryTab.locator('#verify-backup').click();
    await primaryTab.waitForFunction(() => window.__restoreVerificationStarted === true);
    await addEntry(secondTab, 'Cross-tab newer restore guard', 'A peer write during verification must win.', false);
    await primaryTab.locator('#gate').waitFor({ state: 'visible' });
    assert.equal(await primaryTab.locator('#restore-dialog').isVisible(), false,
      'a real cross-tab storage event must cancel and close the pending restore');
    const crossTabRestoreTitles = await secondTab.evaluate(async (passphrase) => {
      const envelope = JSON.parse(localStorage.getItem('contextkey.encrypted.v1'));
      const result = await decryptVaultEnvelope(envelope, passphrase, normalizeStoredVault);
      return result.vault.items.map((item) => item.title);
    }, PASS_A);
    assert.ok(crossTabRestoreTitles.includes('Cross-tab newer restore guard'),
      'the peer tab write must remain the committed vault');
    assert.equal(crossTabRestoreTitles.includes('Restored sample'), false,
      'the pending restore must not overwrite the newer peer vault');

    await primaryTab.locator('#unlock-pass').fill(PASS_A);
    await primaryTab.locator('#unlock-vault').click();
    await primaryTab.locator('#app').waitFor({ state: 'visible' });
    await navigate(primaryTab, 'library');
    await primaryTab.evaluate(() => {
      const originalEncrypt = encryptObject;
      window.__delayedCrossTabWriteStarted = false;
      encryptObject = async (...args) => {
        window.__delayedCrossTabWriteStarted = true;
        await new Promise((resolve) => setTimeout(resolve, 1200));
        return originalEncrypt(...args);
      };
    });
    await primaryTab.locator('#item-name').fill('Stale write from primary tab');
    await primaryTab.locator('#item-content').fill('This delayed write must not replace the newer encrypted snapshot.');
    await primaryTab.locator('#item-form button[type="submit"]').click();
    await primaryTab.waitForFunction(() => window.__delayedCrossTabWriteStarted === true);

    await addEntry(secondTab, 'Newer write from second tab', 'This later encrypted snapshot must win.', false);
    await primaryTab.locator('#gate').waitFor({ state: 'visible' });
    await primaryTab.waitForTimeout(300);
    assert.match(await primaryTab.locator('#gate-error').innerText(), /Vault changed in another tab/,
      'the stale writer should be told that its change was not saved');
    const committedTitles = await secondTab.evaluate(async (passphrase) => {
      const envelope = JSON.parse(localStorage.getItem('contextkey.encrypted.v1') || 'null');
      const result = await decryptVaultEnvelope(envelope, passphrase, normalizeStoredVault);
      return result.vault.items.map((item) => item.title);
    }, PASS_A);
    assert.ok(committedTitles.includes('Newer write from second tab'),
      'the latest cross-tab save must remain in encrypted storage');
    assert.equal(committedTitles.includes('Stale write from primary tab'), false,
      'a stale asynchronous save must never overwrite a newer encrypted snapshot');

    await primaryTab.locator('#unlock-pass').fill(PASS_A);
    await primaryTab.locator('#unlock-vault').click();
    await primaryTab.locator('#app').waitFor({ state: 'visible' });
    await primaryTab.locator('#lock-button').click();
    await primaryTab.locator('#gate').waitFor({ state: 'visible' });
    await secondTab.locator('#gate').waitFor({ state: 'visible' });
    assert.equal(await secondTab.evaluate(() => vault === null && cryptoKey === null), true,
      'a deliberate lock in one tab must clear the peer tab session');
    assert.match(await secondTab.locator('#gate-error').innerText(), /locked from another tab/,
      'the peer tab should explain why it was locked');
    await crossTabContext.close();

    process.stdout.write('ContextKey browser checks passed: explicit sharing, preview, export, lock cleanup, backup verification, restore safety, blocked storage, failed-write rollback, size limits and responsive layout.\n');
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
