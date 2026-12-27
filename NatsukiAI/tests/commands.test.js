const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('スラッシュコマンド名が重複していない', () => {
  const commandsPath = path.join(__dirname, '..', 'commands');
  const files = fs.readdirSync(commandsPath).filter(file => file.endsWith('.js')).sort();
  const names = files.map(file => require(path.join(commandsPath, file)).data.name);
  assert.equal(new Set(names).size, names.length);
  assert.ok(names.includes('memory'));
  assert.ok(names.includes('web'));
});
