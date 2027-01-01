const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const http = require('node:http');
const os = require('node:os');
const { createInterface } = require('node:readline');
const { createHealthServer } = require('./health-server');

require('dotenv').config({ path: path.join(__dirname, '.env'), override: false });

const ROOT = __dirname;
const AI_DIR = path.join(ROOT, 'NatsukiAI');
const PYTHON_PACKAGES_DIR = path.join(ROOT, 'python-packages');
const DISCORD_AUTH_STATE_FILE = process.env.DISCORD_AUTH_STATE_FILE || path.join(os.tmpdir(), 'natsuki-discord-auth-state.json');
const DISCORD_LOGIN_SPACING_MS = 60000;
const DISCORD_CLOUDFLARE_COOLDOWN_MS = 15 * 60 * 1000;
const DISCORD_MAX_CLOUDFLARE_COOLDOWN_MS = 6 * 60 * 60 * 1000;
const PYTHON = process.platform === 'win32'
  ? (process.env.PYTHON_EXECUTABLE || path.join(ROOT, '.venv', 'Scripts', 'python.exe'))
  : (process.env.PYTHON_EXECUTABLE || detectPythonExecutable());
const NODE_DEPENDENCIES = ['discord.js', 'dotenv', 'openai'];
const MANAGED_ENV_KEYS = new Set([
  'TOKEN1',
  'TOKEN2',
  'TOKEN3',
  'DISCORD_TOKEN',
  'STATUS_DISCORD_TOKEN',
  'CLIENT_ID',
  'GUILD_ID',
  'GROQ_API_KEY',
  'GROQ_MODEL',
  'GROQ_RETRIES',
  'GROQ_MAX_TOKENS',
  'GROQ_MAX_TOKENS_CAP',
  'GROQ_REASONING_EFFORT',
  'AI_USER_COOLDOWN_MS',
  'AI_MAX_CONCURRENT',
  'AI_MAX_QUEUE',
  'AI_REQUEST_TIMEOUT_MS',
  'WEB_SEARCH_TIMEOUT_MS',
  'WEB_SEARCH_LIMIT',
  'MEMORY_MAX_PER_GUILD',
  'MEMORY_MAX_TEXT_LENGTH',
  'MEMORY_IMPORT_MAX_BYTES',
  'CHANNEL_ID',
  'MESSAGE_ID',
  'PORT',
  'DATA_DIR',
  'DISCORD_AUTH_STATE_FILE',
  'DISCORD_LOGIN_INITIAL_DELAY_SECONDS',
  'DISCORD_LOGIN_NOT_BEFORE'
]);

const children = new Map();
let statusRuntime = null;
let aiRuntime = null;
let shuttingDown = false;
let shutdownTimer = null;
let exitCode = 0;
const healthState = {
  phase: 'starting',
  general: 'starting',
  status: 'starting',
  ai: 'starting',
  shuttingDown: false,
  startedAt: Date.now()
};
const generalReadyBots = new Set();
const generalFailedBots = new Set();
let discordLoginQueue = Promise.resolve();

function log(message) {
  console.log(`[Manager] ${message}`);
}

function sleep(milliseconds) {
  return new Promise(resolve => setTimeout(resolve, Math.max(0, milliseconds)));
}

function readDiscordAuthState() {
  try {
    const state = JSON.parse(fs.readFileSync(DISCORD_AUTH_STATE_FILE, 'utf8'));
    if (state && typeof state === 'object' && !Array.isArray(state)) return state;
  } catch {}
  return {
    next_login_at_ms: 0,
    cooldown_until_ms: 0,
    cloudflare_strikes: 0
  };
}

