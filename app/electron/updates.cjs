const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const RELEASE_API = 'https://api.github.com/repos/4Raisan/OmniView/releases/latest';
const RELEASE_PAGE = 'https://github.com/4Raisan/OmniView/releases/latest';
const RELEASE_DOWNLOAD_BASE = 'https://github.com/4Raisan/OmniView/releases/download';
const ALLOWED_DOWNLOAD_HOSTS = new Set([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com'
]);
const MAX_UPDATE_BYTES = 200 * 1024 * 1024;
const USER_AGENT = 'OmniView-update-check';

const versionParts = value => /^v?\d+\.\d+\.\d+$/.test(value) ? value.replace(/^v/, '').split('.').map(Number) : null;

function isNewer(candidate, current) {
  const next = versionParts(candidate), installed = versionParts(current);
  if (!next || !installed) return false;
  for (let i = 0; i < 3; i++) {
    if (next[i] !== installed[i]) return next[i] > installed[i];
  }
  return false;
}

function createUpdateChecker(currentVersion, fetchRelease = (...args) => fetch(...args)) {
  let cached, checkedAt = 0, pending;
  return function check(force = false) {
    if (pending) return pending;
    if (!force && cached && Date.now() - checkedAt < 60 * 60 * 1000) return Promise.resolve(cached);
    pending = (async () => {
      try {
        const response = await fetchRelease(RELEASE_API, {
          headers: { Accept: 'application/vnd.github+json', 'User-Agent': USER_AGENT },
          signal: AbortSignal.timeout(8000), redirect: 'error'
        });
        if (!response.ok) throw new Error('Release check unavailable');
        const release = await response.json();
        if (!release || release.draft || release.prerelease || !versionParts(release.tag_name)) throw new Error('Invalid stable release');
        cached = {
          status: isNewer(release.tag_name, currentVersion) ? 'available' : 'current',
          currentVersion,
          latestVersion: release.tag_name.replace(/^v/, ''),
          url: RELEASE_PAGE
        };
      } catch {
        cached = { status: 'unavailable', currentVersion };
      }
      checkedAt = Date.now();
      return cached;
    })().finally(() => { pending = null; });
    return pending;
  };
}

function selectUpdateAsset(version, platform = process.platform, arch = process.arch, env = process.env) {
  if (!versionParts(version)) return null;
  if (platform === 'win32') {
    if (arch !== 'x64') return null;
    if (env?.PORTABLE_EXECUTABLE_FILE) {
      return { assetName: `OmniView-Portable-${version}-x64.exe`, mode: 'portable', autoRestart: true };
    }
    return { assetName: `OmniView-Setup-${version}-x64.exe`, mode: 'nsis', autoRestart: true };
  }
  if (platform === 'linux') {
    if (arch !== 'x64') return null;
    if (env?.APPIMAGE) {
      return { assetName: `OmniView-${version}-linux-x86_64.AppImage`, mode: 'appimage', autoRestart: true };
    }
    return { assetName: `OmniView-${version}-linux-amd64.deb`, mode: 'deb', autoRestart: false };
  }
  if (platform === 'darwin') {
    if (arch === 'arm64') {
      return { assetName: `OmniView-${version}-mac-arm64.dmg`, mode: 'dmg', autoRestart: false };
    }
    if (arch === 'x64') {
      return { assetName: `OmniView-${version}-mac-x64.dmg`, mode: 'dmg', autoRestart: false };
    }
  }
  return null;
}

function parseSha256Sums(text) {
  const map = new Map();
  for (const line of String(text || '').split(/\r?\n/)) {
    const match = /^\s*([a-fA-F0-9]{64})\s+\*?(.+?)\s*$/.exec(line);
    if (match) map.set(match[2].trim(), match[1].toLowerCase());
  }
  return map;
}

