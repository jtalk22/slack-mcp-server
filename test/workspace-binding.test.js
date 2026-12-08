import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, utimesSync } from 'node:fs';
import { tmpdir, platform } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { pbkdf2Sync, createCipheriv } from 'node:crypto';
import { runInNewContext } from 'node:vm';

const sandbox = mkdtempSync(join(tmpdir(), 'slack-workspace-test-'));
process.env.HOME = sandbox;
process.env.USERPROFILE = sandbox;
process.env.SLACK_MCP_TEAM_ID = 'TWORK';
process.env.SLACK_MCP_PROFILE = 'work';
process.env.SLACK_MCP_MIN_REQUEST_INTERVAL_MS = '0';
const store = await import('../lib/token-store.js');
const { slackAPI, checkTokenHealth } = await import('../lib/slack-client.js');
const { handleRefreshTokens, handleHealthCheck } = await import('../lib/handlers.js');
const A = 'xoxc-111-222-333-' + 'a'.repeat(40);
const B = 'xoxc-444-555-666-' + 'b'.repeat(40);
const STALE = 'xoxc-111-222-333-' + 'c'.repeat(40);
const APP_A = 'xoxp-111-222-333-' + 'a'.repeat(40);
const APP_B = 'xoxp-444-555-666-' + 'b'.repeat(40);
const COOKIE = 'xoxd-synthetic-cookie';
const password = 'synthetic-safe-storage';
const realFetch = globalThis.fetch;
let calls, keychain, sessions, chromeBase, log;
const canExtract = platform() === 'darwin' && spawnSync('sqlite3', ['--version']).status === 0;
const extractionTest = { skip: !canExtract };
const quiet = { error() {} };

beforeEach(() => {
  delete process.env.SLACK_TOKEN;
  delete process.env.SLACK_COOKIE;
  delete process.env.SLACK_MCP_XOXP_TOKEN;
  delete process.env.SLACK_MCP_XOXC_TOKEN;
  delete process.env.SLACK_MCP_XOXD_TOKEN;
  process.env.SLACK_MCP_TOKEN_STORAGE = 'file';
  process.env.SLACK_MCP_EXTRACTION_MODE = 'leveldb';
  process.env.SLACK_MCP_CHROME_PROFILE = 'Default';
  chromeBase = mkdtempSync(join(sandbox, 'chrome-'));
  process.env.SLACK_MCP_CHROME_USER_DATA_DIR = chromeBase;
  log = join(chromeBase, 'Default', 'Local Storage', 'leveldb', '000001.log');
  for (const path of [store.TOKEN_FILE, store.META_FILE]) rmSync(path, { force: true });
  store._resetMemoryTokensForTests();
  store._resetExtractionErrorForTests();
  store.invalidateWorkspaceValidation();
  keychain = new Map();
  store._setKeychainAdapterForTests({ available: () => true, get: key => keychain.get(key), set: (key, value) => { keychain.set(key, value); return true; } });
  store._setSafeStorageAdapterForTests({ getKey: () => password });
  // Even accidental fallback cannot drive the real browser in these tests.
  store._setChromeScriptAdapterForTests(() => { throw new Error('No synthetic tabs'); });
  sessions = new Map([
    [A, { ok: true, team_id: 'TWORK' }],
    [B, { ok: true, team_id: 'TOTHER' }],
    [STALE, { ok: false, error: 'token_expired' }],
    [APP_A, { ok: true, team_id: 'TWORK' }],
    [APP_B, { ok: true, team_id: 'TOTHER' }],
  ]);
  calls = [];
  globalThis.fetch = async (url, options) => {
    const token = options.headers.Authorization.replace('Bearer ', '');
    calls.push({ url, token, cookie: options.headers.Cookie, headers: options.headers });
    assert.ok([A, B, STALE, APP_A, APP_B].includes(token), 'only synthetic credentials may be used');
    const result = url.endsWith('/auth.test') ? sessions.get(token) : { ok: true };
    return { ok: true, json: async () => result };
  };
});
after(() => { globalThis.fetch = realFetch; rmSync(sandbox, { recursive: true, force: true }); });

