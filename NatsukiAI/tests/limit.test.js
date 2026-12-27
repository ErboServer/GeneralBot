const test = require('node:test');
const assert = require('node:assert/strict');
const { ConcurrencyLimiter } = require('../src/limit');

test('同時実行数と待機キューの上限を守る', async () => {
  const limiter = new ConcurrencyLimiter(1, 1);
  let releaseFirst;
  const first = limiter.run(() => new Promise(resolve => {
    releaseFirst = resolve;
  }));

  await Promise.resolve();

  const second = limiter.run(async () => 'second');
  await assert.rejects(
    limiter.run(async () => 'third'),
    error => error.code === 'AI_BUSY'
  );

  releaseFirst('first');
  assert.equal(await first, 'first');
  assert.equal(await second, 'second');
});