function writeDiscordAuthState(state) {
  const directory = path.dirname(DISCORD_AUTH_STATE_FILE);
  fs.mkdirSync(directory, { recursive: true });
  const temporaryPath = `${DISCORD_AUTH_STATE_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(temporaryPath, JSON.stringify(state));
  fs.renameSync(temporaryPath, DISCORD_AUTH_STATE_FILE);
}

function findDiscordHttpStatus(error) {
  const seen = new Set();
  let current = error;
  while (current && !seen.has(current)) {
    seen.add(current);
    const candidates = [
      current.status,
      current.statusCode,
      current.response?.status,
      current.rawError?.status
    ];
    for (const candidate of candidates) {
      const status = Number(candidate);
      if (Number.isInteger(status) && status >= 400 && status <= 599) return status;
    }
    const message = String(current.message || '');
    const match = message.match(/(?:HTTP\s*)?(429|5\d\d)\b/);
    if (match) return Number(match[1]);
    current = current.cause || current.original || null;
  }
  return 0;
}

function getDiscordErrorSummary(error) {
  const status = findDiscordHttpStatus(error);
  if (status === 429) {
    const response = error?.response;
    const headers = response?.headers || {};
    const cfRay = headers.get?.('cf-ray') || headers['cf-ray'] || 'unknown';
    const contentType = headers.get?.('content-type') || headers['content-type'] || 'unknown';
    const message = String(error?.message || '');
    const html = /<!doctype\s+html|<html\b|cloudflare/i.test(message) || (/html/i.test(contentType) && /cloudflare/i.test(String(headers.get?.('server') || headers.server || '')));
    return `HTTP 429 (${html ? 'HTML/Cloudflare疑い' : 'rate limit'}, content-type=${contentType}, cf-ray=${cfRay})`;
  }
  if (status) return `HTTP ${status} (${error?.name || 'Discord error'})`;
  const message = String(error?.message || error || '').replace(/\s+/g, ' ').slice(0, 180);
  return message || 'unknown error';
}

async function runWithDiscordLoginGate(label, action) {
  const previous = discordLoginQueue;
  let release;
  discordLoginQueue = new Promise(resolve => {
    release = resolve;
  });
  await previous;

  try {
    while (!shuttingDown) {
      const state = readDiscordAuthState();
      const now = Date.now();
      const waitUntil = Math.max(
        Number(state.next_login_at_ms) || 0,
        Number(state.cooldown_until_ms) || 0
      );
      const waitMilliseconds = waitUntil - now;
      if (waitMilliseconds <= 0) break;
      log(`${label}: Discordログインを共通制限により${Math.ceil(waitMilliseconds / 1000)}秒待機します。`);
      await sleep(Math.min(waitMilliseconds, DISCORD_MAX_CLOUDFLARE_COOLDOWN_MS));
    }

    if (shuttingDown) throw new Error('Service is shutting down.');

    const state = readDiscordAuthState();
    state.next_login_at_ms = Date.now() + DISCORD_LOGIN_SPACING_MS;
    writeDiscordAuthState(state);

    try {
      const result = await action();
      const latest = readDiscordAuthState();
      latest.cloudflare_strikes = 0;
      if ((Number(latest.cooldown_until_ms) || 0) <= Date.now()) latest.cooldown_until_ms = 0;
      writeDiscordAuthState(latest);
      return result;
    } catch (error) {
      if (findDiscordHttpStatus(error) === 429) {
        const message = String(error?.message || '');
        const response = error?.response;
        const headers = response?.headers || {};
        const contentType = String(headers.get?.('content-type') || headers['content-type'] || '');
        const server = String(headers.get?.('server') || headers.server || '');
        const cfRay = String(headers.get?.('cf-ray') || headers['cf-ray'] || 'unknown');
        const html = /<!doctype\\s+html|<html\\b/i.test(message)
          || (/html/i.test(contentType) && /cloudflare/i.test(server));
        const latest = readDiscordAuthState();
        const strikes = Number(latest.cloudflare_strikes) || 0;
        const retryAfterValue = headers.get?.('retry-after') || headers['retry-after'] || '';
        const retryAfterSeconds = Number(retryAfterValue);
        const retryAfterDate = Date.parse(String(retryAfterValue));
        const retryAfterMs = Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
          ? retryAfterSeconds * 1000
          : Number.isFinite(retryAfterDate)
            ? Math.max(0, retryAfterDate - Date.now())
            : 0;
        const fallbackCooldown = html
          ? Math.min(DISCORD_CLOUDFLARE_COOLDOWN_MS * (2 ** Math.min(strikes, 8)), DISCORD_MAX_CLOUDFLARE_COOLDOWN_MS)
          : 60000;
        const cooldown = Math.max(retryAfterMs, fallbackCooldown);
        if (html) latest.cloudflare_strikes = strikes + 1;
        latest.cooldown_until_ms = Math.max(Number(latest.cooldown_until_ms) || 0, Date.now() + cooldown);
        latest.next_login_at_ms = Math.max(Number(latest.next_login_at_ms) || 0, latest.cooldown_until_ms);
        writeDiscordAuthState(latest);
        log(`${label}: Discord HTTP 429を検出しました。応答詳細を記録し、全Botのログインを${Math.ceil(cooldown / 1000)}秒停止します (content-type=${contentType || 'unknown'}, server=${server || 'unknown'}, cf-ray=${cfRay})。`);
      }
      throw error;
    }
  } finally {
    release();
  }
}

function startManagedDiscordRuntime(label, healthKey, startRuntime, setRuntime) {
  const task = (async () => {
    let delay = 60000;
    while (!shuttingDown) {
      try {
        const runtime = await runWithDiscordLoginGate(label, startRuntime);
        if (shuttingDown) {
          runtime?.stop?.('shutdown');
          return;
        }
        setRuntime(runtime);
        watchDiscordReady(runtime.client, healthKey);
        log(`${label} の起動処理が完了しました。Gateway接続を監視します。`);
        return;
      } catch (error) {
        if (shuttingDown) return;
        healthState[healthKey] = 'reconnecting';
        updateReadiness();
        const state = readDiscordAuthState();
        const cooldownRemaining = Math.max(0, (Number(state.cooldown_until_ms) || 0) - Date.now());
        const waitMilliseconds = Math.max(delay, cooldownRemaining);
        log(`${label} のログインに失敗しました (${getDiscordErrorSummary(error)})。${Math.ceil(waitMilliseconds / 1000)}秒後に再試行します。`);
        await sleep(waitMilliseconds);
        delay = Math.min(delay * 2, 30 * 60 * 1000);
      }
    }
  })();

  task.catch(error => {
    log(`${label} の監視タスクでエラーが発生しました: ${getDiscordErrorSummary(error)}`);
    healthState[healthKey] = 'reconnecting';
    updateReadiness();
  });

  return task;
}

function updateReadiness() {
  const ready = healthState.general === 'connected'
    && healthState.status === 'connected'
    && healthState.ai === 'connected';
  if (ready) healthState.phase = 'ready';
  else if (healthState.phase === 'ready') healthState.phase = 'degraded';
}

function watchDiscordReady(client, key) {
  const markReady = () => {
    healthState[key] = 'connected';
    updateReadiness();
  };
  const markDisconnected = () => {
    healthState[key] = 'reconnecting';
    updateReadiness();
  };

  if (client.isReady()) markReady();
  else client.once('clientReady', markReady);

  client.on('shardDisconnect', markDisconnected);
  client.on('shardReconnecting', markDisconnected);
  client.on('shardResume', markReady);
}

const HTTP_PORT = Number(process.env.PORT || 10000);
if (!Number.isInteger(HTTP_PORT) || HTTP_PORT < 1 || HTTP_PORT > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535.');
}

const httpServer = createHealthServer(() => healthState);
httpServer.on('error', error => {
  log(`HTTPサーバーでエラーが発生しました: ${error.message}`);
  exitCode = 1;
  shutdown('HTTP server error');
});
httpServer.listen(HTTP_PORT, '0.0.0.0', () => {
  log(`HTTP server listening on 0.0.0.0:${HTTP_PORT}`);
});

function forwardOutput(name, stream, method) {
  const lines = createInterface({ input: stream });
  lines.on('line', line => method(`[${name}] ${line}`));
}

function detectPythonExecutable() {
  const candidates = ['python3', 'python'];
  for (const candidate of candidates) {
    const result = spawnSync(candidate, ['--version'], { encoding: 'utf8', windowsHide: true });
    if (!result.error && result.status === 0) return candidate;
  }
  return candidates[0];
}

function fileHash(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function runInstallStep(label, command, args, cwd, env = process.env) {
  return new Promise((resolve, reject) => {
    log(`${label} をインストールしています...`);
    const child = spawn(command, args, {
      cwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      shell: process.platform === 'win32'
    });

    forwardOutput(label, child.stdout, log);
    forwardOutput(label, child.stderr, message => console.error(`[Manager] ${message}`));

    child.once('error', error => reject(new Error(`${label} を実行できません: ${error.message}`)));
    child.once('close', code => {
      if (code === 0) {
        log(`${label} のインストールが完了しました。`);
        resolve();
      } else {
        reject(new Error(`${label} のインストールに失敗しました (exit=${code ?? 'null'})`));
      }
    });
  });
}

function hasNodeDependencies() {
  return NODE_DEPENDENCIES.every(dependency => {
    try {
      require.resolve(dependency, { paths: [ROOT] });
      return true;
    } catch {
      return false;
    }
  });
}

async function ensureNodeDependencies() {
  const packagePath = path.join(ROOT, 'package.json');
  if (!fs.existsSync(packagePath)) throw new Error(`package.json が見つかりません: ${packagePath}`);

  const packageHash = fileHash(packagePath);
  const markerPath = path.join(ROOT, '.natsuki-dependencies.sha256');
  if (hasNodeDependencies()) {
    if (!fs.existsSync(markerPath) || fs.readFileSync(markerPath, 'utf8').trim() !== packageHash) {
      fs.writeFileSync(markerPath, `${packageHash}\n`);
    }
    log('Node.js依存関係は準備済みです。');
    return;
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error('本番環境のNode.js依存関係が不足しています。Dockerイメージのビルドを確認してください。');
  }

  const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  await runInstallStep(
    '共有Node.js依存関係',
    npmCommand,
    ['install', '--prefix', ROOT, '--omit=dev', '--no-audit', '--no-fund'],
    ROOT,
    { ...process.env, npm_config_audit: 'false', npm_config_fund: 'false', npm_config_update_notifier: 'false' }
  );

  if (!hasNodeDependencies()) {
    throw new Error('Node.js依存関係を確認できません。npm install の結果を確認してください。');
  }
  fs.writeFileSync(markerPath, `${packageHash}\n`);
}

function hasPythonDependencies() {
  const env = { ...process.env };
  if (process.platform !== 'win32') {
    env.PYTHONPATH = [PYTHON_PACKAGES_DIR, process.env.PYTHONPATH].filter(Boolean).join(path.delimiter);
  }
  const result = spawnSync(PYTHON, ['-c', 'import discord, dotenv'], {
    encoding: 'utf8',
    windowsHide: true,
    env
  });
  return !result.error && result.status === 0;
}

async function ensurePythonDependencies() {
  const requirementsPath = path.join(ROOT, 'requirements.txt');
  if (!fs.existsSync(requirementsPath)) throw new Error(`requirements.txt が見つかりません: ${requirementsPath}`);

  const requirementsHash = fileHash(requirementsPath);
  const markerPath = path.join(PYTHON_PACKAGES_DIR, '.natsuki-requirements.sha256');
  if (hasPythonDependencies()) {
    fs.mkdirSync(PYTHON_PACKAGES_DIR, { recursive: true });
    if (!fs.existsSync(markerPath) || fs.readFileSync(markerPath, 'utf8').trim() !== requirementsHash) {
      fs.writeFileSync(markerPath, `${requirementsHash}\n`);
    }
    log('NatsukiGeneral のPython依存関係は準備済みです。');
    return;
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error('本番環境のPython依存関係が不足しています。Dockerイメージのビルドを確認してください。');
  }

  const pipCheck = spawnSync(PYTHON, ['-m', 'pip', '--version'], { encoding: 'utf8', windowsHide: true });
  if (pipCheck.error || pipCheck.status !== 0) {
    log('Python pip が見つからないため ensurepip を試します。');
    const ensurePip = spawnSync(PYTHON, ['-m', 'ensurepip', '--upgrade'], { encoding: 'utf8', windowsHide: true });
    if (ensurePip.error || ensurePip.status !== 0) {
      const detail = ensurePip.stderr || ensurePip.stdout || ensurePip.error?.message || 'ensurepip failed';
      throw new Error(`Python pip を利用できません。ホスティング環境に pip を含むPythonを用意してください: ${String(detail).trim()}`);
    }
  }

  fs.mkdirSync(PYTHON_PACKAGES_DIR, { recursive: true });
  const pythonInstallArgs = [
    '-m', 'pip', 'install',
    '--disable-pip-version-check',
    '--no-warn-script-location',
    '--upgrade'
  ];
  if (process.platform !== 'win32') pythonInstallArgs.push('--target', PYTHON_PACKAGES_DIR);
  pythonInstallArgs.push('-r', requirementsPath);

  await runInstallStep(
    'NatsukiGeneral のPython依存関係',
    PYTHON,
    pythonInstallArgs,
    ROOT,
    { ...process.env, PIP_DISABLE_PIP_VERSION_CHECK: '1' }
  );

  if (!hasPythonDependencies()) {
    throw new Error('Python依存関係のインストール後も discord / dotenv を確認できません。');
  }
  fs.writeFileSync(markerPath, `${requirementsHash}\n`);
}

async function ensureDependencies() {
  log('依存関係を確認します。');
  await ensureNodeDependencies();
  await ensurePythonDependencies();
  log('すべての依存関係が準備できました。');
}

function createGeneralEnv() {
  const env = { ...process.env };
  for (const key of MANAGED_ENV_KEYS) delete env[key];
  for (const key of ['TOKEN1', 'TOKEN2', 'TOKEN3']) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  env.DISCORD_AUTH_STATE_FILE = DISCORD_AUTH_STATE_FILE;
  env.DISCORD_LOGIN_INITIAL_DELAY_SECONDS = '0';
  if (process.platform !== 'win32') {
    env.PYTHONPATH = [PYTHON_PACKAGES_DIR, process.env.PYTHONPATH].filter(Boolean).join(path.delimiter);
  }
  return env;
}

function launchGeneral() {
  const child = spawn(PYTHON, ['-u', 'status.py'], {
    cwd: ROOT,
    env: createGeneralEnv(),
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true
  });

  children.set('NatsukiGeneral (TOKEN1-3)', child);
  healthState.general = 'connecting';
  forwardOutput('NatsukiGeneral (TOKEN1-3)', child.stdout, line => {
    const match = line.match(/\|\sINFO\s\|\sstatus\s\|\sBOT_STATE\|(TOKEN[123])\|(ready|disconnected|failed)$/);
    if (match) {
      if (match[2] === 'ready') {
        generalReadyBots.add(match[1]);
        generalFailedBots.delete(match[1]);
      } else {
        generalReadyBots.delete(match[1]);
        if (match[2] === 'failed') generalFailedBots.add(match[1]);
      }
      healthState.general = generalReadyBots.size === 3
        ? 'connected'
        : generalFailedBots.size > 0
          ? 'failed'
          : 'reconnecting';
      updateReadiness();
    }
    log(line);
  });
  forwardOutput('NatsukiGeneral (TOKEN1-3)', child.stderr, message => console.error(`[Manager] ${message}`));

  child.once('error', error => {
    log(`NatsukiGeneral の起動に失敗しました: ${error.message}`);
    exitCode = 1;
    shutdown('NatsukiGeneral startup error');
  });

  child.once('close', (code, signal) => {
    children.delete('NatsukiGeneral (TOKEN1-3)');
    log(`NatsukiGeneral (TOKEN1-3) 終了 (code=${code ?? 'null'}, signal=${signal ?? 'none'})`);
    if (!shuttingDown) {
      exitCode = code && code !== 0 ? code : 1;
      shutdown('NatsukiGeneral process ended');
    } else if (children.size === 0) {
      finishShutdown();
    }
  });

  log(`NatsukiGeneral (TOKEN1-3) を起動しました (PID: ${child.pid ?? '起動待ち'})`);
}

function finishShutdown() {
  if (shutdownTimer) {
    clearTimeout(shutdownTimer);
    shutdownTimer = null;
  }
  log('すべてのBOTが終了しました。');
  if (httpServer.listening) {
    httpServer.close(() => process.exit(exitCode));
    httpServer.closeAllConnections?.();
  } else {
    process.exit(exitCode);
  }
}

function shutdown(reason) {
  if (shuttingDown) return;
  shuttingDown = true;
  healthState.shuttingDown = true;
  healthState.phase = 'stopping';
  log(`停止処理を開始します (${reason})`);

  if (statusRuntime) {
    try {
      statusRuntime.stop(reason);
    } catch (error) {
      log(`NatsukiServerStatus の停止に失敗しました: ${error.message}`);
    }
    statusRuntime = null;
  }

  if (aiRuntime) {
    try {
      aiRuntime.stop(reason);
    } catch (error) {
      log(`NatsukiAI の停止に失敗しました: ${error.message}`);
    }
    aiRuntime = null;
  }

  for (const [name, child] of children) {
    if (child.exitCode === null && !child.killed) {
      log(`${name} に終了シグナルを送信します。`);
      try {
        child.kill('SIGINT');
      } catch (error) {
        log(`${name} の終了シグナル送信に失敗しました: ${error.message}`);
      }
    }
  }

  if (children.size === 0) {
    finishShutdown();
    return;
  }

  shutdownTimer = setTimeout(() => {
    for (const [name, child] of children) {
      if (child.exitCode === null) {
        log(`${name} が終了しないため強制終了します。`);
        try {
          child.kill('SIGTERM');
        } catch {}
      }
    }
    setTimeout(() => {
      if (children.size > 0) process.exit(1);
    }, 3000).unref();
  }, 10000);
  shutdownTimer.unref();
}

async function bootstrapAndLaunch() {
  try {
    healthState.phase = 'preparing';
    await ensureDependencies();
    if (shuttingDown) return;

    healthState.phase = 'starting-bots';

    const defaultLoginNotBefore = Date.parse('2027-01-01T17:45:00Z');
    const configuredLoginNotBefore = process.env.DISCORD_LOGIN_NOT_BEFORE
      ? Date.parse(process.env.DISCORD_LOGIN_NOT_BEFORE)
      : defaultLoginNotBefore;
    if (Number.isFinite(configuredLoginNotBefore) && configuredLoginNotBefore > Date.now()) {
      const waitMilliseconds = configuredLoginNotBefore - Date.now();
      log(`Discordの一時制限に対応するため、全Botの初回ログインをあと${Math.ceil(waitMilliseconds / 1000)}秒停止します。`);
      await sleep(waitMilliseconds);
    }

    const { startServerStatus } = require('./NatsukiServerStatus/serverstatus.js');
    const { startAiBot } = require('./NatsukiAI/index.js');

    startManagedDiscordRuntime(
      'NatsukiServerStatus',
      'status',
      () => startServerStatus({
        token: process.env.STATUS_DISCORD_TOKEN,
        channelId: process.env.CHANNEL_ID,
        messageId: process.env.MESSAGE_ID
      }),
      runtime => { statusRuntime = runtime; }
    );

    startManagedDiscordRuntime(
      'NatsukiAI',
      'ai',
      () => startAiBot(),
      runtime => { aiRuntime = runtime; }
    );

    launchGeneral();
    updateReadiness();
    log('5つのBOTの起動処理を開始しました。Discordログインは共通キューで順番に実行します。');
    log('HTTPヘルスチェック: /healthz');
    log('HTTP準備状態: /readyz');
  } catch (error) {
    log(`起動に失敗しました: ${error.stack || error.message}`);
    exitCode = 1;
    shutdown('startup failure');
  }
}

process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', error => {
  console.error('[Manager] 未処理のPromise拒否:', error);
  exitCode = 1;
  shutdown('unhandledRejection');
});
process.on('uncaughtException', error => {
  console.error('[Manager] 未処理の例外:', error);
  exitCode = 1;
  shutdown('uncaughtException');
});

bootstrapAndLaunch();