function buildChrome(tokens) {
  mkdirSync(join(chromeBase, 'Default', 'Local Storage', 'leveldb'), { recursive: true });
  const key = pbkdf2Sync(password, 'saltysalt', 1003, 16, 'sha1');
  const cipher = createCipheriv('aes-128-cbc', key, Buffer.alloc(16, ' '));
  const blob = Buffer.concat([Buffer.from('v10'), cipher.update(COOKIE), cipher.final()]).toString('hex');
  execFileSync('sqlite3', [join(chromeBase, 'Default', 'Cookies'),
    `CREATE TABLE cookies (host_key TEXT, name TEXT, encrypted_value BLOB); INSERT INTO cookies VALUES ('.slack.com', 'd', X'${blob}');`]);
  writeFileSync(log, tokens.join(' '));
}
function stored(token) { store.saveToFile(token, COOKIE); }
function persistedToken() { return JSON.parse(readFileSync(store.TOKEN_FILE)).SLACK_TOKEN; }

for (const source of ['environment', 'file', 'keychain', 'legacy migration']) {
  test(`${source} credentials are verified before use or migration`, async () => {
    if (source === 'environment') { process.env.SLACK_TOKEN = B; process.env.SLACK_COOKIE = COOKIE; }
    if (source === 'file') stored(B);
    if (source === 'keychain' || source === 'legacy migration') {
      process.env.SLACK_MCP_TOKEN_STORAGE = 'keychain-only';
      if (source === 'keychain') {
        keychain.set('token', B);
        keychain.set('cookie', COOKIE);
      } else {
        stored(B);
      }
    }
    await assert.rejects(store.loadTokensReadOnly(), { code: 'workspace_mismatch' });
    assert.equal(calls.length, 1);
    if (source === 'legacy migration') {
      assert.equal(keychain.get('token'), undefined);
      assert.equal(persistedToken(), B);
    }
  });
}

test('rejected legacy file does not hide valid Keychain credentials and leaves the file untouched', async () => {
  process.env.SLACK_MCP_TOKEN_STORAGE = 'keychain-only';
  keychain.set('token', A);
  keychain.set('cookie', COOKIE);
  stored(B);

  const creds = await store.loadTokensReadOnly();
  assert.equal(creds.source, 'keychain');
  assert.equal(creds.token, A);
  assert.equal(keychain.get('token'), A);
  assert.equal(persistedToken(), B);
  assert.equal(store.getStorageInfo().plaintext_file_present, true);
});

test('rejected legacy file preserves Keychain workspace_validation_failed instead of triggering extraction', async () => {
  process.env.SLACK_MCP_TOKEN_STORAGE = 'keychain-only';
  keychain.set('token', A);
  keychain.set('cookie', COOKIE);
  stored(B);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    const token = options.headers.Authorization.replace('Bearer ', '');
    if (token === A && url.endsWith('/auth.test')) {
      throw new Error('network down');
    }
    return originalFetch(url, options);
  };

  await assert.rejects(store.loadTokens(false, quiet), { code: 'workspace_validation_failed' });
  assert.equal(store.getLastExtractionError(), null);
});

test('concurrent saveTokens wins over an in-flight legacy migration', async () => {
  const A2 = 'xoxc-111-222-333-' + 'd'.repeat(40);
  sessions.set(A2, { ok: true, team_id: 'TWORK' });
  process.env.SLACK_MCP_TOKEN_STORAGE = 'keychain-only';
  stored(A);

  let releaseLegacyValidation;
  const legacyValidationStarted = new Promise(resolve => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url, options) => {
      const token = options.headers.Authorization.replace('Bearer ', '');
      if (token === A && url.endsWith('/auth.test')) {
        resolve();
        await new Promise(done => { releaseLegacyValidation = done; });
      }
      if (token === A2) {
        calls.push({ url, token, cookie: options.headers.Cookie, headers: options.headers });
        return { ok: true, json: async () => ({ ok: true, team_id: 'TWORK' }) };
      }
      return originalFetch(url, options);
    };
  });

  const loadPromise = store.loadTokensReadOnly();
  await legacyValidationStarted;

  // A newer valid credential is saved to Keychain while legacy validation is awaiting.
  await store.saveTokens(A2, COOKIE);
  const metaAfterSave = JSON.parse(readFileSync(store.META_FILE, 'utf8'));
  // Even if the plaintext file were left behind (failed unlink), migration must not overwrite A2.
  stored(A);

  releaseLegacyValidation();
  const creds = await loadPromise;
  assert.equal(creds.token, A2);
  assert.equal(keychain.get('token'), A2);
  assert.equal(JSON.parse(readFileSync(store.META_FILE, 'utf8')).updated_at, metaAfterSave.updated_at);
});

