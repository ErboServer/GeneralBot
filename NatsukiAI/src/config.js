function readPositiveInt(name, fallback, min = 1, max = 2147483647) {
  const raw = String(process.env[name] ?? '').trim();
  if (!/^\d+$/.test(raw)) return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) return fallback;
  return Math.min(Math.max(value, min), max);
}

function readNonEmpty(name, fallback = '') {
  const value = String(process.env[name] ?? '').trim();
  return value || fallback;
}

const config = Object.freeze({
  aiUserCooldownMs: readPositiveInt('AI_USER_COOLDOWN_MS', 4000, 0, 3600000),
  aiMaxConcurrent: readPositiveInt('AI_MAX_CONCURRENT', 1, 1, 20),
  aiMaxQueue: readPositiveInt('AI_MAX_QUEUE', 8, 0, 100),
  aiRequestTimeoutMs: readPositiveInt('AI_REQUEST_TIMEOUT_MS', 40000, 5000, 120000),
  webSearchTimeoutMs: readPositiveInt('WEB_SEARCH_TIMEOUT_MS', 10000, 3000, 60000),
  webSearchLimit: readPositiveInt('WEB_SEARCH_LIMIT', 5, 1, 10),
  groqRetries: readPositiveInt('GROQ_RETRIES', 2, 0, 5),
  groqMaxTokens: readPositiveInt('GROQ_MAX_TOKENS', 700, 128, 65536),
  groqMaxTokensCap: readPositiveInt('GROQ_MAX_TOKENS_CAP', 4096, 128, 65536),
  groqModel: readNonEmpty('GROQ_MODEL', 'openai/gpt-oss-20b'),
  groqReasoningEffort: readNonEmpty('GROQ_REASONING_EFFORT', 'low'),
  memoryMaxPerGuild: readPositiveInt('MEMORY_MAX_PER_GUILD', 1000, 10, 10000),
  memoryMaxTextLength: readPositiveInt('MEMORY_MAX_TEXT_LENGTH', 2000, 100, 10000),
  memoryImportMaxBytes: readPositiveInt('MEMORY_IMPORT_MAX_BYTES', 1048576, 1024, 10485760),
  discordToken: String(process.env.DISCORD_TOKEN ?? '').trim(),
  clientId: String(process.env.CLIENT_ID ?? '').trim(),
  guildId: String(process.env.GUILD_ID ?? '').trim(),
  groqApiKey: String(process.env.GROQ_API_KEY ?? '').trim()
});

function validateStartup() {
  const missing = [];
  if (!config.discordToken) missing.push('DISCORD_TOKEN');
  if (!config.clientId) missing.push('CLIENT_ID');
  if (!config.groqApiKey) missing.push('GROQ_API_KEY');
  if (missing.length) {
    throw new Error(`必須の環境変数が未設定です: ${missing.join(', ')}`);
  }
  const invalid = [];
  if (!/^\d{17,20}$/.test(config.clientId)) invalid.push('CLIENT_ID');
  if (config.guildId && !/^\d{17,20}$/.test(config.guildId)) invalid.push('GUILD_ID');
  if (invalid.length) throw new Error(`環境変数の形式が正しくありません: ${invalid.join(', ')}`);
  if (config.groqMaxTokens > config.groqMaxTokensCap) {
    throw new Error('GROQ_MAX_TOKENS は GROQ_MAX_TOKENS_CAP 以下にしてください。');
  }
}

module.exports = { config, validateStartup };
