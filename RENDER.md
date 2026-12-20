# Render Web Service

## Service settings

Create a new **Web Service** connected to this repository.

| Setting | Value |
| --- | --- |
| Branch | main |
| Runtime | Docker |
| Dockerfile Path | ./Dockerfile |
| Docker Context | . |
| Health Check Path | /healthz |
| Docker Command | Leave blank; the Dockerfile CMD runs npm start |

The HTTP server starts before the bots and binds to 0.0.0.0 using Render's PORT environment variable. The default port is 10000.

## Required environment variables

Add these in Render Dashboard → Environment. Do not commit real tokens or API keys.

| Variable | Used by |
| --- | --- |
| TOKEN1 | NatsukiGeneral main bot |
| TOKEN2 | NatsukiGeneral secondary bot |
| TOKEN3 | NatsukiGeneral third bot |
| STATUS_DISCORD_TOKEN | NatsukiServerStatus |
| CHANNEL_ID | Existing status message channel |
| MESSAGE_ID | Existing status message |
| DISCORD_TOKEN | NatsukiAI |
| CLIENT_ID | NatsukiAI application ID |
| GROQ_API_KEY | Groq API key |

Optional NatsukiAI variables include GUILD_ID, GROQ_MODEL, GROQ_RETRIES, GROQ_MAX_TOKENS, GROQ_MAX_TOKENS_CAP, GROQ_REASONING_EFFORT, AI_USER_COOLDOWN_MS, AI_MAX_CONCURRENT, AI_REQUEST_TIMEOUT_MS, WEB_SEARCH_TIMEOUT_MS, WEB_SEARCH_LIMIT, MEMORY_MAX_PER_GUILD, MEMORY_MAX_TEXT_LENGTH and MEMORY_IMPORT_MAX_BYTES.

Render provides PORT automatically. Do not set it to a separate value unless there is a specific reason.

## HTTP endpoints

- / returns a minimal service response.
- /healthz returns HTTP 200 while the process is alive. Configure this as the Render health check.
- /readyz returns HTTP 200 after all three NatsukiGeneral clients, NatsukiServerStatus and NatsukiAI have connected. It returns HTTP 503 during startup or while a component is not ready.

No Discord tokens, API keys, channel contents or server details are returned by these endpoints.

## Persistent data

NatsukiAI stores memory and guild settings as JSON files. NatsukiGeneral stores daily lottery usage in last_used.json.

Render filesystems are ephemeral by default. For a paid Web Service with a Persistent Disk mounted at /var/data, set:

- DATA_DIR=/var/data/natsuki-ai
- GENERAL_DATA_FILE=/var/data/last_used.json

On first startup, the AI data directory is seeded from the repository's NatsukiAI/data files. Later updates are written to the persistent path.

Free Web Services cannot attach Persistent Disks and lose local file changes on restart, deploy or spin-down. The Free plan also spins down after 15 minutes without inbound traffic. That is unsuitable for a continuously connected Discord bot; use an always-on paid Web Service when continuous operation and durable local data are required.

## Local development

Run setup.bat on Windows, configure the generated .env files, then run start.bat. The HTTP server uses PORT when provided and otherwise listens on port 10000.
