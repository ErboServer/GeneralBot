const path = require('node:path');
const dotenv = require('dotenv');

dotenv.config({ path: path.join(__dirname, '..', '.env'), override: false });
dotenv.config({ path: path.join(__dirname, '.env'), override: false });

const fs = require('node:fs');
const { REST, Routes } = require('discord.js');
const { config } = require('./src/config');

function loadCommands() {
  const commands = [];
  const commandsPath = path.join(__dirname, 'commands');
  const commandFiles = fs.readdirSync(commandsPath).filter(file => file.endsWith('.js')).sort();
  const names = new Set();

  for (const file of commandFiles) {
    const command = require(path.join(commandsPath, file));
    if (!command?.data?.toJSON) throw new Error(`コマンド定義を読み込めません: ${file}`);
    if (names.has(command.data.name)) throw new Error(`コマンド名が重複しています: ${command.data.name}`);
    names.add(command.data.name);
    commands.push(command.data.toJSON());
  }

  return commands;
}

if (!config.discordToken || !config.clientId) {
  console.error('DISCORD_TOKEN と CLIENT_ID が必要です。');
  process.exit(1);
}

const commands = loadCommands();
const rest = new REST({ version: '10' }).setToken(config.discordToken);

(async () => {
  try {
    if (config.guildId) {
      await rest.put(Routes.applicationGuildCommands(config.clientId, config.guildId), { body: commands });
      console.log(`Guild commands registered: ${commands.length}`);
      return;
    }

    await rest.put(Routes.applicationCommands(config.clientId), { body: commands });
    console.log(`Global commands registered: ${commands.length}`);
  } catch (error) {
    console.error('Command deployment failed:', error);
    process.exitCode = 1;
  }
})();
