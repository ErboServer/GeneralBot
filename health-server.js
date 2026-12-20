const http = require('node:http');

function createHealthServer(getState) {
  return http.createServer((request, response) => {
    const method = request.method || 'GET';
    if (method !== 'GET' && method !== 'HEAD') {
      response.writeHead(405, {
        Allow: 'GET, HEAD',
        'Cache-Control': 'no-store'
      });
      response.end();
      return;
    }

    let pathname;
    try {
      pathname = new URL(request.url || '/', 'http://localhost').pathname;
    } catch {
      response.writeHead(400, { 'Cache-Control': 'no-store' });
      response.end();
      return;
    }

    const state = getState() || {};
    const now = Date.now();
    const startedAt = Number(state.startedAt) || now;
    const base = {
      service: 'GeneralBot',
      phase: state.phase || 'starting',
      uptimeSeconds: Math.max(0, Math.floor((now - startedAt) / 1000))
    };

    let statusCode = 200;
    let payload;

    if (pathname === '/healthz') {
      const ok = state.shuttingDown !== true;
      statusCode = ok ? 200 : 503;
      payload = { ...base, ok };
    } else if (pathname === '/readyz') {
      const ready = state.phase === 'ready' && state.shuttingDown !== true;
      statusCode = ready ? 200 : 503;
      payload = {
        ...base,
        ready,
        components: {
          general: state.general || 'unknown',
          serverStatus: state.status || 'unknown',
          ai: state.ai || 'unknown'
        }
      };
    } else if (pathname === '/') {
      payload = {
        ...base,
        message: 'Natsuki General Bot is running.',
        endpoints: ['/healthz', '/readyz']
      };
    } else {
      statusCode = 404;
      payload = { error: 'Not Found' };
    }

    const body = JSON.stringify(payload);
    response.writeHead(statusCode, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(body),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    response.end(method === 'HEAD' ? undefined : body);
  });
}

module.exports = { createHealthServer };
