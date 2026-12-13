
const activePlaybacks = new Map();

function begin(hash) {
  const normalizedHash = hash.toLowerCase();

  const current = activePlaybacks.get(normalizedHash) || 0;

  activePlaybacks.set(normalizedHash, current + 1);

  let released = false;

  return function release() {
    if (released) return;

    released = true;

    const count = activePlaybacks.get(normalizedHash) || 0;

    if (count <= 1) {
      activePlaybacks.delete(normalizedHash);
    } else {
      activePlaybacks.set(normalizedHash, count - 1);
    }
  };
}

function isActive(hash) {
  return activePlaybacks.has(hash.toLowerCase());
}

module.exports = {
  begin,
  isActive,
};
