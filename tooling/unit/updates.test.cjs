const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const {
  createUpdateChecker,
  createInAppUpdater,
  selectUpdateAsset,
  parseSha256Sums,
  isNewer,
  RELEASE_PAGE
} = require('../../app/electron/updates.cjs');

test('stable versions compare numerically and reject prerelease or invalid tags', () => {
  assert.equal(isNewer('v1.10.0', '1.9.0'), true);
  for (const tag of ['v1.9.0', 'v1.8.9', 'v1.9.1-beta.1', 'latest', 'v1.9']) assert.equal(isNewer(tag, '1.9.0'), false);
});

test('only published stable releases produce a trusted update link', async () => {
  for (const release of [{ tag_name: 'v1.10.0' }, { tag_name: 'v1.10.0', draft: true }, { tag_name: 'v1.10.0', prerelease: true }]) {
    const check = createUpdateChecker('1.9.0', async () => ({ ok: true, json: async () => ({ ...release, html_url: 'https://untrusted.example' }) }));
    const result = await check();
    assert.equal(result.status, release.draft || release.prerelease ? 'unavailable' : 'available');
    if (result.status === 'available') assert.equal(result.url, RELEASE_PAGE);
  }
});

test('network failures do not prevent offline use and manual checks recover', async () => {
  let offline = true, calls = 0;
  const check = createUpdateChecker('1.9.0', async (_url, options) => {
    calls++; assert.ok(options.signal); assert.equal(options.redirect, 'error');
    if (offline) throw new Error('offline');
    return { ok: true, json: async () => ({ tag_name: 'v1.9.0' }) };
  });
  assert.equal((await check()).status, 'unavailable');
  offline = false;
  assert.equal((await check()).status, 'unavailable');
  assert.equal(calls, 1);
  assert.equal((await check(true)).status, 'current');
  assert.equal(calls, 2);
});

test('simultaneous checks share one request and HTTP errors remain unavailable', async () => {
  let calls = 0;
  const check = createUpdateChecker('1.9.0', async () => { calls++; return { ok: false }; });
  const results = await Promise.all([check(), check(), check(true)]);
  assert.equal(calls, 1);
  assert.ok(results.every(result => result.status === 'unavailable'));
});

test('selectUpdateAsset maps platform, architecture and runtime packaging mode', () => {
  assert.deepEqual(selectUpdateAsset('1.15.0', 'win32', 'x64', {}), {
    assetName: 'OmniView-Setup-1.15.0-x64.exe', mode: 'nsis', autoRestart: true
  });
  assert.deepEqual(selectUpdateAsset('1.15.0', 'win32', 'x64', { PORTABLE_EXECUTABLE_FILE: 'C:\\OmniView.exe' }), {
    assetName: 'OmniView-Portable-1.15.0-x64.exe', mode: 'portable', autoRestart: true
  });
  assert.deepEqual(selectUpdateAsset('1.15.0', 'linux', 'x64', { APPIMAGE: '/tmp/OmniView.AppImage' }), {
    assetName: 'OmniView-1.15.0-linux-x86_64.AppImage', mode: 'appimage', autoRestart: true
  });
  assert.deepEqual(selectUpdateAsset('1.15.0', 'linux', 'x64', {}), {
    assetName: 'OmniView-1.15.0-linux-amd64.deb', mode: 'deb', autoRestart: false
  });
  assert.deepEqual(selectUpdateAsset('1.15.0', 'darwin', 'arm64', {}), {
    assetName: 'OmniView-1.15.0-mac-arm64.dmg', mode: 'dmg', autoRestart: false
  });
  assert.deepEqual(selectUpdateAsset('1.15.0', 'darwin', 'x64', {}), {
    assetName: 'OmniView-1.15.0-mac-x64.dmg', mode: 'dmg', autoRestart: false
  });
});

test('parseSha256Sums parses standard sha256sum entries', () => {
  const hash = 'a'.repeat(64);
  const parsed = parseSha256Sums(`${hash.toUpperCase()}  OmniView-Setup-1.15.0-x64.exe\n`);
  assert.equal(parsed.get('OmniView-Setup-1.15.0-x64.exe'), hash);
});

