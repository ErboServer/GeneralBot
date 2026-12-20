const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { config } = require('./config');

const bundledDataDir = path.join(__dirname, '..', 'data');
const dataDir = path.resolve(process.env.DATA_DIR || bundledDataDir);
const settingsPath = path.join(dataDir, 'settings.json');
const memoryPath = path.join(dataDir, 'memory.json');

function ensureDataDir() {
  fs.mkdirSync(dataDir, { recursive: true });
}

function backupCorruptFile(filePath) {
  try {
    const backupPath = `${filePath}.corrupt-${Date.now()}`;
    fs.copyFileSync(filePath, backupPath);
  } catch {}
}

function ensureFile(filePath, fallback) {
  ensureDataDir();
  if (fs.existsSync(filePath)) return;
  const seedPath = path.join(bundledDataDir, path.basename(filePath));
  if (path.resolve(seedPath) !== path.resolve(filePath) && fs.existsSync(seedPath)) {
    fs.copyFileSync(seedPath, filePath);
    return;
  }
  writeJson(filePath, fallback);
}

function readJson(filePath, fallback) {
  ensureFile(filePath, fallback);
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw.trim()) return fallback;
    return JSON.parse(raw);
  } catch (error) {
    backupCorruptFile(filePath);
    console.error(`JSON読み込みに失敗したため初期データを使用します: ${path.basename(filePath)}`, error);
    writeJson(filePath, fallback);
    return fallback;
  }
}

function writeJson(filePath, value) {
  ensureDataDir();
  const temporaryPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  const payload = `${JSON.stringify(value, null, 2)}\n`;
  try {
    fs.writeFileSync(temporaryPath, payload, 'utf8');
    fs.renameSync(temporaryPath, filePath);
  } catch (error) {
    try { fs.rmSync(temporaryPath, { force: true }); } catch {}
    throw error;
  }
}

function normalizeGuildId(guildId) {
  const value = String(guildId ?? '').trim();
  return /^\d{17,20}$/.test(value) ? value : null;
}

function normalizeSettings(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { guilds: {} };
  if (!data.guilds || typeof data.guilds !== 'object' || Array.isArray(data.guilds)) data.guilds = {};
  return data;
}

function normalizeStoredMemory(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const text = String(entry.text ?? '').trim();
  if (!text) return null;
  const tags = Array.isArray(entry.tags)
    ? [...new Set(entry.tags.map((tag) => String(tag ?? '').trim()).filter(Boolean))]
    : [];
  const parsedDate = Date.parse(String(entry.createdAt ?? ''));
  const createdAt = Number.isFinite(parsedDate) ? new Date(parsedDate).toISOString() : new Date().toISOString();
  return {
    id: /^[a-z0-9-]{8,80}$/i.test(String(entry.id ?? '')) ? String(entry.id) : crypto.randomUUID(),
    text,
    tags,
    source: String(entry.source ?? 'manual').trim().slice(0, 40) || 'manual',
    createdAt
  };
}

function normalizeMemoryData(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { guilds: {} };
  if (!data.guilds || typeof data.guilds !== 'object' || Array.isArray(data.guilds)) data.guilds = {};
  for (const [guildId, memories] of Object.entries(data.guilds)) {
    data.guilds[guildId] = Array.isArray(memories)
      ? memories.map(normalizeStoredMemory).filter(Boolean).slice(-config.memoryMaxPerGuild)
      : [];
  }
  return data;
}

function createId() {
  return crypto.randomUUID();
}

function getSettings() {
  return normalizeSettings(readJson(settingsPath, { guilds: {} }));
}

function saveSettings(data) {
  writeJson(settingsPath, normalizeSettings(data));
}

function getGuildSettings(guildId) {
  const id = normalizeGuildId(guildId);
  if (!id) return {};
  const data = getSettings();
  if (!data.guilds[id] || typeof data.guilds[id] !== 'object') data.guilds[id] = {};
  return data.guilds[id];
}

function setAiChannel(guildId, channelId) {
  const id = normalizeGuildId(guildId);
  const channel = String(channelId ?? '').trim();
  if (!id || !/^\d{17,20}$/.test(channel)) return false;
  const data = getSettings();
  data.guilds[id] ??= {};
  data.guilds[id].aiChannelId = channel;
  saveSettings(data);
  return true;
}

