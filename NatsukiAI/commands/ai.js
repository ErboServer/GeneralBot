const { SlashCommandBuilder } = require('discord.js');
const { askAI } = require('../src/ai');
const { sendLongInteraction } = require('../src/respond');
const { replaceMentions, neutralizeMentions, getNoMentions } = require('../src/mentions');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('ai')
    .setDescription('AIに質問する')
    .setDMPermission(false)
    .addSubcommand((subcommand) =>
      subcommand
        .setName('ask')
        .setDescription('AIに質問する')
        .addStringOption((option) =>
          option.setName('question').setDescription('質問内容').setMaxLength(300).setRequired(true)
        )
    ),
  async execute(interaction, context) {
    const rawQuestion = interaction.options.getString('question', true).trim();
    await interaction.deferReply();

    try {
      const question = await replaceMentions(rawQuestion, interaction.guild);
      const recent = context?.getRecentMessages?.(interaction.channelId) || [];
      const cooldown = context?.checkAiCooldown?.(`${interaction.guildId}:${interaction.user.id}`);
      if (cooldown && !cooldown.allowed) {
        await interaction.editReply({
          content: `連続リクエストが多すぎます。あと ${Math.ceil(cooldown.remainingMs / 1000)} 秒ほど待ってください。`,
          allowedMentions: getNoMentions()
        });
        return;
      }

      const answer = context?.runAiRequest
        ? await context.runAiRequest({ guildId: interaction.guildId, channel: interaction.channel, question, recent })
        : await askAI(interaction.guildId, question, { recentMessages: recent });

      await sendLongInteraction(interaction, answer);
    } catch (error) {
      console.error('AIコマンドエラー:', error);
      const message = neutralizeMentions(error?.message || 'AIの処理に失敗しました。少し待ってから再試行してください。');
      await interaction.editReply({ content: message, allowedMentions: getNoMentions() }).catch(async () => {
        await interaction.followUp({ content: message, ephemeral: true, allowedMentions: getNoMentions() }).catch(() => {});
      });
    }
  }
};
