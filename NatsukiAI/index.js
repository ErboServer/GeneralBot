const fs = require('node:fs');
const path = require('node:path');
const dotenv = require('dotenv');
dotenv.config({ path: path.join(__dirname, '.env') });

const {
  Client,
  Collection,
  Events,
  GatewayIntentBits
} = require('discord.js');
const { lowMemoryCache } = require('../discord-cache');
const { askAI } = require('./src/ai');
const { getAiChannel } = require('./src/store');
const { sendLongMessage, sendReply } = require('./src/respond');
const { replaceMentions, neutralizeMentions, getNoMentions } = require('./src/mentions');
const { searchWeb, shouldUseWebSearch } = require('./src/web');
const { config, validateStartup } = require('./src/config');
const { CooldownLimiter, ConcurrencyLimiter } = require('./src/limit');

async function startAiBot() {
  validateStartup();

  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent
    ],
    makeCache: lowMemoryCache,
    allowedMentions: getNoMentions()
  });

  client.commands = new Collection();
  const recentMessages = new Map();
  const cooldownLimiter = new CooldownLimiter(config.aiUserCooldownMs);
  const aiLimiter = new ConcurrencyLimiter(config.aiMaxConcurrent, config.aiMaxQueue);
  let shuttingDown = false;

  function loadCommands() {
    const commandsPath = path.join(__dirname, 'commands');
    const commandFiles = fs.readdirSync(commandsPath).filter(file => file.endsWith('.js')).sort();
    for (const file of commandFiles) {
      const filePath = path.join(commandsPath, file);
      const command = require(filePath);
      if (!command?.data?.name || typeof command.execute !== 'function') {
        throw new Error(`コマンドの読み込みに失敗しました: ${file}`);
      }
      client.commands.set(command.data.name, command);
    }
  }

  function cleanMentions(content, botId) {
    const value = String(content ?? '');
    if (!botId) return value.replace(/\s+/g, ' ').trim();
    return value.replace(new RegExp(`<@!?${botId}>`, 'g'), '').replace(/\s+/g, ' ').trim();
  }

  function getRecentMessages(channelId) {
    const list = recentMessages.get(channelId) || [];
    const cutoff = Date.now() - 30 * 60 * 1000;
    const filtered = list.filter(item => item.timestamp > cutoff);
    if (filtered.length !== list.length) recentMessages.set(channelId, filtered);
    return filtered.slice(-8);
  }

  function pushRecentMessage(channelId, item) {
    const list = getRecentMessages(channelId);
    list.push({
      author: String(item?.author || 'unknown').slice(0, 32),
      content: String(item?.content || '').slice(0, 500),
      timestamp: Date.now()
    });
    while (list.length > 8) list.shift();
    recentMessages.set(channelId, list);
  }

  function buildWebResults(content) {
    if (!shouldUseWebSearch(content)) return Promise.resolve([]);
    return searchWeb(content, config.webSearchLimit).catch(error => {
      console.warn('自動Web検索をスキップしました:', error?.message || error);
      return [];
    });
  }

  async function processAiRequest({ guildId, channel, question, recent }) {
    return aiLimiter.run(async () => {
      await channel.sendTyping().catch(() => {});
      const webResults = await buildWebResults(question);
      return askAI(guildId, question, { recentMessages: recent, webResults });
    });
  }

  function formatUserError(error) {
    const code = error?.code;
    if (code === 'AI_RATE_LIMIT') return error.message;
    if (code === 'AI_BUSY') return error.message;
    if (code === 'AI_TIMEOUT') return error.message;
    if (code === 'AI_AUTH') return 'AIサービスの設定に問題があります。管理者に確認してください。';
    if (code === 'AI_NETWORK') return error.message;
    if (code === 'INVALID_INPUT') return '質問内容を入力してください。';
    return '回答の生成に失敗しました。少し待ってから再試行してください。';
  }

  client.once(Events.ClientReady, readyClient => {
    console.log(`[NatsukiAI] Ready: ${readyClient.user.tag}`);
    console.log(`[NatsukiAI] Guilds: ${readyClient.guilds.cache.size}`);
    console.log(`[NatsukiAI] Commands: ${client.commands.size}`);
    console.log('[NatsukiAI] Server knowledge: lazy loading enabled');
  });

  client.on(Events.InteractionCreate, async interaction => {
    if (!interaction.isChatInputCommand() || shuttingDown) return;
    const command = client.commands.get(interaction.commandName);
    if (!command) return;

    try {
      await command.execute(interaction, {
        getRecentMessages,
        checkAiCooldown: key => cooldownLimiter.check(key),
        runAiRequest: processAiRequest
      });
    } catch (error) {
      console.error('[NatsukiAI] Interaction error:', error);
      const message = 'コマンドの処理に失敗しました。';
      if (interaction.deferred || interaction.replied) {
        await interaction.followUp({ content: message, ephemeral: true }).catch(() => {});
      } else {
        await interaction.reply({ content: message, ephemeral: true }).catch(() => {});
      }
    }
  });

  client.on(Events.MessageCreate, async message => {
    if (shuttingDown || !message.guild || message.author.bot || !client.user) return;

    const aiChannelId = getAiChannel(message.guild.id);
    const mentioned = message.mentions.users.has(client.user.id);
    const inAutoChannel = Boolean(aiChannelId && message.channelId === aiChannelId);
    const shouldAutoReply = mentioned || inAutoChannel;
    if (!shouldAutoReply) return;

    const content = await replaceMentions(cleanMentions(message.content, client.user.id), message.guild);
    if (!content) {
      if (mentioned) await sendReply(message, '質問内容を入力してください。').catch(() => {});
      return;
    }

    const cooldown = cooldownLimiter.check(`${message.guild.id}:${message.author.id}`);
    if (!cooldown.allowed) {
      if (mentioned) {
        await sendReply(message, `連続リクエストが多すぎます。あと ${Math.ceil(cooldown.remainingMs / 1000)} 秒ほど待ってください。`).catch(() => {});
      }
      return;
    }

    if (aiLimiter.busy && inAutoChannel && !mentioned) return;
    if (aiLimiter.busy && mentioned) {
      await sendReply(message, '現在ほかのAIリクエストを処理中です。少し待ってから再試行してください。').catch(() => {});
      return;
    }

    try {
      const answer = await processAiRequest({
        guildId: message.guild.id,
        channel: message.channel,
        question: content,
        recent: getRecentMessages(message.channelId)
      });

      await sendLongMessage(message, answer);
      const authorName = neutralizeMentions(message.member?.displayName || message.author.globalName || message.author.username);
      const safeAnswer = await replaceMentions(answer, message.guild);
      pushRecentMessage(message.channelId, { author: authorName, content });
      pushRecentMessage(message.channelId, { author: neutralizeMentions(client.user.username), content: safeAnswer });
    } catch (error) {
      console.error('[NatsukiAI] Message AI error:', error);
      await sendReply(message, formatUserError(error)).catch(() => {});
    }
  });

  client.on(Events.Error, error => console.error('[NatsukiAI] Discord client error:', error));
  client.on(Events.Warn, message => console.warn('[NatsukiAI] Discord warning:', message));

  try {
    loadCommands();
    await client.login(config.discordToken);
  } catch (error) {
    cooldownLimiter.destroy();
    client.destroy();
    throw error;
  }

  function stop(signal = 'shutdown') {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[NatsukiAI] Shutdown requested: ${signal}`);
    cooldownLimiter.destroy();
    client.destroy();
  }

  return { client, stop };
}

module.exports = { startAiBot };

if (require.main === module) {
  let runtime;
  startAiBot()
    .then(result => {
      runtime = result;
      process.once('SIGINT', () => runtime.stop('SIGINT'));
      process.once('SIGTERM', () => runtime.stop('SIGTERM'));
    })
    .catch(error => {
      console.error('[NatsukiAI] Startup failed:', error);
      process.exitCode = 1;
    });
}
