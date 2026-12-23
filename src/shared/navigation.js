/**
 * The tab fields that block grouping and navigation read.
 * @typedef {Pick<chrome.tabs.Tab, "windowId" | "splitViewId"> &
 *   Partial<Pick<chrome.tabs.Tab, "id" | "index" | "active" | "lastAccessed">>} BlockTab
 */

/**
 * One navigation unit: an ordinary tab, or every visible member of a split
 * view. `key` is unique across windows and stable while the block's tabs
 * exist. `active` is true when any member is active; `lastAccessed` is the
 * newest member access time (0 when unknown). Split members are ordered by
 * tab index and there are always at least two of them.
 * @template {BlockTab} [T=BlockTab]
 * @typedef {{
 *   type: "tab",
 *   key: string,
 *   members: [T],
 *   active: boolean,
 *   lastAccessed: number,
 * } | {
 *   type: "split",
 *   key: string,
 *   windowId: number,
 *   splitViewId: number,
 *   members: T[],
 *   active: boolean,
 *   lastAccessed: number,
 * }} TabBlock
 */

/**
 * Remembered focused tab ID per split view, keyed by window and split ID.
 * Read and written only through the *RememberedTabId functions.
 * @typedef {Record<string, number>} FocusState
 */

export const Direction = Object.freeze(/** @type {const} */ ({
  PREVIOUS: -1,
  NEXT: 1,
}));

/** @typedef {(typeof Direction)[keyof typeof Direction]} Direction */

/**
 * Returns the IDs of inactive tabs that show a New Tab page and are not
 * navigating elsewhere.
 * @param {ReadonlyArray<Pick<Partial<chrome.tabs.Tab>, "id" | "active" | "url" | "pendingUrl" | "title">>} tabs
 * @returns {number[]}
 */
