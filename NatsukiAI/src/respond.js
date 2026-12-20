const { replaceMentions, getNoMentions } = require('./mentions');

const DISCORD_MESSAGE_LIMIT = 2000;

function splitText(text, limit = 1900) {
  const safeLimit = Math.min(Math.max(Number(limit) || 1900, 100), DISCORD_MESSAGE_LIMIT);
  const value = String(text ?? '').replace(/\r/g, '').trim();
  if (!value) return [];
  if (value.length <= safeLimit) return [value];

  const chunks = [];
  let remaining = value;

  while (remaining.length > safeLimit) {
    let cut = remaining.lastIndexOf('\n', safeLimit + 1);
    if (cut < 200) cut = remaining.lastIndexOf(' ', safeLimit + 1);
    if (cut < 200) cut = safeLimit;
    const chunk = remaining.slice(0, cut).trim();
    if (chunk) chunks.push(chunk);
    remaining = remaining.slice(cut).trimStart();
  }

  if (remaining) chunks.push(remaining.slice(0, safeLimit));
  return chunks.filter((chunk) => chunk.length <= DISCORD_MESSAGE_LIMIT);
}

async function sendReply(message, content) {
  const safeContent = await replaceMentions(content, message.guild);
  return message.reply({ content: safeContent, allowedMentions: getNoMentions() });
}

async function sendLongInteraction(interaction, text) {
  const safeText = await replaceMentions(text, interaction.guild);
  const chunks = splitText(safeText);
  if (!chunks.length) {
    const content = '応答を生成できませんでした。';
    if (interaction.replied || interaction.deferred) {
      await interaction.editReply({ content, allowedMentions: getNoMentions() }).catch(async () => {
        await interaction.followUp({ content, ephemeral: true, allowedMentions: getNoMentions() }).catch(() => {});
      });
    } else {
      await interaction.reply({ content, ephemeral: true, allowedMentions: getNoMentions() }).catch(() => {});
    }
    return;
  }

  if (!interaction.deferred && !interaction.replied) await interaction.deferReply();
  await interaction.editReply({ content: chunks[0], allowedMentions: getNoMentions() });

  for (let i = 1; i < chunks.length; i += 1) {
    await interaction.followUp({ content: chunks[i], allowedMentions: getNoMentions() });
  }
}

async function sendLongMessage(message, text) {
  const safeText = await replaceMentions(text, message.guild);
  const chunks = splitText(safeText);
  if (!chunks.length) {
    await sendReply(message, '応答を生成できませんでした。').catch(() => {});
    return;
  }

  await message.reply({ content: chunks[0], allowedMentions: getNoMentions() });
  for (let i = 1; i < chunks.length; i += 1) {
    await message.channel.send({ content: chunks[i], allowedMentions: getNoMentions() });
  }
}

module.exports = { splitText, sendReply, sendLongInteraction, sendLongMessage };
