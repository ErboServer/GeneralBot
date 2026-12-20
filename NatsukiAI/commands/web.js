const { SlashCommandBuilder } = require('discord.js');
const { searchWeb, buildWebEmbeds } = require('../src/web');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('web')
    .setDescription('Webを調べる')
    .setDMPermission(false)
    .addSubcommand((subcommand) =>
      subcommand
        .setName('search')
        .setDescription('Web検索を行う')
        .addStringOption((option) =>
          option.setName('query').setDescription('検索したい内容').setMaxLength(300).setRequired(true)
        )
    ),
  async execute(interaction) {
    const query = interaction.options.getString('query', true).trim();
    await interaction.deferReply();

    try {
      const results = await searchWeb(query, 8);
      const embeds = buildWebEmbeds(results, query);
      await interaction.editReply({
        content: results.length ? undefined : '検索結果は見つかりませんでした。',
        embeds
      });
    } catch (error) {
      console.error('Web検索エラー:', error);
      await interaction.editReply('Web検索に失敗しました。少し待ってから再試行してください。').catch(() => {});
    }
  }
};