export function unfocusedNewTabIds(tabs) {
  return tabs
    .filter(/** @returns {tab is typeof tab & { id: number }} */ (tab) => {
      if (tab.active || tab.id === undefined) return false;
      const pendingUrl = (tab.pendingUrl || "").trim().toLocaleLowerCase();
      const url = (pendingUrl || tab.url || "").trim().toLocaleLowerCase();
      const isNewTabUrl = /^(?:helium|chrome):\/\/(?:newtab|new-tab|new-tab-page)(?:\/|[?#]|$)/.test(url) ||
        url === "about:newtab";
      if (isNewTabUrl) return true;

      // Helium can expose its New Tab page with an implementation-specific
      // internal URL. Trust the stable title unless the tab is navigating to
      // another destination.
      const title = (tab.title || "").trim().toLocaleLowerCase();
      return !pendingUrl && (title === "new tab" || title === "new split tab");
    })
    .map((tab) => tab.id);
}

/**
 * Returns whether the tab belongs to a split view.
 * @template {Pick<chrome.tabs.Tab, "splitViewId">} T
 * @param {T | null | undefined} tab
 * @param {number} [splitViewIdNone] the browser's "no split" ID.
 * @returns {tab is T & { splitViewId: number }}
 */
export function isSplitTab(tab, splitViewIdNone = -1) {
  return (
    tab?.splitViewId !== undefined &&
    tab.splitViewId !== null &&
    tab.splitViewId !== splitViewIdNone
  );
}

/**
 * @param {BlockTab} left
 * @param {BlockTab} right
 */
function compareTabs(left, right) {
  return (left.index ?? 0) - (right.index ?? 0) || (left.id ?? 0) - (right.id ?? 0);
}

/**
 * Groups tabs, from one or several windows, into blocks ordered by tab index.
 * A tab outside a split forms a block by itself; tabs sharing a window and
 * splitViewId share one block. A split with only one member among `tabs`
 * becomes a "tab" block.
 * @template {BlockTab} T
 * @param {readonly T[]} tabs
 * @param {number} [splitViewIdNone] the browser's "no split" ID.
 * @returns {TabBlock<T>[]}
 */
export function buildTabBlocks(tabs, splitViewIdNone = -1) {
  /** @type {Map<string, T[]>} */
  const membersByKey = new Map();
  for (const tab of [...tabs].sort(compareTabs)) {
    const key = isSplitTab(tab, splitViewIdNone)
      ? `split:${tab.windowId}:${tab.splitViewId}`
      : `tab:${tab.id}`;
    const members = membersByKey.get(key);
    if (members) members.push(tab);
    else membersByKey.set(key, [tab]);
  }

  return Array.from(membersByKey, ([key, members]) => {
    const [first] = members;
    const active = members.some((member) => member.active);
    const lastAccessed = Math.max(...members.map((member) => member.lastAccessed || 0));
    return isSplitTab(first, splitViewIdNone) && members.length > 1
      ? {
          type: "split",
          key,
          windowId: first.windowId,
          splitViewId: first.splitViewId,
          members,
          active,
          lastAccessed,
        }
      : { type: "tab", key, members: [first], active, lastAccessed };
  });
}

/**
 * Returns a copy of `blocks` with active blocks first, then by most recent
 * use, then by tab index.
 * @template {BlockTab} T
 * @param {readonly TabBlock<T>[]} blocks
 * @returns {TabBlock<T>[]}
 */
export function sortTabBlocksByRecentUse(blocks) {
  return [...blocks].sort((left, right) =>
    Number(right.active) - Number(left.active) ||
    right.lastAccessed - left.lastAccessed ||
    (left.members[0].index ?? 0) - (right.members[0].index ?? 0),
  );
}

/**
 * Returns the position of the block containing `tabId`, or -1 if none does.
 * @param {readonly TabBlock[]} blocks
 * @param {number | undefined} tabId
 */
export function findBlockIndex(blocks, tabId) {
  return blocks.findIndex((block) =>
    block.members.some((member) => member.id === tabId),
  );
}

/**
 * Advances an in-progress tab-viewer selection. Once a block is selected, its
 * position—not the still-active origin tab—is the base for either direction.
 * Returns -1 when `blocks` is empty or neither the selected block nor the
 * active tab is found; throws TypeError for an unsupported direction.
 * @param {readonly TabBlock[]} blocks
 * @param {number | undefined} activeTabId
 * @param {string | null | undefined} selectedBlockKey
 * @param {Direction} direction
 */
export function getAdjacentBlockIndex(
  blocks,
  activeTabId,
  selectedBlockKey,
  direction,
) {
  if (direction !== Direction.NEXT && direction !== Direction.PREVIOUS) {
    throw new TypeError(`Unsupported navigation direction: ${direction}`);
  }
  if (!blocks.length) return -1;

  const selectedIndex = selectedBlockKey
    ? blocks.findIndex((block) => block.key === selectedBlockKey)
    : -1;
  const baseIndex = selectedIndex === -1
    ? findBlockIndex(blocks, activeTabId)
    : selectedIndex;
  if (baseIndex === -1) return -1;

  return (baseIndex + direction + blocks.length) % blocks.length;
}

/**
 * @param {number} windowId
 * @param {number} splitViewId
 */
function focusStateKey(windowId, splitViewId) {
  return `${windowId}:${splitViewId}`;
}

/**
 * Returns the tab last focused in the split, or undefined if none is remembered.
 * @param {FocusState | null | undefined} lastFocusedBySplit
 * @param {number} windowId
 * @param {number} splitViewId
 * @returns {number | undefined}
 */
export function getRememberedTabId(lastFocusedBySplit, windowId, splitViewId) {
  return lastFocusedBySplit?.[focusStateKey(windowId, splitViewId)];
}

/**
 * Records `tabId` as the split's last focused tab, mutating `lastFocusedBySplit`.
 * @param {FocusState} lastFocusedBySplit
 * @param {number} windowId
 * @param {number} splitViewId
 * @param {number} tabId
 */
export function setRememberedTabId(
  lastFocusedBySplit,
  windowId,
  splitViewId,
  tabId,
) {
  lastFocusedBySplit[focusStateKey(windowId, splitViewId)] = tabId;
}

/**
 * Forgets the split's last focused tab, mutating `lastFocusedBySplit`.
 * @param {FocusState} lastFocusedBySplit
 * @param {number} windowId
 * @param {number} splitViewId
 */
export function removeRememberedTabId(lastFocusedBySplit, windowId, splitViewId) {
  delete lastFocusedBySplit[focusStateKey(windowId, splitViewId)];
}

/**
 * Returns the tab that should receive focus when entering a block: the
 * remembered member of a split if it still exists, otherwise the leftmost
 * member. Returns null when there is no block.
 * @template {BlockTab} T
 * @param {TabBlock<T> | null | undefined} block
 * @param {FocusState} [lastFocusedBySplit]
 * @returns {T | null}
 */
export function selectBlockMember(block, lastFocusedBySplit = {}) {
  if (!block) return null;
  if (block.type !== "split") return block.members[0];

  const rememberedTabId = getRememberedTabId(
    lastFocusedBySplit,
    block.windowId,
    block.splitViewId,
  );

  return (
    block.members.find((member) => member.id === rememberedTabId) ??
    block.members[0]
  );
}

/**
 * Returns the destination for block-aware next/previous navigation. Split
 * members are never traversed individually. Returns null when there is no
 * other block or `activeTabId` is not among `tabs`; throws TypeError for an
 * unsupported direction.
 * @template {BlockTab} T
 * @param {readonly T[]} tabs
 * @param {number | undefined} activeTabId
 * @param {Direction} direction
 * @param {FocusState} [lastFocusedBySplit]
 * @param {number} [splitViewIdNone] the browser's "no split" ID.
 * @returns {T | null}
 */
export function getBlockNavigationTarget(
  tabs,
  activeTabId,
  direction,
  lastFocusedBySplit = {},
  splitViewIdNone = -1,
) {
  if (direction !== Direction.NEXT && direction !== Direction.PREVIOUS) {
    throw new TypeError(`Unsupported navigation direction: ${direction}`);
  }

  const blocks = buildTabBlocks(tabs, splitViewIdNone);
  const currentBlockIndex = findBlockIndex(blocks, activeTabId);
  if (blocks.length < 2 || currentBlockIndex === -1) {
    return null;
  }

  const targetBlockIndex =
    (currentBlockIndex + direction + blocks.length) % blocks.length;
  return selectBlockMember(blocks[targetBlockIndex], lastFocusedBySplit);
}

/**
 * Returns the next split member in the requested direction, wrapping at both
 * ends. With a two-pane split, either direction toggles to the other pane.
 * Returns null when the active tab is not in a split with another member;
 * throws TypeError for an unsupported direction.
 * @template {BlockTab} T
 * @param {readonly T[]} tabs
 * @param {number | undefined} activeTabId
 * @param {Direction} direction
 * @param {number} [splitViewIdNone] the browser's "no split" ID.
 * @returns {T | null}
 */
export function getSplitPaneCycleTarget(
  tabs,
  activeTabId,
  direction,
  splitViewIdNone = -1,
) {
  if (direction !== Direction.NEXT && direction !== Direction.PREVIOUS) {
    throw new TypeError(`Unsupported navigation direction: ${direction}`);
  }

  const activeTab = tabs.find((tab) => tab.id === activeTabId);
  if (!isSplitTab(activeTab, splitViewIdNone)) {
    return null;
  }

  const members = tabs
    .filter(
      (tab) =>
        tab.windowId === activeTab.windowId &&
        tab.splitViewId === activeTab.splitViewId,
    )
    .sort(compareTabs);

  const currentMemberIndex = members.findIndex(
    (member) => member.id === activeTabId,
  );
  if (members.length < 2 || currentMemberIndex === -1) {
    return null;
  }

  const targetMemberIndex =
    (currentMemberIndex + direction + members.length) % members.length;
  return members[targetMemberIndex];
}
