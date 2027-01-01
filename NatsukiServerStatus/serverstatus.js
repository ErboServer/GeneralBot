const fs = require("node:fs");
const path = require("node:path");
const { Client, GatewayIntentBits, EmbedBuilder, Events } = require("discord.js");
const { lowMemoryCache } = require("../discord-cache");

const UPDATE_INTERVAL_MS = 60000;
const REQUEST_TIMEOUT_MS = 15000;
const SERVERS = [
  {
    name: "ハブ",
    host: "natsukicom.f5.si",
    port: 56498
  },
  {
    name: "エルボ！",
    host: "natsukicom.f5.si",
    port: 34821
  },
  {
    name: "SublowSMP",
    host: "natsukicom.f5.si",
    port: 42198
  },
  {
    name: "Tajo",
    host: "natsukicom.f5.si",
    port: 54561
  }
];

function readLocalEnv() {
  try {
    const dotenv = require("dotenv");
    const content = fs.readFileSync(path.join(__dirname, ".env"), "utf8");
    return dotenv.parse(content);
  } catch {
    return {};
  }
}

function getStatusUrl(server) {
  return `http://${server.host}:${server.port}/v1/join`;
}

function toNumberOrNull(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function getErrorDetails(error) {
  const details = [];
  const seen = new Set();
  let current = error;

  while (current && !seen.has(current) && details.length < 5) {
    seen.add(current);
    const parts = [];

    if (current.name) parts.push(current.name);
    if (current.message) parts.push(current.message);
    if (current.code) parts.push(`code=${current.code}`);
    if (current.syscall) parts.push(`syscall=${current.syscall}`);
    if (current.hostname) parts.push(`hostname=${current.hostname}`);
    if (current.address) parts.push(`address=${current.address}`);
    if (current.port) parts.push(`port=${current.port}`);

    if (parts.length) details.push(parts.join(" "));
    current = current.cause;
  }

  return details.join(" -> ") || String(error);
}

async function getStatus(server) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const url = getStatusUrl(server);
  const startedAt = performance.now();

  try {
    const response = await fetch(url, {
      method: "GET",
      cache: "no-store",
      headers: {
        Accept: "application/json"
      },
      signal: controller.signal
    });

    const payload = await response.text();

    if (!response.ok) {
      throw new Error(`BDS returned HTTP ${response.status}`);
    }

    if (!payload.trim()) {
      throw new Error("BDS /v1/join returned an empty response");
    }

    let data;
    try {
      data = JSON.parse(payload);
    } catch {
      throw new Error("BDS /v1/join returned invalid JSON");
    }

    const players = toNumberOrNull(data.players);
    const max = toNumberOrNull(data.maxPlayers);
    if (!data || typeof data !== "object" || players === null || max === null) {
      throw new Error("BDS /v1/join response is missing players or maxPlayers");
    }

    const status = {
      online: true,
      players,
      max,
      version: typeof data.version === "string" ? data.version : "Unknown",
      ping: Math.max(0, Math.round(performance.now() - startedAt)),
      stale: false,
      transport: "NetherNet HTTP",
      error: null
    };

    return status;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const details = getErrorDetails(error);
    console.warn(`[NatsukiServerStatus] ${server.name} (${url}) status request failed: ${details}`);

    return {
      online: false,
      players: null,
      max: null,
      version: "—",
      ping: null,
      transport: null,
      error: message
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

function getStatusLabel(status) {
  if (status.online === true) return "🟢 オンライン";
  if (status.online === false) return "🔴 オフライン";
  return "🔴 オフライン";
}

function formatPlayers(status) {
  if (status.online !== true || status.players === null || status.max === null) return "—/—";
  return `${status.players}/${status.max}`;
}

function formatPing(status) {
  if (status.online !== true || status.ping === null) return "—";
  return `${status.ping}ms`;
}

async function startServerStatus(options = {}) {
  const localEnv = readLocalEnv();
  const token = String(options.token ?? process.env.STATUS_DISCORD_TOKEN ?? localEnv.DISCORD_TOKEN ?? process.env.DISCORD_TOKEN ?? "").trim();
  const channelId = String(options.channelId ?? process.env.CHANNEL_ID ?? localEnv.CHANNEL_ID ?? "").trim();
  const messageId = String(options.messageId ?? process.env.MESSAGE_ID ?? localEnv.MESSAGE_ID ?? "").trim();

  if (!token) throw new Error("STATUS_DISCORD_TOKEN または NatsukiServerStatus/.env の DISCORD_TOKEN が未設定です。");
  if (!/^\d{17,20}$/.test(channelId)) throw new Error("CHANNEL_ID が正しく設定されていません。");
  if (!/^\d{17,20}$/.test(messageId)) throw new Error("MESSAGE_ID が正しく設定されていません。");

  const client = new Client({ intents: [GatewayIntentBits.Guilds], makeCache: lowMemoryCache });
  let updateTimer = null;
  let shuttingDown = false;

  async function getTargetMessage() {
    const channel = await client.channels.fetch(channelId);
    if (!channel || !channel.isTextBased() || !channel.messages) {
      throw new Error(`Channel ${channelId} is not a message-capable text channel`);
    }
    return channel.messages.fetch(messageId);
  }

  async function updateEmbed() {
    const message = await getTargetMessage();
    const statuses = await Promise.all(SERVERS.map(getStatus));
    const description = SERVERS.map((server, index) => {
      const status = statuses[index];
      return [
        `**${server.name}**`,
        getStatusLabel(status),
        `プレイヤー数 ${formatPlayers(status)}`,
        `Ping: ${formatPing(status)}`,
        `Version: ${status.version}`
      ].join("\n");
    }).join("\n\n");

    const embed = new EmbedBuilder()
      .setTitle("Natsuki Community Status")
      .setDescription(description)
      .setColor(0xe0aa39)
      .setFooter({ text: "自動更新中" })
      .setTimestamp();

    await message.edit({ embeds: [embed] });
  }

  async function safeUpdate() {
    try {
      await updateEmbed();
    } catch (error) {
      console.error("[NatsukiServerStatus] Status update failed:", error instanceof Error ? error.message : error);
    }
  }

  function scheduleNextUpdate() {
    if (shuttingDown) return;
    updateTimer = setTimeout(async () => {
      await safeUpdate();
      scheduleNextUpdate();
    }, UPDATE_INTERVAL_MS);
  }

  function stop(signal = "shutdown") {
    if (shuttingDown) return;
    shuttingDown = true;
    if (updateTimer) {
      clearTimeout(updateTimer);
      updateTimer = null;
    }
    client.destroy();
    console.log(`[NatsukiServerStatus] Bot shutdown complete (${signal})`);
  }

  client.once(Events.ClientReady, async readyClient => {
    console.log(`[NatsukiServerStatus] Bot ready: ${readyClient.user.tag}`);
    await safeUpdate();
    scheduleNextUpdate();
  });

  client.on("error", error => {
    console.error("[NatsukiServerStatus] Discord client error:", error);
  });

  try {
    await client.login(token);
  } catch (error) {
    client.destroy();
    const status = Number(error?.status || error?.response?.status || 0);
    if (status === 429) {
      const headers = error?.response?.headers || {};
      const contentType = headers.get?.("content-type") || headers["content-type"] || "unknown";
      const server = headers.get?.("server") || headers.server || "unknown";
      const cfRay = headers.get?.("cf-ray") || headers["cf-ray"] || "unknown";
      const html = /<!doctype\s+html|<html\b|cloudflare/i.test(String(error?.message || ""));
      console.error("[NatsukiServerStatus] Discord login failed:", `HTTP 429 (${html ? "HTML/Cloudflare疑い" : "rate limit"}); content-type=${contentType}; server=${server}; cf-ray=${cfRay}`);
    } else {
      console.error("[NatsukiServerStatus] Discord login failed:", error instanceof Error ? error.message : String(error));
    }
    throw error;
  }

  return { client, stop };
}

module.exports = { startServerStatus };

if (require.main === module) {
  startServerStatus()
    .then(runtime => {
      process.once("SIGINT", () => runtime.stop("SIGINT"));
      process.once("SIGTERM", () => runtime.stop("SIGTERM"));
    })
    .catch(error => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    });
}