test('manual saves reject wrong or expired credentials without changing storage or memory', async () => {
  await store.saveTokens(A, COOKIE);
  const before = readFileSync(store.TOKEN_FILE, 'utf8');
  for (const [token, code] of [[B, 'workspace_mismatch'], [STALE, 'workspace_auth_failed']]) {
    await assert.rejects(store.saveTokens(token, COOKIE), { code });
    assert.equal(readFileSync(store.TOKEN_FILE, 'utf8'), before);
    assert.equal(store.getStorageInfo().unpersisted_fresh_tokens, false);
  }
});

test('each changed credential pair is validated, including a changed cookie', async () => {
  await store.saveTokens(A, COOKIE);
  await store.loadTokensReadOnly();
  assert.equal(calls.length, 1);
  store.saveToFile(A, 'xoxd-new-synthetic-cookie');
  await store.loadTokensReadOnly();
  assert.equal(calls.length, 2);
  stored(B);
  await assert.rejects(store.loadTokensReadOnly(), { code: 'workspace_mismatch' });
});

test('unverifiable identity fails closed without exposing raw response or transport errors', async () => {
  stored(A);
  for (const fetch of [
    async () => { throw new Error(A); },
    async () => ({ ok: false }),
    async () => ({ ok: true, json: async () => { throw new Error(A); } }),
    async () => ({ ok: true, json: async () => ({ ok: true }) }),
  ]) {
    globalThis.fetch = fetch;
    await assert.rejects(store.loadTokensReadOnly(), error => {
      assert.ok(error.code.startsWith('workspace_'));
      assert.equal(error.message.includes(A), false);
      return true;
    });
  }
  assert.equal(persistedToken(), A);
});

test('environment mismatch blocks business API calls and health reports the mismatch', async () => {
  process.env.SLACK_TOKEN = B; process.env.SLACK_COOKIE = COOKIE;
  await assert.rejects(slackAPI('chat.postMessage', { text: 'must not send' }), { code: 'workspace_mismatch' });
  const health = JSON.parse((await handleHealthCheck()).content[0].text);
  assert.equal(health.code, 'workspace_mismatch');
  assert.ok(calls.every(call => call.url.endsWith('/auth.test')));
});

test('app tokens are validated without a Cookie header and mismatch does not trigger Chrome extraction', async () => {
  await store.saveTokens(APP_A, null);
  assert.equal(calls.length, 1);
  assert.equal('Cookie' in calls[0].headers, false);
  await assert.rejects(store.saveTokens(APP_B, null), { code: 'workspace_mismatch' });
  assert.equal(persistedToken(), APP_A);

  process.env.SLACK_MCP_XOXP_TOKEN = APP_B;
  await assert.rejects(store.loadTokens(false, quiet), { code: 'workspace_mismatch' });
  assert.equal(store.getLastExtractionError(), null);
  delete process.env.SLACK_MCP_XOXP_TOKEN;

  store.saveToFile(APP_B, null);
  await assert.rejects(store.loadTokens(false, quiet), { code: 'workspace_mismatch' });
  assert.equal(store.getLastExtractionError(), null);
  await assert.rejects(store.loadTokens(true, quiet), { code: 'workspace_mismatch' });
  assert.equal(store.getLastExtractionError(), null);
});

