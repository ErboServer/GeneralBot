const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const {
  addMemory,
  getMemories,
  searchMemories,
  removeMemory,
  clearMemories
} = require('../src/store');

const noMentions = { parse: [] };

function hasManageGuild(interaction) {
  return interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) === true;
}

function formatEntries(entries) {
  if (!entries.length) return '該当するメモリーはありません。';
  return entries.slice(-10).map((entry, index) => {
    const createdAt = new Date(entry.createdAt);
    const date = Number.isNaN(createdAt.getTime())
      ? '日時不明'
      : createdAt.toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' });
    return [
      `${index + 1}. ${String(entry.text || '').slice(0, 220)}`,
      `ID: ${entry.id}`,
      `登録日時: ${date}`
    ].join('\n');
  }).join('\n\n').slice(0, 1850);
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('memory')
    .setDescription('AIの共有メモリーを管理する')
    .setDMPermission(false)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand(subcommand =>
      subcommand
        .setName('add')
        .setDescription('共有メモリーを追加する')
        .addStringOption(option =>
          option.setName('text').setDescription('保存する内容').setMaxLength(2000).setRequired(true)
        )
    )
    .addSubcommand(subcommand =>
      subcommand
        .setName('search')
        .setDescription('共有メモリーを検索する')
        .addStringOption(option =>
          option.setName('query').setDescription('検索キーワード').setMaxLength(100).setRequired(true)
        )
    )
    .addSubcommand(subcommand =>
      subcommand
        .setName('list')
        .setDescription('共有メモリーの一覧を表示する')
    )
    .addSubcommand(subcommand =>
      subcommand
        .setName('remove')
        .setDescription('共有メモリーを削除する')
        .addStringOption(option =>
          option.setName('id').setDescription('削除するメモリーのID').setMaxLength(80).setRequired(true)
        )
    )
    .addSubcommand(subcommand =>
      subcommand
        .setName('clear')
        .setDescription('共有メモリーをすべて削除する')
    ),
  async execute(interaction) {
    if (!hasManageGuild(interaction)) {
      await interaction.reply({
        content: 'この操作には「サーバーを管理」権限が必要です。',
        ephemeral: true,
        allowedMentions: noMentions
      });
      return;
    }

    const action = interaction.options.getSubcommand();
    const guildId = interaction.guildId;

    if (action === 'add') {
      const text = interaction.options.getString('text', true).trim();
      const memory = addMemory(guildId, { text, source: 'admin-command' });
      await interaction.reply({
        content: memory ? `メモリーを保存しました。\nID: ${memory.id}` : '保存できませんでした。文字数上限または保存件数上限を確認してください。',
        ephemeral: true,
        allowedMentions: noMentions
      });
      return;
    }

    if (action === 'search') {
      const query = interaction.options.getString('query', true).trim();
      await interaction.reply({
        content: formatEntries(searchMemories(guildId, query, 10)),
        ephemeral: true,
        allowedMentions: noMentions
      });
      return;
    }

    if (action === 'list') {
      await interaction.reply({
        content: formatEntries(getMemories(guildId).slice(-10).reverse()),
        ephemeral: true,
        allowedMentions: noMentions
      });
      return;
    }

    if (action === 'remove') {
      const id = interaction.options.getString('id', true).trim();
      await interaction.reply({
        content: removeMemory(guildId, id) ? '指定したメモリーを削除しました。' : '指定したIDのメモリーが見つかりません。',
        ephemeral: true,
        allowedMentions: noMentions
      });
      return;
    }

    if (action === 'clear') {
      clearMemories(guildId);
      await interaction.reply({
        content: 'このサーバーの共有メモリーをすべて削除しました。',
        ephemeral: true,
        allowedMentions: noMentions
      });
    }
  }
};
