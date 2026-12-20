const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { setAiChannel, clearAiChannel, getAiChannel } = require('../src/store');

function hasManageGuild(interaction) {
  return interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) === true;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('ai-channel')
    .setDescription('自動回答するチャンネルを設定する')
    .setDMPermission(false)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((subcommand) => subcommand.setName('set').setDescription('このチャンネルを自動回答チャンネルにする'))
    .addSubcommand((subcommand) => subcommand.setName('clear').setDescription('自動回答チャンネルを解除する'))
    .addSubcommand((subcommand) => subcommand.setName('show').setDescription('現在の設定を表示する')),
  async execute(interaction) {
    if (!hasManageGuild(interaction)) {
      await interaction.reply({ content: 'この操作には「サーバーを管理」権限が必要です。', ephemeral: true });
      return;
    }

    const action = interaction.options.getSubcommand();
    if (action === 'set') {
      if (!interaction.channel?.isTextBased?.()) {
        await interaction.reply({ content: 'このチャンネルでは自動回答を設定できません。', ephemeral: true });
        return;
      }
      if (!setAiChannel(interaction.guildId, interaction.channelId)) {
        await interaction.reply({ content: 'チャンネル設定を保存できませんでした。', ephemeral: true });
        return;
      }
      await interaction.reply({ content: `自動回答チャンネルを <#${interaction.channelId}> に設定しました。`, ephemeral: true });
      return;
    }

    if (action === 'clear') {
      clearAiChannel(interaction.guildId);
      await interaction.reply({ content: '自動回答チャンネルを解除しました。', ephemeral: true });
      return;
    }

    const channelId = getAiChannel(interaction.guildId);
    await interaction.reply({
      content: channelId ? `現在の自動回答チャンネル: <#${channelId}>` : '自動回答チャンネルは未設定です。',
      ephemeral: true
    });
  }
};
