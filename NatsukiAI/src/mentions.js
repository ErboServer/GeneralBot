const USER_MENTION = /<@!?(\d{17,20})>/g;
const ROLE_MENTION = /<@&(\d{17,20})>/g;
const LEFTOVER_MENTION = /<@[!&]?\d+>/g;
const BROADCAST_MENTION = /@(everyone|here)/gi;
const MAX_USER_LOOKUPS = 20;
const FALLBACK_USER_NAME = 'ユーザー';
const FALLBACK_ROLE_NAME = 'ロール';

function getNoMentions() {
  return { parse: [], users: [], roles: [], repliedUser: false };
}

function neutralizeMentions(text) {
  return String(text ?? '')
    .replace(LEFTOVER_MENTION, '')
    .replace(BROADCAST_MENTION, '$1');
}

async function lookupUserName(id, guild) {
  const cachedMember = guild?.members?.cache?.get(id);
  if (cachedMember?.displayName) return cachedMember.displayName;

  const fetchedMember = await guild?.members?.fetch(id).catch(() => null);
  if (fetchedMember?.displayName) return fetchedMember.displayName;

  const client = guild?.client;
  const user = client?.users?.cache?.get(id) ?? (await client?.users?.fetch(id).catch(() => null));
  return user?.globalName || user?.username || FALLBACK_USER_NAME;
}

function lookupRoleName(id, guild) {
  return guild?.roles?.cache?.get(id)?.name || FALLBACK_ROLE_NAME;
}

async function replaceMentions(text, guild) {
  const value = String(text ?? '');
  if (!value.includes('<@') && !/@(?:everyone|here)/i.test(value)) return value;

  const userIds = [...new Set([...value.matchAll(USER_MENTION)].map((match) => match[1]))].slice(0, MAX_USER_LOOKUPS);
  const userNames = new Map();
  await Promise.all(
    userIds.map(async (id) => {
      const name = await lookupUserName(id, guild).catch(() => FALLBACK_USER_NAME);
      userNames.set(id, neutralizeMentions(name).trim() || FALLBACK_USER_NAME);
    })
  );

  const replaced = value
    .replace(USER_MENTION, (_, id) => userNames.get(id) ?? FALLBACK_USER_NAME)
    .replace(ROLE_MENTION, (_, id) => neutralizeMentions(lookupRoleName(id, guild)).trim() || FALLBACK_ROLE_NAME);

  return neutralizeMentions(replaced);
}

module.exports = { getNoMentions, neutralizeMentions, replaceMentions };
