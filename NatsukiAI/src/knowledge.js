const fs = require('node:fs');
const path = require('node:path');

const knowledgePath = path.join(__dirname, '..', 'knowledge', 'kinokino.json');
const stopTerms = new Set([
  'サーバー', 'キノキノ', 'エルボ', 'について', '教えて', 'ください', 'ですか', 'です', 'ます', 'する', 'した', 'して',
  'いる', 'ある', 'こと', 'もの', 'これ', 'それ', 'どれ', 'どの', 'どんな', 'どう', 'なに', '何', 'とは', 'って',
  '機能', '方法', '使い方', '詳しく', '詳細', '一覧', '現在', 'この', 'その', 'など', 'また', 'および', 'から', 'まで',
  'できる', 'できます', '可能', '場合', '必要', '確認', 'したい', '知りたい', 'お願い'
]);

const expansions = [
  { pattern: /職業|仕事|ジョブ/u, terms: ['採掘士', '農家', '牧場民', '建築士', '素潜り漁師', '土堀屋', '砂掘屋', 'ネザーラック堀屋', 'きこり', 'jobs'] },
  { pattern: /建国|国家|国/u, terms: ['外交', '同盟', '領土', '文明レベル', '国家予算', '独自通貨'] },
  { pattern: /工業|生産|機械/u, terms: ['採掘機', '金属加工機', '石油採掘機', 'リサイクル機', '製糸機', '動力錬成機'] },
  { pattern: /農業|作物|栽培/u, terms: ['植物', '収穫', '種', '農家'] },
  { pattern: /料理|食べ物|食料/u, terms: ['料理機械', '製粉機', 'ジューサー', '料理図鑑', 'レシピ'] },
  { pattern: /銃|銃器|マガジン/u, terms: ['銃作成台', '弾丸', 'guns_system'] },
  { pattern: /鉄道|列車/u, terms: ['車両', '連結', '解結', 'バッテリー'] },
  { pattern: /文明開化祭|博覧会/u, terms: ['受付', 'クエスト', 'パビリオン', '開化ポイント', '開化基金'] },
  { pattern: /ガチャ/u, terms: ['恒常ガチャ', 'レアガチャ', '二つ名ガチャ', '記念ガチャ', '排出確率'] },
  { pattern: /チェスト|保護/u, terms: ['共有者', '所有者', 'protect_chest'] },
  { pattern: /転送|資源サーバー/u, terms: ['アイテム同期', 'データ転送'] },
  { pattern: /永久.?ban|無期限.?ban|ban期限|ban/iu, terms: ['期限', '日数', '解除日時', '自動解除', 'ban.js', 'ban'] }
];

let database = null;
let indexedDocuments = [];
let documentFrequency = new Map();

