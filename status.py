import asyncio
import json
import logging
import math
import os
import random
import re
import shutil
import sys
import time
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo
from urllib.parse import quote
from urllib.request import Request, urlopen

import discord
from discord import Option
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent
ENV_FILE = BASE_DIR / ".env"
load_dotenv(dotenv_path=ENV_FILE, override=False)
DEFAULT_DATA_FILE = BASE_DIR / "last_used.json"
DATA_FILE = Path(os.getenv("GENERAL_DATA_FILE", "").strip() or DEFAULT_DATA_FILE).expanduser()
TZ = ZoneInfo("Asia/Tokyo")

RETRY_MIN_SECONDS = 60
RETRY_MAX_SECONDS = 1800
STABLE_RUN_SECONDS = 600
MAX_LOG_MESSAGE_LENGTH = 400
DISCORD_AUTH_STATE_FILE = Path(
    os.getenv(
        "DISCORD_AUTH_STATE_FILE",
        str(Path(os.getenv("TEMP") or "/tmp") / "natsuki-discord-auth-state.json"),
    )
).expanduser()
DISCORD_LOGIN_SPACING_SECONDS = max(10, int(os.getenv("DISCORD_LOGIN_SPACING_SECONDS", "60")))
DISCORD_CLOUDFLARE_COOLDOWN_SECONDS = max(60, int(os.getenv("DISCORD_CLOUDFLARE_COOLDOWN_SECONDS", "900")))
DISCORD_MAX_CLOUDFLARE_COOLDOWN_SECONDS = max(
    DISCORD_CLOUDFLARE_COOLDOWN_SECONDS,
    int(os.getenv("DISCORD_MAX_CLOUDFLARE_COOLDOWN_SECONDS", "21600")),
)
DISCORD_LOGIN_LOCK = asyncio.Lock()

GATEWAY_CONNECTED_PATTERN = re.compile(
    r"Shard ID \S+ has connected to Gateway: .*? \(Session ID: (\w+)\)\.?",
    re.DOTALL,
)
GATEWAY_RESUMED_PATTERN = re.compile(
    r"Shard ID \S+ has successfully RESUMED session (\w+) under trace .*",
    re.DOTALL,
)
NOISY_DISCORD_MESSAGES = (
    "has sent the IDENTIFY payload",
    "has sent the RESUME payload",
    "Got a request to",
    "logging in using static token",
)


class CompactLogFilter(logging.Filter):
    def filter(self, record):
        message = record.getMessage()

        if record.name.startswith("discord.") and any(key in message for key in NOISY_DISCORD_MESSAGES):
            return False

        message = GATEWAY_CONNECTED_PATTERN.sub(
            lambda match: f"Gateway に接続しました (Session: {match.group(1)[:8]})",
            message,
        )
        message = GATEWAY_RESUMED_PATTERN.sub(
            lambda match: f"セッションを再開しました (Session: {match.group(1)[:8]})",
            message,
        )

        if (
            record.name == "discord.client"
            and message.startswith("Attempting a reconnect")
            and record.exc_info
            and record.exc_info[1] is not None
        ):
            error = record.exc_info[1]
            detail = str(error).strip()
            summary = f"{type(error).__name__}: {detail}" if detail else type(error).__name__
            message = f"{message} ({summary})"
            record.exc_info = None
            record.exc_text = None

        if len(message) > MAX_LOG_MESSAGE_LENGTH:
            message = message[:MAX_LOG_MESSAGE_LENGTH] + "…"

        record.msg = message
        record.args = ()
        return True


def setup_logging():
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(logging.Formatter("%(asctime)s | %(levelname)s | %(name)s | %(message)s"))
    handler.addFilter(CompactLogFilter())

    root = logging.getLogger()
    root.handlers.clear()
    root.addHandler(handler)
    root.setLevel(logging.INFO)


setup_logging()
logger = logging.getLogger("status")


def load_discord_auth_state():
    try:
        with DISCORD_AUTH_STATE_FILE.open("r", encoding="utf-8") as file:
            state = json.load(file)
        if isinstance(state, dict):
            return state
    except (OSError, json.JSONDecodeError):
        pass
    return {
        "next_login_at_ms": 0,
        "cooldown_until_ms": 0,
        "cloudflare_strikes": 0,
    }


