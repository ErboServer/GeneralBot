# Render Web Service

このリポジトリは、NatsukiGeneral（TOKEN1〜TOKEN3）、NatsukiServerStatus、NatsukiAIを1つのNode.jsプロセスから管理します。RenderではWeb Serviceを1つだけ作成してください。同じDiscordトークンを複数インスタンスで同時起動しないでください。

## Service settings

| Setting | Value |
| --- | --- |
| Service Type | Web Service |
| Branch | main |
| Runtime | Docker |
| Dockerfile Path | ./Dockerfile |
| Docker Build Context Directory | . |
| Health Check Path | /healthz |
| Docker Command | 空欄 |
| Instance Count | 1 |

DockerfileのCMDから `npm start` が実行されます。HTTPサーバーは起動直後に `0.0.0.0` とRenderの `PORT` で待ち受けます。PORTはRender側が設定するため、通常は手動設定しません。

Node.js依存関係はルートのpackage-lock.jsonに固定し、Dockerビルド時に `npm ci` でインストールします。Python依存関係もDockerビルド時にインストールします。本番起動中にnpmやpipから追加インストールすることはありません。

## Required environment variables

Render Dashboard → Environment に次の値を登録してください。実際のトークンやAPIキーをGitHubへコミットしないでください。

| Variable | Purpose |
| --- | --- |
| TOKEN1 | NatsukiGeneralメインBot |
| TOKEN2 | NatsukiGeneralサブBot |
| TOKEN3 | NatsukiGeneralサブBot |
| STATUS_DISCORD_TOKEN | NatsukiServerStatusのBotトークン |
| CHANNEL_ID | ステータス表示メッセージのチャンネルID |
| MESSAGE_ID | 更新対象のステータスメッセージID |
| DISCORD_TOKEN | NatsukiAIのBotトークン |
| CLIENT_ID | NatsukiAIのApplication ID |
| GROQ_API_KEY | Groq APIキー |

`GUILD_ID` は任意です。設定すると指定サーバーにスラッシュコマンドを登録し、空欄ならグローバル登録になります。

## Optional environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| GROQ_MODEL | openai/gpt-oss-20b | 使用するGroqモデル |
| GROQ_RETRIES | 2 | AI APIの再試行回数 |
| GROQ_MAX_TOKENS | 700 | 1回の応答トークン上限 |
| GROQ_MAX_TOKENS_CAP | 4096 | 応答トークンの安全上限 |
| GROQ_REASONING_EFFORT | low | 対応モデルの推論レベル |
| AI_USER_COOLDOWN_MS | 4000 | ユーザーごとのクールダウン |
| AI_MAX_CONCURRENT | 1 | AIの最大同時実行数 |
| AI_MAX_QUEUE | 8 | AIリクエストの最大待機数 |
| AI_REQUEST_TIMEOUT_MS | 40000 | AI APIのタイムアウト |
| WEB_SEARCH_TIMEOUT_MS | 10000 | Web検索のタイムアウト |
| WEB_SEARCH_LIMIT | 5 | 自動Web検索の最大結果数 |
| MEMORY_MAX_PER_GUILD | 1000 | サーバーごとのメモリー保存上限 |
| MEMORY_MAX_TEXT_LENGTH | 2000 | メモリー1件あたりの文字数上限 |
| MEMORY_IMPORT_MAX_BYTES | 1048576 | メモリーインポート上限 |
| DATA_DIR | 未設定 | NatsukiAIのデータ保存先 |
| GENERAL_DATA_FILE | 未設定 | NatsukiGeneralの日次くじデータ保存先 |

`PORT` はRenderが自動設定します。ローカルで固定ポートを使う場合だけ設定してください。

## Discord Developer Portal

Botごとに、使用する機能に応じた権限とIntentを有効にしてください。

- NatsukiGeneral TOKEN1: Server Members Intent、Message Content Intent
- NatsukiAI: Message Content Intent
- NatsukiServerStatus: Guilds Intentと、ステータス用メッセージを編集できるチャンネル権限

Intentを有効にしただけでなく、Botを対象サーバーへ招待し、必要なチャンネルへの閲覧・送信・メッセージ編集権限を付与してください。

## HTTP endpoints

- `/`: サービス情報
- `/healthz`: プロセスの生存確認。RenderのHealth Checkに指定します。
- `/readyz`: 全BotがGatewayへ接続しているかを確認します。起動中・切断中はHTTP 503、全接続が正常ならHTTP 200です。

`/healthz` は起動中でもプロセスが稼働していればHTTP 200を返します。`/readyz` は各Botの接続状態を反映します。トークンやAPIキーは応答に含まれません。

## Persistent data

ローカルファイルシステムは再デプロイや再起動で消える可能性があります。データを保持する場合は、Persistent Diskを `/var/data` にマウントし、次を設定してください。

- `DATA_DIR=/var/data/natsuki-ai`
- `GENERAL_DATA_FILE=/var/data/last_used.json`

NatsukiAIは初回起動時に、リポジトリ内の `NatsukiAI/data` に存在する初期JSONを永続領域へコピーします。NatsukiGeneralも、保存先にデータが存在しない初回アクセス時に既存の `last_used.json` をコピーします。以後は永続領域側のデータを使用します。

Persistent Diskを使う場合は、デプロイ前に既存データのバックアップを取ってください。メモリーJSONにはDiscordサーバー内で登録された内容が含まれるため、公開リポジトリに置かれている現状のデータを機密情報として扱わないでください。プライベートな情報を保存する運用では、永続領域への移行後にデータをリポジトリから分離し、必要に応じてGit履歴も整理してください。

Free Web Serviceのように一定時間後に停止・スピンダウンする環境は、常時接続が必要なDiscord Gateway Botの運用には適しません。継続稼働が必要な場合は、常時起動できるプランを使用してください。

## Slash command deployment

コマンド登録はBotの通常起動とは分けて、ローカル端末から必要なときに1回実行します。

```bash
npm ci
npm --prefix NatsukiAI run deploy
```

ルートの `.env` または `NatsukiAI/.env` から設定を読み込みます。グローバル登録は反映まで時間がかかる場合があります。開発中は `GUILD_ID` を設定したギルド登録を推奨します。

## Local development

1. Node.js 22以上とPythonをインストールします。
2. `.env.example` を `.env` にコピーして値を設定します。
3. `npm ci` を実行します。
4. `setup.bat` でPython側の依存関係を準備します。
5. `npm start` で全Botを起動します。
6. `npm run validate` で構文チェックとテストを実行します。

Windows向けの `start.bat` / `stop.bat` も引き続き利用できます。
