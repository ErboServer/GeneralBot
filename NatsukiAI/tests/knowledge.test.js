const test = require('node:test');
const assert = require('node:assert/strict');
const { searchKnowledge, getKnowledgeStatus } = require('../src/knowledge');

test('ナレッジ索引が読み込まれる', () => {
  const status = getKnowledgeStatus();
  assert.ok(status.documentCount > 1000);
  assert.ok(status.sourceFileCount > 1000);
});

test('サーバー全体の機能質問に概要資料を返す', () => {
  const results = searchKnowledge('このサーバーの機能を詳しく教えて', 9);
  assert.ok(results.some((item) => item.title === 'サーバー全体の機能概要'));
  assert.ok(results.some((item) => item.title === '建国・国家・外交・領土・文明レベル'));
  assert.ok(results.some((item) => item.title === '工業・生産機械'));
});

test('職業の質問に職業実装を返す', () => {
  const results = searchKnowledge('職業には何がある？', 9);
  assert.ok(results.some((item) => item.source.endsWith('country/jobs.js')));
});

test('レシピの質問にクラフト定義を返す', () => {
  const results = searchKnowledge('加工機の作り方', 9);
  assert.ok(results.some((item) => item.kind === 'recipe' && item.source.includes('metalworking_machine.json')));
});

test('イベント質問に文明開化祭の実装を返す', () => {
  const results = searchKnowledge('文明開化祭のパビリオン機能', 9);
  assert.ok(results.some((item) => item.source.endsWith('festival/main.js')));
});

test('チェスト保護の質問に専用スクリプトを返す', () => {
  const results = searchKnowledge('チェスト保護の使い方', 9);
  assert.ok(results.some((item) => item.source.endsWith('user/protect_chest.js')));
});

test('BANの期限と永久BAN非対応を実装資料から確認できる', () => {
  const results = searchKnowledge('永久BANに対応している？', 8);
  const summary = results.find((item) => item.source.endsWith('scripts/ban.js') && item.kind === 'script_summary');
  const rules = results.find((item) => item.source === 'generated:rules');
  assert.ok(summary);
  assert.ok(summary.content.includes('日数'));
  assert.ok(summary.content.includes('永久BAN・無期限'));
  assert.ok(rules);
  assert.ok(rules.content.includes('永久BAN・無期限'));
});

test('銃の質問では銃システムを優先し無関係なタイマー処理を除外する', () => {
  const results = searchKnowledge('銃の種類と使い方', 9);
  assert.ok(results.some((item) => item.source.endsWith('guns/guns_system.js')));
  assert.ok(results.every((item) => !item.source.endsWith('scripts/intervals.js')));
});

test('工業機械の質問では工場機能と機械レシピを優先する', () => {
  const results = searchKnowledge('工業機械は何がある？', 9);
  assert.ok(results.some((item) => item.source === 'generated:industry'));
  assert.ok(results.every((item) => item.source === 'generated:industry' || item.source.includes('scripts/factory/') || item.source.includes('recipes/machine/') || item.source.includes('items/factries/')));
});

test('文明レベルの質問では国家関連資料を優先する', () => {
  const results = searchKnowledge('文明レベルを上げる方法', 9);
  assert.ok(results.some((item) => item.source === 'generated:country'));
  assert.ok(results.every((item) => item.source === 'generated:country' || item.source.includes('scripts/country/')));
});
