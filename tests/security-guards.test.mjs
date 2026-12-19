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
  const a = relativeLuminance(foreground);
  const b = relativeLuminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

test('primary app text and controls meet the configured contrast threshold', () => {
  const colorMatches = [...css.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})/g)];
  const colors = Object.fromEntries(colorMatches.map(([, name, value]) => [name, value]));
  assert.ok(Object.keys(colors).length > 0);
  assert.ok(contrastRatio(colors.text, colors.surface) >= 4.5);
});

test('security headers remain configured for the primary Vercel deployment', () => {
  const headers = vercel.headers?.flatMap((entry) => entry.headers ?? []) ?? [];
  const names = headers.map((entry) => entry.key.toLowerCase());
  assert.ok(names.includes('content-security-policy'));
  assert.ok(names.includes('x-content-type-options'));
});
