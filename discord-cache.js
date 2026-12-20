const { Options } = require('discord.js');

const lowMemoryCache = Options.cacheWithLimits({
  ...Options.DefaultMakeCacheSettings,
  MessageManager: 0,
  GuildMemberManager: 0,
  PresenceManager: 0,
  ReactionManager: 0,
  GuildScheduledEventManager: 0
});

module.exports = { lowMemoryCache };
