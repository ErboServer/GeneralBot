const { EmbedBuilder } = require('discord.js');
const { config } = require('./config');

function cleanText(value, maxLength = 240) {
  const text = String(value ?? '')
    .replace(/\r/g, '')
    .replace(/\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!maxLength || text.length <= maxLength) return text;
  return text.slice(0, Math.max(1, maxLength - 1)) + '…';
}

function decodeHtmlEntities(text) {
  return String(text ?? '')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x2F;|&#47;/gi, '/')
    .replace(/&nbsp;/gi, ' ');
}

function stripTags(text) {
  return decodeHtmlEntities(String(text ?? '').replace(/<[^>]*>/g, ''));
}

function normalizeUrl(rawUrl) {
  try {
    const url = new URL(decodeHtmlEntities(rawUrl), 'https://duckduckgo.com');
    if (url.hostname.endsWith('duckduckgo.com') && url.pathname === '/l/' && url.searchParams.get('uddg')) {
      return normalizeUrl(url.searchParams.get('uddg'));
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    return url.toString();
  } catch {
    return '';
  }
}

function shouldUseWebSearch(query) {
  const text = String(query ?? '').normalize('NFKC').toLowerCase();
  const externalIntent = /(?:インターネット|web検索|ウェブ検索|ニュース|時事|天気|株価|為替|外部サイト|一般的な情報|世間の|最新ニュース|公式サイト)/u.test(text);
  const serverIntent = /(?:キノキノ|エルボ|このサーバー|サーバーの|アドオン|文明レベル|建国|国家|領土|職業|工業|銃|ガチャ|パビリオン|チェスト保護|熟練度)/u.test(text);
  if (serverIntent && !externalIntent) return false;
  return externalIntent || /(?:最新|最近|今日|明日|ニュース|話題|価格|値段|料金|比較|レビュー|リリース|時刻|天気|バージョン|v\d)/u.test(text);
}

async function fetchWithTimeout(url, options = {}, timeoutMs = config.webSearchTimeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function extractResultBlocks(html) {
  const matches = [];
  const regex = /<a[^>]*class=["'][^"']*result__a[^"']*["'][^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = regex.exec(html))) matches.push({ index: match.index, rawUrl: match[1], rawTitle: match[2] });
  return matches;
}

async function searchWeb(query, limit = config.webSearchLimit) {
  const cleanQuery = cleanText(query, 300);
  if (!cleanQuery) return [];

  const safeLimit = Math.min(Math.max(Number(limit) || config.webSearchLimit, 1), 10);
  const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(cleanQuery)}`;
  const response = await fetchWithTimeout(url, {
    headers: {
      'user-agent': 'NatsukiAI/1.1 (+https://discord.com)',
      'accept-language': 'ja-JP,ja;q=0.9,en;q=0.8',
      accept: 'text/html,application/xhtml+xml'
    }
  });

  if (!response.ok) throw new Error(`Web search failed: ${response.status}`);

  const html = await response.text();
  const results = [];
  const seen = new Set();
  const blocks = extractResultBlocks(html);

  for (const block of blocks) {
    if (results.length >= safeLimit) break;
    const title = cleanText(stripTags(block.rawTitle), 120);
    const link = normalizeUrl(block.rawUrl);
    if (!title || !link || seen.has(link)) continue;

    const excerpt = html.slice(block.index, block.index + 4000);
    const snippetMatch = excerpt.match(/class=["'][^"']*result__snippet[^"']*["'][^>]*>([\s\S]*?)<\/(?:a|div|span)>/i);
    const snippet = snippetMatch ? cleanText(stripTags(snippetMatch[1]), 260) : '';

    seen.add(link);
    results.push({ title, url: link, snippet, source: 'duckduckgo' });
  }

  return results;
}

function formatWebResults(results, query = '') {
  const header = query ? `Web検索結果: ${cleanText(query, 80)}` : 'Web検索結果';
  if (!Array.isArray(results) || !results.length) return `${header}\n見つかりませんでした。`;

  return [
    header,
    '',
    ...results.map((result, index) => {
      const lines = [`${index + 1}. ${cleanText(result?.title || 'No title', 120)}`, cleanText(result?.url || '', 400)];
      if (result?.snippet) lines.push(cleanText(result.snippet, 260));
      return lines.join('\n');
    })
  ].join('\n');
}

function buildWebEmbeds(results, query = '') {
  const safeQuery = cleanText(query, 100);
  const list = Array.isArray(results) ? results.slice(0, 10) : [];
  if (!list.length) {
    return [new EmbedBuilder().setColor(0x5865f2).setTitle(safeQuery ? `Web検索結果: ${safeQuery}` : 'Web検索結果').setDescription('見つかりませんでした。').setTimestamp(new Date())];
  }

  const embeds = [];
  for (let i = 0; i < list.length; i += 4) {
    const pageItems = list.slice(i, i + 4);
    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle(safeQuery ? `Web検索結果: ${safeQuery}` : 'Web検索結果')
      .setFooter({ text: `${list.length}件中 ${i + 1}-${Math.min(i + 4, list.length)}件` })
      .setTimestamp(new Date());

    for (let index = 0; index < pageItems.length; index += 1) {
      const item = pageItems[index];
      const title = cleanText(item?.title || 'タイトルなし', 90);
      const url = cleanText(item?.url || '', 700);
      const snippet = cleanText(item?.snippet || '説明なし', 260);
      embed.addFields({
        name: `${i + index + 1}. ${title}`.slice(0, 256),
        value: `${snippet}\n${url}`.slice(0, 1024),
        inline: false
      });
    }
    embeds.push(embed);
  }

  return embeds;
}

module.exports = { searchWeb, formatWebResults, buildWebEmbeds, shouldUseWebSearch };