def save_discord_auth_state(state):
    DISCORD_AUTH_STATE_FILE.parent.mkdir(parents=True, exist_ok=True)
    temporary_file = DISCORD_AUTH_STATE_FILE.with_name(
        f"{DISCORD_AUTH_STATE_FILE.name}.{os.getpid()}.tmp"
    )
    with temporary_file.open("w", encoding="utf-8") as file:
        json.dump(state, file, ensure_ascii=False)
    os.replace(temporary_file, DISCORD_AUTH_STATE_FILE)


def find_http_exception(error):
    current = error
    seen = set()
    while current is not None and id(current) not in seen:
        seen.add(id(current))
        if isinstance(current, discord.HTTPException):
            return current
        current = getattr(current, "__cause__", None) or getattr(current, "__context__", None)
    return None


def get_http_diagnostics(error):
    response = getattr(error, "response", None)
    headers = getattr(response, "headers", {}) or {}
    body = str(getattr(error, "text", "") or "")
    content_type = str(headers.get("Content-Type", "unknown"))
    server = str(headers.get("Server", "unknown"))
    cf_ray = str(headers.get("CF-Ray", headers.get("cf-ray", "unknown")))
    scope = str(headers.get("X-RateLimit-Scope", "unknown"))
    retry_after = None

    for header_name in ("Retry-After", "X-RateLimit-Reset-After"):
        try:
            retry_after = float(headers.get(header_name))
            if retry_after >= 0:
                break
        except (TypeError, ValueError):
            retry_after = None

    is_html = bool(
        re.search(r"<\s*!doctype\s+html|<\s*html\b", body[:1000], re.IGNORECASE)
    ) or ("html" in content_type.lower() and "cloudflare" in server.lower())

    if retry_after is None:
        try:
            payload = json.loads(body)
            retry_after = float(payload.get("retry_after")) if isinstance(payload, dict) else None
        except (TypeError, ValueError, json.JSONDecodeError):
            retry_after = None

    return {
        "status": int(getattr(error, "status", 0) or 0),
        "content_type": content_type,
        "server": server,
        "cf_ray": cf_ray,
        "scope": scope,
        "retry_after": retry_after,
        "is_html": is_html,
    }


def record_discord_rate_limit(label, error):
    http_error = find_http_exception(error)
    if http_error is None or int(getattr(http_error, "status", 0) or 0) != 429:
        return 0

    details = get_http_diagnostics(http_error)
    state = load_discord_auth_state()
    now_ms = int(time.time() * 1000)

    if details["is_html"]:
        strikes = int(state.get("cloudflare_strikes", 0) or 0) + 1
        state["cloudflare_strikes"] = strikes
        fallback_cooldown_seconds = min(
            DISCORD_CLOUDFLARE_COOLDOWN_SECONDS * (2 ** min(strikes - 1, 8)),
            DISCORD_MAX_CLOUDFLARE_COOLDOWN_SECONDS,
        )
        cooldown_seconds = max(
            float(details["retry_after"] or 0),
            fallback_cooldown_seconds,
        )
        response_type = "HTML/Cloudflare疑い"
    else:
        cooldown_seconds = max(float(details["retry_after"] or 0), 60.0)
        response_type = "JSON/API rate limit"

    cooldown_until_ms = now_ms + int(cooldown_seconds * 1000)
    state["cooldown_until_ms"] = max(
        int(state.get("cooldown_until_ms", 0) or 0),
        cooldown_until_ms,
    )
    state["next_login_at_ms"] = max(
        int(state.get("next_login_at_ms", 0) or 0),
        state["cooldown_until_ms"],
    )
    save_discord_auth_state(state)

    logger.error(
        "[%s] Discord HTTP 429診断: type=%s content_type=%s server=%s cf_ray=%s scope=%s retry_after=%s cooldown=%ss",
        label,
        response_type,
        details["content_type"],
        details["server"],
        details["cf_ray"],
        details["scope"],
        details["retry_after"],
        cooldown_seconds,
    )
    return int(cooldown_seconds)


def mark_discord_login_success():
    state = load_discord_auth_state()
    state["cloudflare_strikes"] = 0
    if int(state.get("cooldown_until_ms", 0) or 0) <= int(time.time() * 1000):
        state["cooldown_until_ms"] = 0
    save_discord_auth_state(state)


