/**
 * Post-order walk: every id of `ids` after the ids `next(id)` names (restricted to `ids` when
 * `within` is given). An id is visited once, so a cycle ends instead of looping.
 */
function postOrder(ids, next, within = null) {
  const seen = new Set();
  const out = [];
  const walk = (id) => {
    if (seen.has(id)) return;
    seen.add(id);
    next(id).filter((n) => !within || within.includes(n)).forEach(walk);
    out.push(id);
  };
  ids.forEach(walk);
  return out;
}

module.exports = { postOrder };
