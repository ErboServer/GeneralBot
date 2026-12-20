const test = require('node:test');
const assert = require('node:assert/strict');
const { createHealthServer } = require('../health-server');

test('health endpoints report liveness and readiness without exposing secrets', async () => {
  const state = {
    phase: 'starting',
    general: 'connecting',
    status: 'connected',
    ai: 'starting',
    shuttingDown: false,
    startedAt: Date.now()
  };
  const server = createHealthServer(() => state);

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const healthResponse = await fetch(`${baseUrl}/healthz`);
    assert.equal(healthResponse.status, 200);
    const health = await healthResponse.json();
    assert.equal(health.ok, true);
    assert.equal(health.service, 'GeneralBot');

    const startingResponse = await fetch(`${baseUrl}/readyz`);
    assert.equal(startingResponse.status, 503);
    const starting = await startingResponse.json();
    assert.equal(starting.ready, false);
    assert.equal(starting.components.general, 'connecting');

    state.general = 'connected';
    state.ai = 'connected';
    state.phase = 'ready';

    const readyResponse = await fetch(`${baseUrl}/readyz`);
    assert.equal(readyResponse.status, 200);
    const ready = await readyResponse.json();
    assert.equal(ready.ready, true);
    assert.equal(JSON.stringify(ready).includes('TOKEN'), false);

    const missingResponse = await fetch(`${baseUrl}/missing`);
    assert.equal(missingResponse.status, 404);
  } finally {
    const closed = new Promise(resolve => server.close(resolve));
    server.closeAllConnections();
    await closed;
  }
});