async def wait_for_discord_login_slot(label):
    async with DISCORD_LOGIN_LOCK:
        while True:
            state = load_discord_auth_state()
            now_ms = int(time.time() * 1000)
            wait_until_ms = max(
                int(state.get("next_login_at_ms", 0) or 0),
                int(state.get("cooldown_until_ms", 0) or 0),
            )
            wait_ms = wait_until_ms - now_ms
            if wait_ms <= 0:
                state["next_login_at_ms"] = now_ms + DISCORD_LOGIN_SPACING_SECONDS * 1000
                save_discord_auth_state(state)
                return

            wait_seconds = max(1, int((wait_ms + 999) / 1000))
            logger.warning(
                "[%s] Discordログインを共通制限により%d秒待機します",
                label,
                wait_seconds,
            )
            await asyncio.sleep(min(wait_seconds, 3600))


def get_safe_discord_error_summary(error):
    http_error = find_http_exception(error)
    if http_error is not None:
        details = get_http_diagnostics(http_error)
        if details["status"] == 429:
            response_type = "HTML/Cloudflare疑い" if details["is_html"] else "JSON/API rate limit"
            return f"HTTP 429 ({response_type}, cf_ray={details['cf_ray']})"
        return f"HTTP {details['status']} ({type(http_error).__name__})"
    if isinstance(error, discord.GatewayNotFound):
        return "GatewayNotFound"
    detail = str(error).strip().replace("\n", " ")
    return f"{type(error).__name__}: {detail[:180]}" if detail else type(error).__name__


def get_required_token(name: str) -> str:
    value = os.getenv(name)
    if not value or not value.strip():
        raise RuntimeError(f"環境変数 {name} が設定されていません。.env を確認してください。")
    return value.strip()


CONFIG = [
    {
        "token_env": "TOKEN1",
        "schedule_channels": [1377209048147169310],
        "reaction_channels": [
            {"channel_id": 1468470086112383027, "reactions": ["👍", "✅"]},
            {"channel_id": 1436288616874774630, "reactions": ["👍", "🎉", "✅", "😢"]},
            {"channel_id": 1377238687242518548, "reactions": ["👍", "🎉", "✅", "😢"]},
            {"channel_id": 1451890873213259857, "reactions": ["👍", "🎉", "✅", "😢"]},
            {"channel_id": 1526532712603848857, "reactions": ["👍", "🎉", "✅", "😢"]},
            {"channel_id": 1526532987129298944, "reactions": ["👍", "🎉", "✅", "😢"]},
            {"channel_id": 1399274679675523102, "reactions": ["👍", "🎉", "🫂", "😊"]},
            {"channel_id": 1458082391649161278, "reactions": ["👍"]},
            {"channel_id": 1377205358828982346, "reactions": ["👍", "🎉", "🫂"]},
        ],
        "send_enabled": True,
        "member_events_enabled": True,
        "schedule": [
            {
                "time": "07:00",
                "message": [
                    "おはようございます!!!!!!!",
                    "今日はいい朝ですね！",
                    "おはようの舞👋",
                    "あ！地面から朝が飛び出してきた！",
                ],
                "enabled": True,
            },
        ],
    },
    {
        "token_env": "TOKEN2",
        "schedule_channels": [1385574168988225621],
        "reaction_channels": [],
        "send_enabled": False,
        "member_events_enabled": False,
        "schedule": [],
    },
    {
        "token_env": "TOKEN3",
        "schedule_channels": [],
        "reaction_channels": [],
        "send_enabled": False,
        "member_events_enabled": False,
        "schedule": [],
    },
]


def create_intents(cfg, command_bot=False):
    bot_intents = discord.Intents.none()
    bot_intents.guilds = True
    if command_bot or cfg.get("reaction_channels"):
        bot_intents.messages = True
        bot_intents.message_content = True
    if cfg.get("member_events_enabled"):
        bot_intents.members = True
    return bot_intents


