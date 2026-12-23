import assert from "node:assert/strict";
import test from "node:test";

import {
  Direction,
  buildTabBlocks,
  getAdjacentBlockIndex,
  getBlockNavigationTarget,
  getSplitPaneCycleTarget,
  isSplitTab,
  setRememberedTabId,
  sortTabBlocksByRecentUse,
  unfocusedNewTabIds,
} from "../src/shared/navigation.js";

/**
 * @param {number} id
 * @param {number} index
 * @param {{ windowId?: number, active?: boolean, lastAccessed?: number, splitViewId?: number }} [options]
 */
function tab(id, index, options = {}) {
  return {
    id,
    index,
    windowId: options.windowId ?? 1,
    active: options.active ?? false,
    lastAccessed: options.lastAccessed ?? 0,
    splitViewId: options.splitViewId,
  };
}

test("finds unfocused New Tab tabs without closing active or loading tabs", () => {
  assert.deepEqual(unfocusedNewTabIds([
    { id: 1, active: true, url: "chrome://newtab/", title: "New Tab" },
    { id: 2, active: false, url: "chrome://newtab/", title: "New Tab" },
    { id: 3, active: false, url: "helium://new-tab/", title: "New Tab" },
    { id: 4, active: false, url: "about:newtab", title: "New Tab" },
    { id: 5, active: false, url: "https://example.com/", title: "New Tab" },
    { id: 6, active: false, url: "", title: "New Tab" },
    { id: 7, active: false, pendingUrl: "https://example.com/", title: "New Tab" },
    { id: 8, active: false, url: "chrome://new-tab-page/", title: "" },
    { id: 9, active: false, url: "helium://internal-new-tab", title: "New Split Tab" },
  ]), [2, 3, 4, 5, 6, 8, 9]);
});

test("recognizes split membership without treating a missing ID as split", () => {
  assert.equal(isSplitTab(tab(1, 0), -1), false);
  assert.equal(isSplitTab(tab(1, 0, { splitViewId: -1 }), -1), false);
  assert.equal(isSplitTab(tab(1, 0, { splitViewId: 0 }), -1), true);
});

test("groups split members into one ordered block", () => {
  const tabs = [
    tab(4, 3),
    tab(3, 2, { splitViewId: 10, active: true, lastAccessed: 10 }),
    tab(2, 1, { splitViewId: 10, lastAccessed: 20 }),
    tab(1, 0, { splitViewId: -1 }),
  ];

  assert.deepEqual(buildTabBlocks(tabs), [
    { type: "tab", key: "tab:1", members: [tabs[3]], active: false, lastAccessed: 0 },
    {
      type: "split",
      key: "split:1:10",
      windowId: 1,
      splitViewId: 10,
      members: [tabs[2], tabs[1]],
      active: true,
      lastAccessed: 20,
    },
    { type: "tab", key: "tab:4", members: [tabs[0]], active: false, lastAccessed: 0 },
  ]);
});

test("treats a lone visible split member as an ordinary tab", () => {
  const lone = tab(2, 1, { windowId: 7, splitViewId: 42 });
  assert.deepEqual(buildTabBlocks([lone]), [
    { type: "tab", key: "split:7:42", members: [lone], active: false, lastAccessed: 0 },
  ]);
});

test("does not combine equal split IDs from different windows", () => {
  const blocks = buildTabBlocks([
    tab(1, 0, { windowId: 7, splitViewId: 42 }),
    tab(2, 1, { windowId: 7, splitViewId: 42 }),
    tab(3, 0, { windowId: 8, splitViewId: 42 }),
    tab(4, 1, { windowId: 8, splitViewId: 42 }),
  ]);
  assert.deepEqual(
    blocks.map((block) => [block.key, block.members.map((member) => member.id)]),
    [["split:7:42", [1, 2]], ["split:8:42", [3, 4]]],
  );
});

test("groups split members even if their tab indices are not adjacent", () => {
  const tabs = [
    tab(1, 0, { splitViewId: 10 }),
    tab(2, 1),
    tab(3, 2, { splitViewId: 10 }),
  ];

  const blocks = buildTabBlocks(tabs);
  assert.equal(blocks.length, 2);
  assert.deepEqual(blocks[0].members.map((member) => member.id), [1, 3]);
  assert.deepEqual(blocks[1].members.map((member) => member.id), [2]);
});

test("sorts tab blocks by recent use instead of open position", () => {
  const blocks = sortTabBlocksByRecentUse(buildTabBlocks([
    tab(1, 0, { active: true, lastAccessed: 30 }),
    tab(2, 1, { lastAccessed: 10 }),
    tab(3, 2, { lastAccessed: 20 }),
  ]));

  assert.deepEqual(
    blocks.map((block) => block.members[0].id),
    [1, 3, 2],
  );
  assert.equal(
    blocks[getAdjacentBlockIndex(blocks, 1, null, Direction.NEXT)].members[0].id,
    3,
  );
});

test("sorts a split block by its most recently used member", () => {
  const blocks = sortTabBlocksByRecentUse(buildTabBlocks([
    tab(1, 0, { lastAccessed: 30 }),
    tab(2, 1, { splitViewId: 10, lastAccessed: 10 }),
    tab(3, 2, { splitViewId: 10, lastAccessed: 40 }),
  ]));

  assert.deepEqual(
    blocks.map((block) => block.members.map((member) => member.id)),
    [[2, 3], [1]],
  );
});

test("next block skips the other member of the active split", () => {
  const tabs = [
    tab(1, 0),
    tab(2, 1, { splitViewId: 10 }),
    tab(3, 2, { splitViewId: 10 }),
    tab(4, 3),
  ];

  assert.equal(getBlockNavigationTarget(tabs, 2, Direction.NEXT)?.id, 4);
  assert.equal(getBlockNavigationTarget(tabs, 3, Direction.NEXT)?.id, 4);
});

