# ErboServer GeneralBot

Natsuki Community向けDiscord Botの統合リポジトリです。NatsukiGeneral、NatsukiServerStatus、NatsukiAIを1つのプロセスで起動・監視します。

## Components

| Component | Responsibility |
| --- | --- |
| NatsukiGeneral | TOKEN1〜TOKEN3の3接続。スラッシュコマンド、日次くじ、予約投稿、リアクション、メンバーイベント |
| NatsukiServerStatus | Minecraft Bedrockサーバーの状態を定期取得し、Discordメッセージを更新 |
| NatsukiAI | Groq APIを使ったAI応答、サーバーナレッジ、共有メモリー、Web検索 |

## Runtime

- Node.js 22+
- Python 3
- Docker / Render Web Service
- Discord.js 14
- Pycord 2.8

Node.jsの依存関係はルートのpackage-lock.jsonに固定しています。Dockerではビルド時に `npm ci` とPythonパッケージのインストールを行い、本番起動時の依存関係ダウンロードを避けます。

## Local setup

1. `.env.example` を `.env` にコピーしてBotトークン、ID、APIキーを入力します。
2. Node.js 22以上を用意します。
3. `npm ci` を実行します。
4. `setup.bat` を実行してPython依存関係を準備します。
5. `npm start` で全Botを起動します。

スラッシュコマンドの登録は `npm --prefix NatsukiAI run deploy` で個別に実行します。通常のBot起動時にはコマンド登録を行いません。

## Validation

```bash
npm run validate
```

構文チェックとテストをまとめて実行します。Dockerビルドでも同じ検証を実行します。

## Production deployment

Renderのサービス作成手順、環境変数、Health Check、Persistent Disk設定は [RENDER.md](./RENDER.md) を参照してください。