async def scheduler_loop(client, cfg):
    if not cfg.get("send_enabled") or not cfg.get("schedule") or not cfg.get("schedule_channels"):
        return

    await client.wait_until_ready()

    while not client.is_closed():
        now = datetime.now(TZ)
        next_run = None
        next_item = None

        for schedule_item in cfg["schedule"]:
            if not schedule_item.get("enabled", True):
                continue

            try:
                hh, mm = map(int, schedule_item["time"].split(":"))
                if not 0 <= hh <= 23 or not 0 <= mm <= 59:
                    raise ValueError
            except (KeyError, TypeError, ValueError):
                logger.error("無効なスケジュール時刻です: %r", schedule_item.get("time"))
                continue

            scheduled_at = datetime(now.year, now.month, now.day, hh, mm, tzinfo=TZ)
            if scheduled_at <= now:
                scheduled_at += timedelta(days=1)

            if next_run is None or scheduled_at < next_run:
                next_run = scheduled_at
                next_item = schedule_item

        if next_run is None or next_item is None:
            await asyncio.sleep(60)
            continue

        sleep_seconds = max(0.0, (next_run - now).total_seconds())
        await asyncio.sleep(sleep_seconds)

        if client.is_closed():
            break

        messages = next_item.get("message") or []
        if messages:
            message_text = random.choice(messages)

            for channel_id in cfg.get("schedule_channels", []):
                try:
                    channel = client.get_channel(channel_id)
                    if channel is None:
                        channel = await client.fetch_channel(channel_id)
                    await channel.send(message_text)
                except Exception as error:
                    logger.error(
                        "予約メッセージの送信に失敗しました: channel_id=%s (%s: %s)",
                        channel_id,
                        type(error).__name__,
                        error,
                    )

        await asyncio.sleep(1)


def configure_client(client, cfg):
    client.scheduler_task = None

    @client.event
    async def on_ready():
        logger.info("%s online", client.user)
        logger.info("BOT_STATE|%s|ready", cfg["token_env"])
        if client.scheduler_task is None or client.scheduler_task.done():
            client.scheduler_task = asyncio.create_task(scheduler_loop(client, cfg))

    @client.event
    async def on_disconnect():
        logger.info("BOT_STATE|%s|disconnected", cfg["token_env"])

    @client.event
    async def on_resumed():
        logger.info("BOT_STATE|%s|ready", cfg["token_env"])

    @client.event
    async def on_message(message):
        if message.author is None or message.author.bot:
            return

        for reaction_config in cfg.get("reaction_channels", []):
            if message.channel.id != reaction_config.get("channel_id"):
                continue

            for reaction in reaction_config.get("reactions", []):
                try:
                    await message.add_reaction(reaction)
                except Exception as error:
                    logger.error(
                        "リアクション追加に失敗しました: channel_id=%s reaction=%s (%s: %s)",
                        reaction_config.get("channel_id"),
                        reaction,
                        type(error).__name__,
                        error,
                    )
            break

    if cfg.get("member_events_enabled"):
        @client.event
        async def on_member_join(member: discord.Member):
            channel = member.guild.get_channel(1377205358828982346)
            if channel is None:
                return
            try:
                await channel.send(f"{member.mention}({member.name})さん、ようこそ！")
            except Exception as error:
                logger.error(
                    "メンバー参加メッセージの送信に失敗しました: guild_id=%s (%s: %s)",
                    member.guild.id,
                    type(error).__name__,
                    error,
                )

        @client.event
        async def on_member_remove(member: discord.Member):
            channel = member.guild.get_channel(1454389999922315386)
            if channel is None:
                return
            try:
                await channel.send(f"{member.mention}({member.name})さん、ご利用ありがとうございました！")
            except Exception as error:
                logger.error(
                    "メンバー退出メッセージの送信に失敗しました: guild_id=%s (%s: %s)",
                    member.guild.id,
                    type(error).__name__,
                    error,
                )


def fetch_bedrock_status_sync(address):
    host, separator, port_text = address.rpartition(":")
    if not separator or not host or not port_text.isdigit():
        raise ValueError("サーバーアドレスが正しくありません。")

    port = int(port_text)
    if not 1 <= port <= 65535:
        raise ValueError("サーバーポートが正しくありません。")

    encoded_host = quote(host, safe="")
    url = f"https://mcapi.tr/api/v1/status/{encoded_host}:{port}?edition=bedrock&timeout=10"
    request = Request(
        url,
        headers={
            "Accept": "application/json",
            "User-Agent": "NatsukiGeneral-Status/1.0",
        },
        method="GET",
    )

    with urlopen(request, timeout=15) as response:
        payload = response.read().decode("utf-8")

    data = json.loads(payload)
    if not isinstance(data, dict) or not isinstance(data.get("online"), bool):
        raise RuntimeError("ステータスAPIから有効な応答を受け取れませんでした。")

    return data


async def fetch_bedrock_status(address):
    try:
        return await asyncio.to_thread(fetch_bedrock_status_sync, address)
    except Exception as error:
        return error