test("previous block skips the other member of the active split", () => {
  const tabs = [
    tab(1, 0),
    tab(2, 1, { splitViewId: 10 }),
    tab(3, 2, { splitViewId: 10 }),
    tab(4, 3),
  ];

  assert.equal(getBlockNavigationTarget(tabs, 2, Direction.PREVIOUS)?.id, 1);
  assert.equal(getBlockNavigationTarget(tabs, 3, Direction.PREVIOUS)?.id, 1);
});

test("block navigation wraps in both directions", () => {
  const tabs = [tab(1, 0), tab(2, 1), tab(3, 2)];

  assert.equal(getBlockNavigationTarget(tabs, 3, Direction.NEXT)?.id, 1);
  assert.equal(getBlockNavigationTarget(tabs, 1, Direction.PREVIOUS)?.id, 3);
});

test("an open viewer supports arbitrary next and previous movement", () => {
  const blocks = buildTabBlocks([
    tab(1, 0),
    tab(2, 1, { splitViewId: 10 }),
    tab(3, 2, { splitViewId: 10 }),
    tab(4, 3),
  ]);
  /** @type {string | null} */
  let selectedKey = null;

  /** @param {Direction} direction */
  function move(direction) {
    const index = getAdjacentBlockIndex(blocks, 1, selectedKey, direction);
    selectedKey = blocks[index].key;
    return blocks[index].members.map((member) => member.id);
  }

  assert.deepEqual(move(Direction.NEXT), [2, 3]);
  assert.deepEqual(move(Direction.NEXT), [4]);
  assert.deepEqual(move(Direction.PREVIOUS), [2, 3]);
  assert.deepEqual(move(Direction.PREVIOUS), [1]);
  assert.deepEqual(move(Direction.PREVIOUS), [4]);
});

test("entering a split defaults to its leftmost member", () => {
  const tabs = [
    tab(1, 0),
    tab(2, 1, { splitViewId: 10 }),
    tab(3, 2, { splitViewId: 10 }),
  ];

  assert.equal(getBlockNavigationTarget(tabs, 1, Direction.NEXT)?.id, 2);
});

test("entering a split restores its remembered member", () => {
  const tabs = [
    tab(1, 0),
    tab(2, 1, { splitViewId: 10 }),
    tab(3, 2, { splitViewId: 10 }),
  ];
  const focusState = {};
  setRememberedTabId(focusState, 1, 10, 3);

  assert.equal(
    getBlockNavigationTarget(tabs, 1, Direction.NEXT, focusState)?.id,
    3,
  );
});

test("a stale remembered member falls back to the leftmost member", () => {
  const tabs = [
    tab(1, 0),
    tab(2, 1, { splitViewId: 10 }),
    tab(3, 2, { splitViewId: 10 }),
  ];
  const focusState = {};
  setRememberedTabId(focusState, 1, 10, 999);

  assert.equal(
    getBlockNavigationTarget(tabs, 1, Direction.NEXT, focusState)?.id,
    2,
  );
});

test("pane commands cycle in either direction within a two-pane split", () => {
  const tabs = [
    tab(1, 0),
    tab(2, 1, { splitViewId: 10 }),
    tab(3, 2, { splitViewId: 10 }),
    tab(4, 3),
  ];

  assert.equal(
    getSplitPaneCycleTarget(tabs, 2, Direction.NEXT)?.id,
    3,
  );
  assert.equal(
    getSplitPaneCycleTarget(tabs, 3, Direction.NEXT)?.id,
    2,
  );
  assert.equal(
    getSplitPaneCycleTarget(tabs, 2, Direction.PREVIOUS)?.id,
    3,
  );
  assert.equal(
    getSplitPaneCycleTarget(tabs, 3, Direction.PREVIOUS)?.id,
    2,
  );
});

test("pane commands wrap through splits with more than two members", () => {
  const tabs = [
    tab(1, 0, { splitViewId: 10 }),
    tab(2, 1, { splitViewId: 10 }),
    tab(3, 2, { splitViewId: 10 }),
  ];

  assert.equal(
    getSplitPaneCycleTarget(tabs, 3, Direction.NEXT)?.id,
    1,
  );
  assert.equal(
    getSplitPaneCycleTarget(tabs, 1, Direction.PREVIOUS)?.id,
    3,
  );
});

test("pane commands do nothing outside a split with multiple members", () => {
  assert.equal(
    getSplitPaneCycleTarget([tab(1, 0)], 1, Direction.PREVIOUS),
    null,
  );
  assert.equal(
    getSplitPaneCycleTarget(
      [tab(1, 0, { splitViewId: 10 })],
      1,
      Direction.NEXT,
    ),
    null,
  );
});

test("returns no block target when the window contains one block", () => {
  const splitOnly = [
    tab(1, 0, { splitViewId: 10 }),
    tab(2, 1, { splitViewId: 10 }),
  ];
  assert.equal(
    getBlockNavigationTarget(splitOnly, 1, Direction.NEXT),
    null,
  );
});

test("rejects unsupported navigation directions", () => {
  const unsupported = /** @type {Direction} */ (/** @type {unknown} */ (0));
  assert.throws(
    () => getBlockNavigationTarget([tab(1, 0)], 1, unsupported),
    /Unsupported navigation direction/,
  );
  assert.throws(
    () => getAdjacentBlockIndex(buildTabBlocks([tab(1, 0)]), 1, null, unsupported),
    /Unsupported navigation direction/,
  );
  assert.throws(
    () => getSplitPaneCycleTarget([tab(1, 0)], 1, unsupported),
    /Unsupported navigation direction/,
  );
});
