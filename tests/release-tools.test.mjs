import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Buffer } from 'node:buffer';
import { createFixture, verifyFixture } from '../scripts/transfer-fixture.mjs';
import { checkVersion, readVersions } from '../scripts/release-tools.mjs';

test('workflows build only for macOS and only the release workflow can publish', () => {
  const ci = readFileSync('.github/workflows/ci.yml', 'utf8');
  const release = readFileSync('.github/workflows/release.yml', 'utf8');
  for (const workflow of [ci, release]) {
    assert.match(workflow, /^permissions:\n {2}contents: read/m);
    for (const runner of workflow.matchAll(/runs-on: (\S+)/g)) assert.match(runner[1], /^(macos-15|ubuntu-24\.04)$/);
  }
  assert.doesNotMatch(ci, /contents: write/, 'CI never writes to the repository');
  assert.doesNotMatch(ci, /tags:/, 'CI does not run on its own for tags; the release workflow calls it');
  assert.match(ci, /universal-apple-darwin|app:build/);
  assert.match(release, /tags: \['v\*'\]/);
  assert.match(release, /uses: \.\/\.github\/workflows\/ci\.yml/, 'a release runs the checks first');
  const publish = release.slice(release.indexOf('  publish:'));
  assert.match(publish, /if: startsWith\(github\.ref, 'refs\/tags\/v'\)/);
  assert.match(publish, /contents: write/);
  assert.equal(release.split('contents: write').length - 1, 1, 'only the publish job may write');
});

test('the release builds without Apple secrets and passes them only to the signing steps', () => {
  const release = readFileSync('.github/workflows/release.yml', 'utf8');
  assert.match(release, /name: Build \(ad-hoc signed\)\n {8}if: steps\.mode\.outputs\.signed != 'true'/);
  assert.match(release, /name: Build \(Developer ID signed and notarized\)\n {8}if: steps\.mode\.outputs\.notarized == 'true'/);
  const adHoc = release.slice(release.indexOf('name: Build (ad-hoc signed)'), release.indexOf('name: Check the built app'));
  assert.doesNotMatch(adHoc, /secrets\./, 'the ad-hoc build gets no secrets');
  const secretsOutsideBuild = release.replace(/ {2}build:[\s\S]*?\n {2}publish:/, '').match(/secrets\.APPLE/g);
  assert.equal(secretsOutsideBuild, null, 'only the build job reads Apple secrets');
});

test('a release tag must match every version in the app', () => {
  mkdirSync('.toolchains', { recursive: true });
  const root = mkdtempSync(path.resolve('.toolchains/version-test-'));
  try {
    mkdirSync(path.join(root, 'src-tauri'));
    const write = (file, text) => writeFileSync(path.join(root, file), text);
    write('package.json', JSON.stringify({ version: '1.2.3' }));
    write('src-tauri/tauri.conf.json', JSON.stringify({ version: '1.2.3' }));
    write('src-tauri/Cargo.toml', '[package]\nname = "drift-app"\nversion = "1.2.3"\n');
    assert.equal(checkVersion('v1.2.3', root), '1.2.3');
    assert.throws(() => checkVersion('v1.2.4', root), /package\.json is 1\.2\.3.*tauri\.conf\.json is 1\.2\.3.*Cargo\.toml is 1\.2\.3/);
    assert.throws(() => checkVersion('1.2.3', root), /not v<major>/);
    assert.throws(() => checkVersion('v1.2', root), /not v<major>/);
    write('src-tauri/Cargo.toml', '[package]\nname = "drift-app"\nversion = "1.2.0"\n');
    assert.throws(() => checkVersion('v1.2.3', root), /Cargo\.toml is 1\.2\.0/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('the app manifests in this repository agree on one version', () => {
  const versions = Object.values(readVersions());
  assert.equal(new Set(versions).size, 1, JSON.stringify(readVersions()));
});

test('manual fixture verifies zero-byte, Unicode, multi-window and small files and catches damage', () => {
  mkdirSync('.toolchains', { recursive: true });
  const temp = mkdtempSync(path.resolve('.toolchains/release-tools-test-'));
  try {
    const source = path.join(temp, 'source');
    const fixture = createFixture(source);
    assert.equal(fixture.count, 12);
    const manifest = JSON.parse(readFileSync(fixture.manifest, 'utf8'));
    assert.equal(manifest.entries.find(entry => entry.path === 'empty.bin').size, 0);
    assert.ok(manifest.entries.find(entry => entry.path === 'nested/multichunk.bin').size > 16 * 1024 * 1024);
    assert.throws(() => createFixture(source), /refusing to overwrite/);
    const received = path.join(temp, 'received');
    cpSync(fixture.files, received, { recursive: true });
    assert.equal(verifyFixture(fixture.manifest, received).passed, true);
    writeFileSync(path.join(received, 'small/0.bin'), Buffer.alloc(1024, 0xff));
    assert.equal(verifyFixture(fixture.manifest, received).passed, false);
    rmSync(path.join(received, 'empty.bin'));
    assert.equal(verifyFixture(fixture.manifest, received).results.find(entry => entry.path === 'empty.bin').passed, false);
    const unsafe = path.join(temp, 'unsafe.json');
    writeFileSync(unsafe, JSON.stringify({ version: 1, entries: [{ path: '../outside', size: 0, sha256: '0'.repeat(64) }] }));
    assert.throws(() => verifyFixture(unsafe, received), /Unsafe/);
  } finally { rmSync(temp, { recursive: true, force: true }); }
});
