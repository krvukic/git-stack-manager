/**
 * Render-model rows trimmed to the fields the graph reads.
 *
 * Lane assignment needs a commit's sha and first parent, plus the row type, which puts a row
 * on the trunk spine. The graph reads nothing else that `buildModel` emits, such as subjects,
 * badges, and branch details. Building those fields would only hide the topology that each
 * test is about.
 */

/** @typedef {import("#ui/renderModel").Row} Row */

/**
 * @param {string} sha
 * @param {string | null} parent
 * @returns {Row}
 */
export function commit(sha, parent) {
  return /** @type {Row} */ ({
    type: "commit",
    commit: { sha, parents: parent ? [parent] : [] },
  });
}

/**
 * @param {string} sha
 * @returns {Row}
 */
export function trunkTip(sha) {
  return /** @type {Row} */ ({ type: "trunk-tip", sha });
}

/**
 * @param {string} sha
 * @returns {Row}
 */
export function base(sha) {
  return /** @type {Row} */ ({ type: "base", sha });
}

/**
 * @param {number} [count]
 * @returns {Row}
 */
export function ellipsis(count = 3) {
  return { type: "ellipsis", count };
}
