const tails = new Map();

async function acquire(key) {
  const previous = tails.get(key) || Promise.resolve();
  let open;
  const gate = new Promise((resolve) => { open = resolve; });
  const tail = previous.then(() => gate);
  tails.set(key, tail);
  await previous;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    open();
    if (tails.get(key) === tail) tails.delete(key);
  };
}

async function withLock(key, fn) {
  const release = await acquire(key);
  try { return await fn(); } finally { release(); }
}

module.exports = { acquire, withLock };