function clearAiChannel(guildId) {
  const id = normalizeGuildId(guildId);
  if (!id) return false;
  const data = getSettings();
  data.guilds[id] ??= {};
  delete data.guilds[id].aiChannelId;
  saveSettings(data);
  return true;
}

function getAiChannel(guildId) {
  return getGuildSettings(guildId).aiChannelId ?? null;
}

function getMemoryData() {
  return normalizeMemoryData(readJson(memoryPath, { guilds: {} }));
}

function saveMemoryData(data) {
  writeJson(memoryPath, normalizeMemoryData(data));
}

function getMemories(guildId) {
  const id = normalizeGuildId(guildId);
  if (!id) return [];
  const data = getMemoryData();
  if (!Array.isArray(data.guilds[id])) data.guilds[id] = [];
  return data.guilds[id];
}

function addMemory(guildId, entry) {
  const id = normalizeGuildId(guildId);
  if (!id) return null;
  const data = getMemoryData();
  data.guilds[id] ??= [];
  if (data.guilds[id].length >= config.memoryMaxPerGuild) return null;
  const text = String(entry?.text ?? '').trim();
  if (!text || text.length > config.memoryMaxTextLength) return null;
  const memory = normalizeStoredMemory({
    id: createId(),
    text,
    tags: Array.isArray(entry?.tags)
      ? [...new Set(entry.tags.map((tag) => String(tag ?? '').trim().slice(0, 40)).filter(Boolean))].slice(0, 10)
      : [],
    source: entry?.source,
    createdAt: new Date().toISOString()
  });
  if (!memory) return null;
  data.guilds[id].push(memory);
  saveMemoryData(data);
  return memory;
}

function removeMemory(guildId, memoryId) {
  const id = normalizeGuildId(guildId);
  const target = String(memoryId ?? '').trim();
  if (!id || !target) return false;
  const data = getMemoryData();
  data.guilds[id] ??= [];
  const before = data.guilds[id].length;
  data.guilds[id] = data.guilds[id].filter((memory) => memory.id !== target);
  if (before === data.guilds[id].length) return false;
  saveMemoryData(data);
  return true;
}

function clearMemories(guildId) {
  const id = normalizeGuildId(guildId);
  if (!id) return false;
  const data = getMemoryData();
  data.guilds[id] = [];
  saveMemoryData(data);
  return true;
}

function normalizeText(input) {
  return String(input ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function charBigrams(input) {
  const text = normalizeText(input).replace(/\s+/g, '');
  const grams = new Set();
  for (let i = 0; i < text.length - 1; i += 1) grams.add(text.slice(i, i + 2));
  return grams;
}

function scoreMemory(query, memory) {
  const q = normalizeText(query);
  if (!q) return 0;
  const normalizedMemory = normalizeText(`${memory.text} ${(memory.tags || []).join(' ')}`);
  let score = 0;
  if (normalizedMemory === q) score += 100;
  if (normalizedMemory.includes(q)) score += 50;
  if (normalizeText(memory.text).includes(q)) score += 25;

  const qTokens = new Set(q.split(' ').filter(Boolean));
  const mTokens = new Set(normalizedMemory.split(' ').filter(Boolean));
  for (const token of qTokens) if (mTokens.has(token)) score += 10;

  const qBigrams = charBigrams(q);
  if (qBigrams.size) {
    const mBigrams = charBigrams(normalizedMemory);
    let overlap = 0;
    for (const gram of qBigrams) if (mBigrams.has(gram)) overlap += 1;
    score += Math.min(30, overlap * 2);
  }

  for (const tag of memory.tags || []) {
    const normalizedTag = normalizeText(tag);
    if (normalizedTag && (normalizedTag.includes(q) || q.includes(normalizedTag))) score += 15;
  }
  return score;
}

function searchMemories(guildId, query, limit = 6) {
  const memories = getMemories(guildId);
  const safeLimit = Math.min(Math.max(Number(limit) || 6, 1), 20);
  return memories
    .map((memory) => ({ memory, score: scoreMemory(query, memory) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || String(b.memory.createdAt).localeCompare(String(a.memory.createdAt)))
    .slice(0, safeLimit)
    .map((item) => item.memory);
}

module.exports = {
  getGuildSettings,
  setAiChannel,
  clearAiChannel,
  getAiChannel,
  getMemories,
  addMemory,
  removeMemory,
  clearMemories,
  searchMemories
};