test('korotovsky environment credential mismatch fails closed without triggering Chrome extraction', async () => {
  process.env.SLACK_MCP_XOXC_TOKEN = B;
  process.env.SLACK_MCP_XOXD_TOKEN = COOKIE;
  await assert.rejects(store.loadTokens(false, quiet), { code: 'workspace_mismatch' });
  assert.equal(store.getLastExtractionError(), null);
});

for (const tokens of [[A, B, STALE], [B, STALE, A]]) {
  test(`refresh selects the intended workspace regardless of token order (${tokens[0] === A ? 'A first' : 'B first'})`, extractionTest, async () => {
    buildChrome(tokens);
    stored(B);
    for (let i = 0; i < 3; i++) {
      const credentials = await store.loadTokens(true, quiet);
      assert.equal(credentials.token, A);
      assert.equal(persistedToken(), A);
      assert.equal(store.getLastExtractionError(), null);
      writeFileSync(log, [...tokens].reverse().join(' '));
    }
  });
}

test('candidate scan continues into older files and skips duplicate expired tokens', extractionTest, async () => {
  buildChrome([A]);
  utimesSync(log, 1, 1);
  writeFileSync(join(chromeBase, 'Default', 'Local Storage', 'leveldb', '000002.log'), `${B} ${STALE} ${STALE}`);
  assert.equal((await store.extractFromChrome()).token, A);
  assert.deepEqual(calls.map(call => call.token), [STALE, B, A]);
});

test('failed repeated refresh leaves known credentials untouched; network failure stops the scan', extractionTest, async () => {
  buildChrome([B, STALE]);
  await store.saveTokens(A, COOKIE);
  const before = readFileSync(store.TOKEN_FILE, 'utf8');
  for (let i = 0; i < 3; i++) assert.equal(await store.loadTokens(true, quiet), null);
  assert.equal(readFileSync(store.TOKEN_FILE, 'utf8'), before);
  let attempts = 0;
  globalThis.fetch = async () => { attempts++; throw new Error('offline'); };
  assert.equal(await store.extractFromChrome(), null);
  assert.equal(attempts, 1);
  assert.equal(store.getLastExtractionError().code, 'workspace_validation_failed');
});

test('automatic recovery replaces a mismatched store before any business request', extractionTest, async () => {
  buildChrome([A, B]); stored(B);
  await slackAPI('conversations.list', {}, { logger: quiet });
  assert.equal(persistedToken(), A);
  assert.ok(calls.filter(call => !call.url.endsWith('/auth.test')).every(call => call.token === A));
});

test('manual refresh and proactive refresh retain the binding', extractionTest, async () => {
  buildChrome([A, B]); stored(B);
  const result = JSON.parse((await handleRefreshTokens()).content[0].text);
  assert.equal(result.code, 'refreshed');
  assert.equal(persistedToken(), A);
  writeFileSync(store.TOKEN_FILE, JSON.stringify({ SLACK_TOKEN: A, SLACK_COOKIE: COOKIE, updated_at: '2020-01-01T00:00:00Z' }));
  assert.equal((await checkTokenHealth(quiet)).refreshed, true);
  assert.equal(persistedToken(), A);
});

test('AppleScript fallback reads the configured team even when it is not the first team', extractionTest, async () => {
  buildChrome([B]);
  process.env.SLACK_MCP_EXTRACTION_MODE = 'auto';
  store._setChromeScriptAdapterForTests(script => {
    const js = script.match(/execute t javascript "(.*)"/)[1];
    const localStorage = { localConfig_v2: JSON.stringify({ teams: { TOTHER: { token: B }, TWORK: { token: A } } }) };
    return JSON.stringify([B]) + '\n' + runInNewContext(js, { localStorage, window: {} });
  });
  const result = await store.extractFromChrome();
  assert.equal(result.token, A);
  assert.equal(result.extraction_mode, 'applescript');
});