def load_data():
    if not DATA_FILE.exists():
        if DATA_FILE.resolve() != DEFAULT_DATA_FILE.resolve() and DEFAULT_DATA_FILE.is_file():
            DATA_FILE.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(DEFAULT_DATA_FILE, DATA_FILE)
        else:
            return {}

    try:
        with DATA_FILE.open("r", encoding="utf-8") as file:
            data = json.load(file)
        if not isinstance(data, dict):
            logger.warning("%s がオブジェクト形式ではないため空データとして扱います", DATA_FILE)
            return {}
        return data
    except (OSError, json.JSONDecodeError) as error:
        logger.error("%s の読み込みに失敗しました (%s: %s)", DATA_FILE, type(error).__name__, error)
        return {}


def save_data(data):
    DATA_FILE.parent.mkdir(parents=True, exist_ok=True)
    temporary_file = DATA_FILE.with_suffix(DATA_FILE.suffix + ".tmp")
    with temporary_file.open("w", encoding="utf-8") as file:
        json.dump(data, file, ensure_ascii=False, indent=2)
    temporary_file.replace(DATA_FILE)


def register_commands(bot):
    @bot.slash_command(name="info", description="lobbyまたはerbo")
    async def info(ctx, title: Option(str, required=False) = "lobby"):
        title = (title or "lobby").strip().lower()
        addresses = {
            "lobby": "directly-turbo.gl.at.ply.gg:41496",
            "erbo": "stop-talking.gl.at.ply.gg:30202",
        }

        address = addresses.get(title)
        if address is None:
            await ctx.respond("指定できるサーバーは lobby または erbo です。")
            return

        await ctx.defer()
        status = await fetch_bedrock_status(address)
        if isinstance(status, Exception):
            await ctx.respond("サーバー情報の取得に失敗しました。")
            return

        if not status["online"]:
            await ctx.respond("サーバーはオフラインです。")
            return

        players = status.get("players") or {}
        version = status.get("version") or {}
        motd = status.get("motd") or {}
        latency = status.get("roundTripLatency")
        latency_text = f"{latency:.0f}ms" if isinstance(latency, (int, float)) else "不明"
        players_online = players.get("online", "—")
        players_max = players.get("max", "—")
        version_name = version.get("name", "不明")
        protocol = version.get("protocol", "不明")
        game_mode = status.get("gameMode") or "不明"
        map_name = status.get("level") or motd.get("clean") or "不明"

        await ctx.respond(
            f"プレイヤー: {players_online}/{players_max}\n"
            f"レイテンシ: {latency_text}\n"
            f"バージョン: {version_name}\n"
            f"プロトコル: {protocol}\n"
            f"ゲームモード: {game_mode}\n"
            f"マップネーム: {map_name}"
        )

    @bot.slash_command(name="slot", description="スロットを回します")
    async def slot(ctx):
        a, b, c = random.randint(0, 9), random.randint(0, 9), random.randint(0, 9)
        if a == b and a == c:
            await ctx.respond(f"Win!!!\n```{a} {b} {c}```")
        else:
            await ctx.respond(f"Lose....\n```{a} {b} {c}```")

    @bot.slash_command(name="match", description="ロボットとマッチゲームをします")
    async def match(ctx, max: Option(str, required=False) = 9, my: Option(str, required=False) = 1):
        try:
            max_value = int(max)
            my_value = int(my)
        except (TypeError, ValueError):
            await ctx.respond("max と my には整数を指定してください。")
            return

        if max_value <= 0:
            await ctx.respond("max は1以上の整数を指定してください。")
            return

        if not 0 <= my_value < max_value:
            await ctx.respond(f"my は 0 以上 {max_value - 1} 以下で指定してください。")
            return

        value = math.floor(random.random() * max_value)
        if value == my_value:
            await ctx.respond(f"Match!!!\n🤖: {value} Me: {my_value}")
        else:
            await ctx.respond(f"Not Match...\n🤖: {value} Me: {my_value}")

    @bot.slash_command(name="kuzi", description="1日一回のくじを引きます")
    async def kuzi(ctx):
        await ctx.defer()
        data = load_data()
        user_id = str(ctx.author.id)
        today = datetime.now(TZ).strftime("%Y-%m-%d")
        last_day = data.get(user_id)

        if last_day == today:
            await ctx.respond("今日のおみくじは既に引かれています。明日またどうぞ。")
            return

        kuzis = ["大凶", "凶", "普", "吉", "大吉", "良", "大良"]
        kuzis_text = [
            "とても今日は縁起が悪いかも",
            "あまり今日は縁起が良くない",
            "縁起は普通かも",
            "縁起がいいかも",
            "いい縁起があるかも",
            "とてもいい縁起があるかも",
            "とても素晴らしい縁起があるかも",
        ]
        weights = [1, 3, 20, 30, 25, 15, 6]
        kuziv = random.choices(kuzis, weights=weights, k=1)[0]
        kuzitext = kuzis_text[kuzis.index(kuziv)]
        embed = discord.Embed(title=f"おみくじ: {kuziv}", description=kuzitext)
        await ctx.respond(embed=embed)

        data[user_id] = today
        save_data(data)