async function fetchTrustedDownload(url, fetchImpl = (...args) => fetch(...args), { signal, timeoutMs = 30000, maxRedirects = 4 } = {}) {
  let currentUrl = url;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const parsed = new URL(currentUrl);
    if (parsed.protocol !== 'https:' || !ALLOWED_DOWNLOAD_HOSTS.has(parsed.hostname)) {
      throw new Error(`Blocked untrusted update host: ${parsed.hostname}`);
    }
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
    const response = await fetchImpl(currentUrl, {
      headers: { 'User-Agent': USER_AGENT },
      redirect: 'manual',
      signal: combinedSignal
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel?.().catch(() => {});
      const location = response.headers?.get?.('location');
      if (!location) throw new Error('Update redirect missing Location header.');
      currentUrl = new URL(location, currentUrl).href;
      continue;
    }
    if (!response.ok) {
      throw new Error(`Download failed with status ${response.status}`);
    }
    return response;
  }
  throw new Error('Too many redirects while downloading update.');
}

async function hashFileSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', chunk => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

function createInAppUpdater({
  currentVersion,
  updatesDir,
  platform = process.platform,
  arch = process.arch,
  env = process.env,
  fetchImpl = (...args) => globalThis.fetch(...args)
}) {
  const checkRelease = createUpdateChecker(currentVersion, fetchImpl);
  let state = { status: 'idle', currentVersion, url: RELEASE_PAGE };
  let activeDownload = null;
  let abortController = null;

  async function check(force = false) {
    if (state.status === 'downloading' || state.status === 'verifying') {
      return state;
    }
    const result = await checkRelease(force);
    if (
      result.status === 'available' &&
      state.status === 'ready' &&
      state.latestVersion === result.latestVersion &&
      state.filePath
    ) {
      try {
        await fsp.access(state.filePath);
        return state;
      } catch { /* Redownload if file was removed externally. */ }
    }
    const asset = result.status === 'available' ? selectUpdateAsset(result.latestVersion, platform, arch, env) : null;
    state = {
      ...result,
      ...(asset ? { assetName: asset.assetName, mode: asset.mode, autoRestart: asset.autoRestart } : {})
    };
    return state;
  }

  async function download(onStatus = () => {}) {
    if (activeDownload) return activeDownload;
    const emit = next => {
      state = next;
      onStatus(state);
      return state;
    };

    activeDownload = (async () => {
      abortController = new AbortController();
      let partPath = null;
      try {
        if (state.status !== 'available' && state.status !== 'ready' && state.status !== 'error') {
          await check(true);
        } else if (!state.latestVersion) {
          await check(true);
        }
        if (!state.latestVersion || !isNewer(state.latestVersion, currentVersion)) {
          return state;
        }

        const version = state.latestVersion;
        const asset = selectUpdateAsset(version, platform, arch, env);
        if (!asset) {
          return emit({
            status: 'error',
            currentVersion,
            latestVersion: version,
            message: `In-app updates are not supported on ${platform} (${arch}).`,
            url: RELEASE_PAGE
          });
        }

        const sumsUrl = `${RELEASE_DOWNLOAD_BASE}/v${version}/SHA256SUMS.txt`;
        const sumsResponse = await fetchTrustedDownload(sumsUrl, fetchImpl, { signal: abortController.signal, timeoutMs: 15000 });
        const sums = parseSha256Sums(await sumsResponse.text());
        const expectedHash = sums.get(asset.assetName);
        if (!expectedHash) {
          throw new Error(`Checksum entry for ${asset.assetName} was not found.`);
        }

        const versionDir = path.join(updatesDir, version);
        await fsp.mkdir(versionDir, { recursive: true });
        const targetPath = path.join(versionDir, asset.assetName);

        try {
          if ((await hashFileSha256(targetPath)) === expectedHash) {
            return emit({
              status: 'ready',
              currentVersion,
              latestVersion: version,
              filePath: targetPath,
              assetName: asset.assetName,
              mode: asset.mode,
              autoRestart: asset.autoRestart,
              url: RELEASE_PAGE
            });
          }
        } catch { /* Not cached yet; download fresh copy. */ }

        const downloadUrl = `${RELEASE_DOWNLOAD_BASE}/v${version}/${asset.assetName}`;
        emit({
          status: 'downloading',
          currentVersion,
          latestVersion: version,
          percent: 0,
          receivedBytes: 0,
          totalBytes: 0,
          assetName: asset.assetName,
          mode: asset.mode,
          autoRestart: asset.autoRestart,
          url: RELEASE_PAGE
        });

        const response = await fetchTrustedDownload(downloadUrl, fetchImpl, { signal: abortController.signal, timeoutMs: 120000 });
        const totalBytes = Number(response.headers?.get?.('content-length')) || 0;
        if (totalBytes > MAX_UPDATE_BYTES) {
          throw new Error('Update package exceeds the 200 MB size limit.');
        }

        partPath = `${targetPath}.part`;
        const writer = fs.createWriteStream(partPath);
        const hash = crypto.createHash('sha256');
        let receivedBytes = 0;
        let lastEmitAt = 0;

        const writeChunk = chunk => new Promise((resolve, reject) => {
          receivedBytes += chunk.byteLength;
          if (receivedBytes > MAX_UPDATE_BYTES) {
            reject(new Error('Update package exceeds the 200 MB size limit.'));
            return;
          }
          hash.update(chunk);
          if (writer.write(chunk)) resolve();
          else writer.once('drain', resolve);
        });

        try {
          if (response.body?.getReader) {
            const reader = response.body.getReader();
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              await writeChunk(Buffer.from(value));
              const now = Date.now();
              if (now - lastEmitAt >= 120) {
                lastEmitAt = now;
                const percent = totalBytes ? Math.min(99, Math.round((receivedBytes / totalBytes) * 100)) : 0;
                emit({
                  status: 'downloading',
                  currentVersion,
                  latestVersion: version,
                  percent,
                  receivedBytes,
                  totalBytes,
                  assetName: asset.assetName,
                  mode: asset.mode,
                  autoRestart: asset.autoRestart,
                  url: RELEASE_PAGE
                });
              }
            }
          } else {
            const buf = Buffer.from(await response.arrayBuffer());
            await writeChunk(buf);
          }
          await new Promise((resolve, reject) => {
            writer.on('error', reject);
            writer.end(resolve);
          });
        } catch (err) {
          writer.destroy();
          throw err;
        }

        emit({
          status: 'verifying',
          currentVersion,
          latestVersion: version,
          percent: 100,
          receivedBytes,
          totalBytes: totalBytes || receivedBytes,
          assetName: asset.assetName,
          mode: asset.mode,
          autoRestart: asset.autoRestart,
          url: RELEASE_PAGE
        });

        const actualHash = hash.digest('hex');
        if (actualHash !== expectedHash) {
          throw new Error('Checksum verification failed.');
        }

        await fsp.rename(partPath, targetPath);
        partPath = null;

        return emit({
          status: 'ready',
          currentVersion,
          latestVersion: version,
          filePath: targetPath,
          assetName: asset.assetName,
          mode: asset.mode,
          autoRestart: asset.autoRestart,
          url: RELEASE_PAGE
        });
      } catch (error) {
        if (partPath) await fsp.unlink(partPath).catch(() => {});
        if (abortController?.signal.aborted) {
          const asset = state.latestVersion ? selectUpdateAsset(state.latestVersion, platform, arch, env) : null;
          return emit({
            status: 'available',
            currentVersion,
            latestVersion: state.latestVersion,
            ...(asset || {}),
            url: RELEASE_PAGE
          });
        }
        return emit({
          status: 'error',
          currentVersion,
          latestVersion: state.latestVersion,
          message: error.message || 'Update download failed.',
          url: RELEASE_PAGE
        });
      } finally {
        activeDownload = null;
        abortController = null;
      }
    })();

    return activeDownload;
  }

  function cancel() {
    abortController?.abort();
  }

  async function pruneOldUpdates() {
    let entries;
    try { entries = await fsp.readdir(updatesDir, { withFileTypes: true }); }
    catch { return; }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (!isNewer(entry.name, currentVersion)) {
        await fsp.rm(path.join(updatesDir, entry.name), { recursive: true, force: true }).catch(() => {});
      }
    }
  }

  return {
    getState: () => state,
    check,
    download,
    cancel,
    pruneOldUpdates
  };
}

module.exports = {
  createUpdateChecker,
  createInAppUpdater,
  selectUpdateAsset,
  parseSha256Sums,
  fetchTrustedDownload,
  isNewer,
  RELEASE_PAGE,
  RELEASE_DOWNLOAD_BASE,
  ALLOWED_DOWNLOAD_HOSTS,
  MAX_UPDATE_BYTES
};