function normalizeText(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .toLocaleLowerCase('ja-JP')
    .replace(/§[0-9a-fk-or]/gi, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/[’'"`]/g, '')
    .replace(/[^\p{L}\p{N}_:.+-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(value, includeStopTerms = false) {
  const normalized = normalizeText(value);
  if (!normalized) return new Set();
  const terms = new Set();
  for (const token of normalized.match(/[a-z0-9][a-z0-9_.:+-]*/g) || []) {
    if (includeStopTerms || !stopTerms.has(token)) terms.add(token);
  }
  for (const run of normalized.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu) || []) {
    if (run.length === 1) {
      if (includeStopTerms || !stopTerms.has(run)) terms.add(run);
      continue;
    }
    if (run.length <= 12 && (includeStopTerms || !stopTerms.has(run))) terms.add(run);
    for (let index = 0; index < run.length - 1; index += 1) {
      const gram = run.slice(index, index + 2);
      if (includeStopTerms || (!stopTerms.has(gram) && !/^(?:の|に|は|を|が|と|で|も|へ|や|な|て|し|す|る|た|だ|ます|です)$/.test(gram))) {
        terms.add(gram);
      }
    }
  }
  return terms;
}

function loadKnowledge() {
  if (database) return database;
  try {
    const raw = fs.readFileSync(knowledgePath, 'utf8');
    database = JSON.parse(raw);
    if (!database || !Array.isArray(database.documents)) throw new Error('ナレッジデータの形式が正しくありません。');
    indexedDocuments = database.documents;
    documentFrequency = new Map();

    for (const doc of indexedDocuments) {
      const terms = new Set(tokenize(doc.title, true));
      for (const term of tokenize((doc.keywords || []).join(' '), true)) terms.add(term);
      for (const term of tokenize(doc.content, true)) terms.add(term);
      for (const term of terms) documentFrequency.set(term, (documentFrequency.get(term) || 0) + 1);
    }

    return database;
  } catch (error) {
    console.error('サーバーナレッジを読み込めませんでした:', error?.message || error);
    database = { schemaVersion: 0, documents: [] };
    indexedDocuments = [];
    documentFrequency = new Map();
    return database;
  }
}

function isBroadServerQuestion(query) {
  const text = normalizeText(query).replace(/\s/g, '');
  return /(?:どんな機能|何ができる|なにができる|機能一覧|機能を一覧|サーバーについて|サーバーの特徴|どんなサーバー|どういうサーバー|全体.*機能|機能.*全体)/u.test(text) || (/機能/u.test(text) && /サーバー|キノキノ|アドオン/u.test(text));
}

function isServerQuestion(query) {
  return /キノキノ|エルボ|サーバー|アドオン|建国|国家|文明|領土|職業|工業|機械|作物|料理|ガチャ|鉄道|銃|戦争|外交|国民|通貨|配布所|パビリオン|パビリオン|熟練度|チェスト保護|資源サーバー/u.test(String(query ?? ''));
}

function expandQueryTerms(query) {
  const terms = tokenize(query);
  for (const expansion of expansions) {
    if (expansion.pattern.test(query)) {
      for (const term of tokenize(expansion.terms.join(' '))) terms.add(term);
    }
  }
  return terms;
}

function calculateScore(query, queryTerms, doc) {
  let score = 0;
  let matched = 0;
  let weightedMatches = 0;
  const exactQuery = normalizeText(query).replace(/\s/g, '');
  const titleText = normalizeText(doc.title).replace(/\s/g, '');
  const contentText = normalizeText(doc.content).replace(/\s/g, '');
  if (exactQuery.length >= 3 && titleText.includes(exactQuery)) score += 70;
  else if (exactQuery.length >= 3 && contentText.includes(exactQuery)) score += 28;

  const titleTerms = tokenize(doc.title, true);
  const keywordTerms = tokenize((doc.keywords || []).join(' '), true);
  const contentTerms = tokenize(doc.content, true);

  for (const term of queryTerms) {
    const df = documentFrequency.get(term) || 0;
    const idf = Math.log(1 + (indexedDocuments.length + 1) / (df + 1));
    if (titleTerms.has(term) || keywordTerms.has(term) || contentTerms.has(term)) {
      matched += 1;
      if (titleTerms.has(term)) {
        score += idf * 5;
        weightedMatches += 5;
      } else if (keywordTerms.has(term)) {
        score += idf * 3.5;
        weightedMatches += 3.5;
      } else {
        score += idf;
        weightedMatches += 1;
      }
    }
  }

  const coverage = queryTerms.size ? matched / queryTerms.size : 0;
  score *= 0.55 + coverage * 0.9;
  score += Number(doc.priority || 0) * 0.7;
  if (doc.kind === 'recipe') score += 1.2;
  if (doc.kind === 'script_summary') score += 0.5;
  return { score, coverage, matched, weightedMatches };
}

function selectBroadOverview(query) {
  const terms = tokenize(query);
  const overviewDocs = indexedDocuments.filter((doc) => doc.kind === 'overview' || doc.kind === 'metadata' || doc.kind === 'module_index');
  if (terms.size <= 2 || /機能|できる|何|一覧|全体|特徴/u.test(query)) {
    return overviewDocs.sort((a, b) => Number(b.priority || 0) - Number(a.priority || 0)).slice(0, 9);
  }
  return [];
}

function releaseKnowledge() {
  database = null;
  indexedDocuments = [];
  documentFrequency = new Map();
  if (typeof global.gc === 'function') global.gc();
}

function toPublicDocument(doc) {
  return {
    title: doc.title,
    content: doc.content,
    category: doc.category,
    kind: doc.kind,
    source: doc.source,
    priority: doc.priority
  };
}

function searchKnowledge(query, limit = 8) {
  loadKnowledge();
  try {
    const safeQuery = String(query ?? '').trim();
    if (!safeQuery || !indexedDocuments.length) return [];
    const broad = isBroadServerQuestion(safeQuery);
    if (broad) {
      return selectBroadOverview(safeQuery)
        .slice(0, Math.min(Math.max(limit, 1), 12))
        .map(toPublicDocument);
    }

    const queryTerms = expandQueryTerms(safeQuery);
    if (!queryTerms.size) return [];
    const ranked = [];
    for (const doc of indexedDocuments) {
      const result = calculateScore(safeQuery, queryTerms, doc);
      if (result.matched < 1 || result.coverage < 0.08 || result.score < 2.1) continue;
      ranked.push({ doc, ...result });
    }
    ranked.sort((a, b) => b.score - a.score || b.coverage - a.coverage || Number(b.doc.priority || 0) - Number(a.doc.priority || 0));

    let focused = ranked;
    if (/(?:永久\s*BAN|無期限\s*BAN|BAN期限|BAN|バン)/iu.test(safeQuery)) {
      focused = ranked.filter((item) => /(?:scripts\/ban\.js|scripts\/discords\/bans\.js)$/.test(item.doc.source) || item.doc.source === 'generated:rules');
    } else if (/(?:チェスト保護|チェスト|共有者)/u.test(safeQuery)) {
      focused = ranked.filter((item) => /user\/protect_chest\.js$/.test(item.doc.source) || item.doc.source === 'generated:rules' || item.doc.source === 'generated:player');
    } else if (/(?:文明開化祭|パビリオン|開化ポイント|開化基金)/u.test(safeQuery)) {
      focused = ranked.filter((item) => /festival\//.test(item.doc.source) || item.doc.source === 'generated:festival' || item.doc.source === 'generated:overview');
    } else if (/(?:職業|ジョブ|採掘士|農家|牧場民|建築士|素潜り漁師|きこり)/u.test(safeQuery)) {
      focused = ranked.filter((item) => /country\/jobs\.js$/.test(item.doc.source) || item.doc.source === 'generated:economy' || /country\/config\.js$/.test(item.doc.source));
    } else if (/(?:鉄道|列車|連結|解結)/u.test(safeQuery)) {
      focused = ranked.filter((item) => /train\//.test(item.doc.source) || item.doc.source === 'generated:transport' || item.doc.source === 'generated:overview');
    } else if (/(?:銃|銃器|弾丸|マガジン|火縄銃)/u.test(safeQuery)) {
      focused = ranked.filter((item) => /(?:scripts\/guns\/|recipes\/guns\/|items\/guns\/|entities\/.*gun)/.test(item.doc.source) || item.doc.source === 'generated:overview');
    } else if (/(?:採掘機|石油採掘機|工業機械|生産機械|加工機|製糸機|錬成機|リサイクル機|工業|機械)/u.test(safeQuery)) {
      focused = ranked.filter((item) => item.doc.source === 'generated:industry' || /(?:scripts\/factory\/|recipes\/machine\/|items\/factries\/)/.test(item.doc.source));
    } else if (/(?:農業|作物|栽培|料理|食料|食べ物|水分|牧場|畜産)/u.test(safeQuery)) {
      focused = ranked.filter((item) => item.doc.source === 'generated:nature' || /(?:scripts\/nature\/|recipes\/nature\/|items\/(?:food|nature)\/|entities\/.*(?:cow|sheep|chicken|pig))/i.test(item.doc.source));
    } else if (/(?:お金|稼ぐ|収入|通貨|経済|ショップ|売買|国家予算)/u.test(safeQuery)) {
      focused = ranked.filter((item) => item.doc.source === 'generated:economy' || /(?:scripts\/country\/(?:money|jobs|shop|shops)|scripts\/shop\/)/.test(item.doc.source));
    } else if (/(?:建国|国家|文明レベル|領土|同盟|外交)/u.test(safeQuery)) {
      focused = ranked.filter((item) => item.doc.source === 'generated:country' || /scripts\/country\//.test(item.doc.source));
    }

    if (!focused.length) focused = ranked;

    const selected = [];
    const sourceCounts = new Map();
    const categoryCounts = new Map();
    for (const item of focused) {
      const source = item.doc.source;
      const category = item.doc.category;
      const sourceCount = sourceCounts.get(source) || 0;
      if (sourceCount >= 2) continue;
      if ((categoryCounts.get(category) || 0) >= 3 && selected.length >= 4) continue;
      selected.push(item.doc);
      sourceCounts.set(source, sourceCount + 1);
      categoryCounts.set(category, (categoryCounts.get(category) || 0) + 1);
      if (selected.length >= Math.min(Math.max(limit, 1), 12)) break;
    }
    return selected.map(toPublicDocument);
  } finally {
    releaseKnowledge();
  }
}

function formatKnowledgeResults(results, maxCharacters = 14500) {
  const list = Array.isArray(results) ? results : [];
  if (!list.length) return '';
  const sections = [];
  let used = 0;
  for (let index = 0; index < list.length; index += 1) {
    const doc = list[index];
    const contentLimit = doc.kind === 'overview' ? 1450 : doc.kind === 'recipe' ? 900 : 1300;
    const content = String(doc.content || '').trim().slice(0, contentLimit);
    const section = [
      `[資料${index + 1}] ${doc.title}`,
      `分類: ${doc.category}`,
      `種別: ${doc.kind}`,
      `参照元: ${doc.source}`,
      `内容:\n${content}`
    ].join('\n');
    if (used + section.length > maxCharacters) break;
    sections.push(section);
    used += section.length;
  }
  return sections.join('\n\n');
}

function getKnowledgeStatus() {
  const data = loadKnowledge();
  return {
    version: data.schemaVersion || 0,
    generatedAt: data.generatedAt || null,
    sourceName: data.sourceName || null,
    sourceFileCount: Number(data.sourceFileCount || 0),
    activeScriptCount: Number(data.activeScriptCount || 0),
    documentCount: indexedDocuments.length
  };
}

module.exports = { searchKnowledge, formatKnowledgeResults, isServerQuestion, getKnowledgeStatus };