def build_main_bot():
    bot = discord.Bot(
        intents=create_intents(CONFIG[0], command_bot=True),
        activity=discord.Game("/info /slot"),
        max_messages=None,
        member_cache_flags=discord.MemberCacheFlags.none(),
        chunk_guilds_at_startup=False,
    )
    configure_client(bot, CONFIG[0])
    register_commands(bot)
    return bot


def build_sub_client(cfg):
    client = discord.Client(
        intents=create_intents(cfg),
        max_messages=None,
        member_cache_flags=discord.MemberCacheFlags.none(),
        chunk_guilds_at_startup=False,
    )
    configure_client(client, cfg)
    return client


async def run_supervised(label, factory, token):
    delay = RETRY_MIN_SECONDS

    while True:
        client = factory()
        started_at = time.monotonic()
        permanent_failure = False
        cooldown_seconds = 0

        try:
            await wait_for_discord_login_slot(label)
            await client.login(token)
            mark_discord_login_success()
            logger.info("[%s] Discordログインに成功しました。Gatewayへ接続します", label)
            await client.connect(reconnect=False)
            logger.warning("[%s] クライアントが終了しました。再接続を管理します", label)
        except discord.LoginFailure:
            logger.error("[%s] トークンが無効です。自動再試行を停止します", label)
            logger.info("BOT_STATE|%s|failed", label)
            permanent_failure = True
        except discord.PrivilegedIntentsRequired:
            logger.error("[%s] 必要な特権インテントが無効です。自動再試行を停止します", label)
            logger.info("BOT_STATE|%s|failed", label)
            permanent_failure = True
        except Exception as error:
            cooldown_seconds = record_discord_rate_limit(label, error)
            logger.error("[%s] 異常終了しました (%s)", label, get_safe_discord_error_summary(error))
        finally:
            scheduler_task = getattr(client, "scheduler_task", None)
            if scheduler_task is not None and not scheduler_task.done():
                scheduler_task.cancel()
            if not client.is_closed():
                await client.close()

        if permanent_failure:
            await asyncio.Event().wait()

        if time.monotonic() - started_at >= STABLE_RUN_SECONDS:
            delay = RETRY_MIN_SECONDS

        wait_seconds = max(delay, cooldown_seconds)
        if cooldown_seconds > 0:
            wait_seconds = int(math.ceil(wait_seconds + random.uniform(1, 5)))
        else:
            wait_seconds = max(1, int(wait_seconds * random.uniform(0.9, 1.1)))
        logger.info("[%s] %d秒後に再接続を試みます", label, wait_seconds)
        await asyncio.sleep(wait_seconds)
        delay = min(max(delay, RETRY_MIN_SECONDS) * 2, RETRY_MAX_SECONDS)


async def main():
    initial_delay = max(0, int(os.getenv("DISCORD_LOGIN_INITIAL_DELAY_SECONDS", "0")))
    if initial_delay:
        logger.info("他のDiscord Botとのログイン集中を避けるため、初回ログインを%d秒遅らせます", initial_delay)
        await asyncio.sleep(initial_delay)

    tokens = {cfg["token_env"]: get_required_token(cfg["token_env"]) for cfg in CONFIG}
    tasks = [
        asyncio.create_task(run_supervised("TOKEN1", build_main_bot, tokens["TOKEN1"])),
        asyncio.create_task(run_supervised("TOKEN2", lambda: build_sub_client(CONFIG[1]), tokens["TOKEN2"])),
        asyncio.create_task(run_supervised("TOKEN3", lambda: build_sub_client(CONFIG[2]), tokens["TOKEN3"])),
    ]
    await asyncio.gather(*tasks)


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        logger.info("Bot shutdown complete")