test('AppleScript execution failures preserve normalized extraction error instead of apple_events_javascript_disabled', extractionTest, async () => {
  buildChrome([]);
  process.env.SLACK_MCP_EXTRACTION_MODE = 'applescript';
  store._setChromeScriptAdapterForTests(() => {
    throw new Error('Command failed: osascript timed out after 8000ms');
  });
  assert.equal(await store.extractFromChrome(), null);
  assert.equal(store.getLastExtractionError()?.code, 'chrome_extraction_timeout');
});

test('AppleScript wrong-workspace fallback cannot overwrite a good store', extractionTest, async () => {
  buildChrome([]);
  process.env.SLACK_MCP_EXTRACTION_MODE = 'applescript';
  store._setChromeScriptAdapterForTests(() => JSON.stringify([B]));
  await store.saveTokens(A, COOKIE);
  assert.equal(await store.loadTokens(true, quiet), null);
  assert.equal(persistedToken(), A);
});

test('a verified refresh can survive a persistence failure in memory without accepting a later mismatch', extractionTest, async () => {
  buildChrome([A, B]);
  process.env.SLACK_MCP_TOKEN_STORAGE = 'keychain-only';
  keychain.set('token', B); keychain.set('cookie', COOKIE);
  store._setKeychainAdapterForTests({ available: () => true, get: key => keychain.get(key), set: () => false });
  assert.equal((await store.loadTokens(true, quiet)).token, A);
  assert.equal((await store.loadTokensReadOnly()).source, 'memory');
  await assert.rejects(store.saveTokens(B, COOKIE), { code: 'workspace_mismatch' });
  assert.equal((await store.loadTokensReadOnly()).token, A);
  assert.equal(existsSync(store.TOKEN_FILE), false);
});

test('auth-failure retry refreshes only to the bound workspace', extractionTest, async () => {
  buildChrome([A, B]);
  sessions.set(STALE, { ok: true, team_id: 'TWORK' });
  await store.saveTokens(STALE, COOKIE);
  sessions.set(STALE, { ok: false, error: 'token_expired' });
  const authFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    if (!url.endsWith('/auth.test') && options.headers.Authorization === `Bearer ${STALE}`) {
      return { ok: true, json: async () => ({ ok: false, error: 'token_expired' }) };
    }
    return authFetch(url, options);
  };
  await slackAPI('conversations.list', {}, { logger: quiet });
  assert.equal(persistedToken(), A);
  assert.ok(calls.filter(call => !call.url.endsWith('/auth.test')).every(call => call.token === A));
});

test('invalid workspace IDs fail at module load', () => {
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(new URL('../lib/token-store.js', import.meta.url).href)})`], {
    env: { ...process.env, SLACK_MCP_TEAM_ID: 'not a team' }, encoding: 'utf8',
  });
  assert.notEqual(child.status, 0);
  assert.match(child.stderr, /Invalid SLACK_MCP_TEAM_ID/);
});

test('concurrent refreshes share selection and never return a different workspace', extractionTest, async () => {
  buildChrome([A, B]);
  const [first, second] = await Promise.all([store.extractFromChrome(), store.extractFromChrome()]);
  assert.equal(first.token, A);
  assert.deepEqual(first, second);
  assert.deepEqual(calls.map(call => call.token), [B, A]);
});

test('a second namespace bound to the other team selects its own session from the same Chrome profile', extractionTest, async () => {
  buildChrome([B, A]);
  await store.saveTokens(A, COOKIE);
  process.env.SLACK_MCP_TEAM_ID = 'TOTHER';
  process.env.SLACK_MCP_PROFILE = 'other';
  let other;
  try {
    other = await import('../lib/token-store.js?other-workspace');
  } finally {
    process.env.SLACK_MCP_TEAM_ID = 'TWORK';
    process.env.SLACK_MCP_PROFILE = 'work';
  }
  other._setSafeStorageAdapterForTests({ getKey: () => password });
  other._setChromeScriptAdapterForTests(() => { throw new Error('No synthetic tabs'); });
  assert.equal((await other.loadTokens(true, quiet)).token, B);
  assert.equal(JSON.parse(readFileSync(other.TOKEN_FILE)).SLACK_TOKEN, B);
  assert.equal(persistedToken(), A);
});