test('createInAppUpdater downloads via trusted GitHub redirect, verifies SHA-256 and prunes stale caches', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'omniview-updater-test-'));
  try {
    await fs.mkdir(path.join(tmp, '1.13.0'), { recursive: true });
    await fs.mkdir(path.join(tmp, '2.0.0'), { recursive: true });
    const payload = Buffer.from('fake-omniview-installer-binary');
    const sha = crypto.createHash('sha256').update(payload).digest('hex');

    const updater = createInAppUpdater({
      currentVersion: '1.14.0',
      updatesDir: tmp,
      platform: 'win32',
      arch: 'x64',
      env: {},
      fetchImpl: async url => {
        if (url.includes('api.github.com')) {
          return { ok: true, status: 200, json: async () => ({ tag_name: 'v1.15.0' }) };
        }
        if (url.endsWith('SHA256SUMS.txt')) {
          return { ok: true, status: 200, text: async () => `${sha}  OmniView-Setup-1.15.0-x64.exe\n` };
        }
        if (url.startsWith('https://github.com/4Raisan/OmniView/releases/download/v1.15.0/')) {
          return {
            ok: false,
            status: 302,
            headers: new Headers({ location: 'https://objects.githubusercontent.com/cdn/OmniView-Setup-1.15.0-x64.exe' })
          };
        }
        if (url === 'https://objects.githubusercontent.com/cdn/OmniView-Setup-1.15.0-x64.exe') {
          return new Response(payload, { status: 200, headers: { 'content-length': String(payload.length) } });
        }
        throw new Error(`Unexpected URL: ${url}`);
      }
    });

    await updater.pruneOldUpdates();
    await assert.rejects(() => fs.access(path.join(tmp, '1.13.0')));
    await fs.access(path.join(tmp, '2.0.0'));

    const checked = await updater.check();
    assert.equal(checked.status, 'available');

    const events = [];
    const ready = await updater.download(s => events.push(s.status));
    assert.equal(ready.status, 'ready');
    assert.equal(ready.mode, 'nsis');
    assert.equal(ready.autoRestart, true);
    assert.ok(events.includes('downloading'));
    assert.ok(events.includes('verifying'));
    assert.equal(events.at(-1), 'ready');
    assert.deepEqual(await fs.readFile(ready.filePath), payload);

    // Re-checking after download preserves ready state.
    assert.equal((await updater.check(true)).status, 'ready');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('createInAppUpdater rejects checksum mismatch and untrusted redirect hosts', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'omniview-updater-bad-'));
  try {
    const payload = Buffer.from('tampered-bytes');
    const badUpdater = createInAppUpdater({
      currentVersion: '1.14.0',
      updatesDir: tmp,
      platform: 'win32',
      arch: 'x64',
      env: {},
      fetchImpl: async url => {
        if (url.includes('api.github.com')) return { ok: true, status: 200, json: async () => ({ tag_name: 'v1.15.0' }) };
        if (url.endsWith('SHA256SUMS.txt')) return { ok: true, status: 200, text: async () => `${'0'.repeat(64)}  OmniView-Setup-1.15.0-x64.exe\n` };
        return new Response(payload, { status: 200 });
      }
    });
    const badResult = await badUpdater.download();
    assert.equal(badResult.status, 'error');
    assert.match(badResult.message, /Checksum verification failed/);
    const leftOvers = await fs.readdir(path.join(tmp, '1.15.0')).catch(() => []);
    assert.equal(leftOvers.length, 0);

    const evilUpdater = createInAppUpdater({
      currentVersion: '1.14.0',
      updatesDir: tmp,
      platform: 'win32',
      arch: 'x64',
      env: {},
      fetchImpl: async url => {
        if (url.includes('api.github.com')) return { ok: true, status: 200, json: async () => ({ tag_name: 'v1.15.0' }) };
        return { ok: false, status: 302, headers: new Headers({ location: 'https://evil.example/payload.exe' }) };
      }
    });
    const evilResult = await evilUpdater.download();
    assert.equal(evilResult.status, 'error');
    assert.match(evilResult.message, /Blocked untrusted update host/);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
