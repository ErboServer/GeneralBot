class CooldownLimiter {
  constructor(defaultCooldownMs = 0) {
    this.defaultCooldownMs = defaultCooldownMs;
    this.entries = new Map();
    this.cleanupTimer = setInterval(() => this.cleanup(), Math.max(10000, Math.min(defaultCooldownMs || 60000, 60000)));
    this.cleanupTimer.unref?.();
  }

  check(key, cooldownMs = this.defaultCooldownMs) {
    const now = Date.now();
    const last = this.entries.get(key) || 0;
    const remaining = Math.max(0, cooldownMs - (now - last));
    if (remaining > 0) return { allowed: false, remainingMs: remaining };
    this.entries.set(key, now);
    return { allowed: true, remainingMs: 0 };
  }

  cleanup() {
    const now = Date.now();
    for (const [key, timestamp] of this.entries) {
      if (now - timestamp > this.defaultCooldownMs * 2 + 60000) this.entries.delete(key);
    }
  }

  destroy() {
    clearInterval(this.cleanupTimer);
    this.entries.clear();
  }
}

class ConcurrencyLimiter {
  constructor(limit = 1, maxQueue = 8) {
    this.limit = Math.max(1, limit);
    this.maxQueue = Math.max(0, maxQueue);
    this.active = 0;
    this.queue = [];
  }

  get busy() {
    return this.active >= this.limit;
  }

  run(task) {
    return new Promise((resolve, reject) => {
      if (this.busy && this.queue.length >= this.maxQueue) {
        const error = new Error('現在AIリクエストが集中しています。少し待ってから再試行してください。');
        error.code = 'AI_BUSY';
        reject(error);
        return;
      }
      this.queue.push({ task, resolve, reject });
      this.drain();
    });
  }

  drain() {
    while (this.active < this.limit && this.queue.length) {
      const item = this.queue.shift();
      this.active += 1;
      Promise.resolve()
        .then(item.task)
        .then(item.resolve, item.reject)
        .finally(() => {
          this.active -= 1;
          this.drain();
        });
    }
  }
}

module.exports = { CooldownLimiter, ConcurrencyLimiter };
