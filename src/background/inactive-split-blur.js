/** @import { InactiveEffectMessage } from "../shared/command-bar-protocol.js" */
import { isSplitTab } from "../shared/navigation.js";
import { getSettings, onSettingsChanged, saveSettings } from "../shared/settings.js";

/** @typedef {Exclude<InactiveEffectMessage["mode"], "remove">} InactiveEffectMode */

const VISUAL_PERMISSION = { origins: ["<all_urls>"] };
/** @type {Map<number, Set<number>>} */
const blurredPartnersByOwner = new Map();
/** @type {Map<number, InactiveEffectMode>} */
const inactiveEffectByTab = new Map();

/** @param {string} extensionId */
function removeInactiveEffect(extensionId) {
  document.getElementById(`helium-command-bar-inactive-blur-${extensionId}`)?.remove();
}

/**
 * @param {number} tabId
 * @param {InactiveEffectMessage["mode"]} mode
 */
function sendInactiveEffect(tabId, mode) {
  /** @type {InactiveEffectMessage} */
  const message = { type: "helium-command-bar:set-inactive-effect", mode };
  return chrome.tabs.sendMessage(tabId, message);
}

/**
 * @param {number} tabId
 * @param {InactiveEffectMode} mode
 */
async function setInactiveEffect(tabId, mode) {
  if (inactiveEffectByTab.get(tabId) === mode) return true;

  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["src/content/inactive-blur.js"]
    });
    await sendInactiveEffect(tabId, mode);
    inactiveEffectByTab.set(tabId, mode);
    return true;
  } catch {
    // Protected pages and pages without granted host access remain unchanged.
    inactiveEffectByTab.delete(tabId);
    return false;
  }
}

/** @param {number} tabId */
async function removeInactiveEffectFromTab(tabId) {
  inactiveEffectByTab.delete(tabId);
  try {
    await sendInactiveEffect(tabId, "remove");
  } catch {
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        func: removeInactiveEffect,
        args: [chrome.runtime.id]
      });
    } catch {
      // The tab may be closed, protected, or navigating.
    }
  }
}

/** @param {number} tabId */
async function removeUntrackedInactiveEffect(tabId) {
  try {
    await sendInactiveEffect(tabId, "remove");
  } catch {
    // No injected layer is present in this tab.
  }
}

/**
 * @param {chrome.tabs.Tab[]} tabs
 * @param {chrome.tabs.Tab} ownerTab
 * @returns {number[]} The IDs of the other tabs in `ownerTab`'s split.
 */
function getSplitPartnerIds(tabs, ownerTab) {
  if (!isSplitTab(ownerTab, chrome.tabs.SPLIT_VIEW_ID_NONE)) return [];
  return tabs.flatMap((tab) =>
    tab.id !== undefined &&
    tab.id !== ownerTab.id &&
    tab.windowId === ownerTab.windowId &&
    tab.splitViewId === ownerTab.splitViewId
      ? [tab.id]
      : []
  );
}

async function visualEffectEnabled() {
  const [{ blurInactiveSplitPane }, allowed] = await Promise.all([
    getSettings(["blurInactiveSplitPane"]),
    chrome.permissions.contains(VISUAL_PERMISSION)
  ]);
  return blurInactiveSplitPane && allowed;
}

/** @param {chrome.tabs.Tab[]} [providedTabs] Current tabs, when the caller already has them. */
async function syncInactiveSplitEffects(providedTabs) {
  if (!await visualEffectEnabled()) {
    blurredPartnersByOwner.clear();
    await Promise.allSettled([...inactiveEffectByTab.keys()].map(removeInactiveEffectFromTab));
    return;
  }

  const tabs = providedTabs || await chrome.tabs.query({});
  const tabsById = new Map(tabs.map((tab) => [tab.id, tab]));
  /** @type {Map<number, InactiveEffectMode>} */
  const desired = new Map();

  for (const activeTab of tabs.filter((tab) => tab.active)) {
    if (activeTab.id !== undefined && getSplitPartnerIds(tabs, activeTab).length) {
      desired.set(activeTab.id, "focus");
    }
  }

  for (const [ownerTabId, partnerIds] of blurredPartnersByOwner) {
    const owner = tabsById.get(ownerTabId);
    if (!owner?.active) {
      blurredPartnersByOwner.delete(ownerTabId);
      continue;
    }
    for (const partnerId of partnerIds) {
      if (tabsById.has(partnerId)) desired.set(partnerId, "blur");
    }
  }

  const knownCleanupIds = [...inactiveEffectByTab.keys()].filter((tabId) => !desired.has(tabId));
  const activeUnknownCleanupIds = tabs.flatMap((tab) =>
    tab.active && tab.id !== undefined && !desired.has(tab.id) && !inactiveEffectByTab.has(tab.id)
      ? [tab.id]
      : []
  );
  await Promise.allSettled([
    ...[...desired].map(([tabId, mode]) => setInactiveEffect(tabId, mode)),
    ...knownCleanupIds.map(removeInactiveEffectFromTab),
    ...activeUnknownCleanupIds.map(removeUntrackedInactiveEffect)
  ]);
}

/**
 * Stops blurring the split partners of `ownerTabId`.
 * @param {number} ownerTabId
 * @param {number[]} [additionalPartnerIds] Tabs to unblur even if this service
 *   worker did not blur them, e.g. because it restarted since.
 */
export async function clearInactiveSplitBlur(ownerTabId, additionalPartnerIds = []) {
  blurredPartnersByOwner.delete(ownerTabId);
  for (const tabId of additionalPartnerIds) {
    if (!inactiveEffectByTab.has(tabId)) inactiveEffectByTab.set(tabId, "blur");
  }
  await syncInactiveSplitEffects();
}

/** @param {number} tabId */
function forgetBlurredTab(tabId) {
  inactiveEffectByTab.delete(tabId);
  blurredPartnersByOwner.delete(tabId);
  for (const [ownerTabId, partnerIds] of blurredPartnersByOwner) {
    partnerIds.delete(tabId);
    if (!partnerIds.size) blurredPartnersByOwner.delete(ownerTabId);
  }
}

/**
 * Blurs the other panes of `ownerTab`'s split until
 * {@link clearInactiveSplitBlur} is called for it or it stops being active.
 * Clears any blur it owned instead when the tab is not in a split, or the
 * effect is disabled in settings or lacks host access.
 * @param {chrome.tabs.Tab & { id: number }} ownerTab
 * @returns {Promise<number[]>} The partner tabs now blurred; pages that block
 *   injection stay unblurred and are left out.
 */
export async function ensureInactiveSplitBlur(ownerTab) {
  const [enabled, tabs] = await Promise.all([visualEffectEnabled(), chrome.tabs.query({})]);
  const partnerIds = enabled ? getSplitPartnerIds(tabs, ownerTab) : [];
  if (!partnerIds.length) {
    await clearInactiveSplitBlur(ownerTab.id);
    return [];
  }

  blurredPartnersByOwner.set(ownerTab.id, new Set(partnerIds));
  await syncInactiveSplitEffects(tabs);
  return partnerIds.filter((tabId) => inactiveEffectByTab.get(tabId) === "blur");
}

/** @param {chrome.permissions.Permissions} permissions */
function grantsVisualPermission(permissions) {
  return permissions.origins?.some((origin) => origin === "<all_urls>" || origin === "*://*/*") ?? false;
}

chrome.tabs.onCreated.addListener(() => void syncInactiveSplitEffects());
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.url) {
    // Navigation removes the injected DOM layer but keeps the tab in its split.
    // Preserve partner membership so an open command bar restores blur after load.
    inactiveEffectByTab.delete(tabId);
    blurredPartnersByOwner.delete(tabId);
  }
  if (changeInfo.url || changeInfo.status === "complete" || changeInfo.splitViewId !== undefined) {
    void syncInactiveSplitEffects();
  }
});
chrome.tabs.onActivated.addListener(({ tabId }) => {
  for (const ownerTabId of blurredPartnersByOwner.keys()) {
    if (ownerTabId !== tabId) blurredPartnersByOwner.delete(ownerTabId);
  }
  void syncInactiveSplitEffects();
});
chrome.tabs.onRemoved.addListener((tabId) => {
  forgetBlurredTab(tabId);
  void syncInactiveSplitEffects();
});
onSettingsChanged((changes) => {
  if (changes.blurInactiveSplitPane !== undefined) void syncInactiveSplitEffects();
});
chrome.permissions.onAdded.addListener((permissions) => {
  if (grantsVisualPermission(permissions)) void syncInactiveSplitEffects();
});
chrome.permissions.onRemoved.addListener((permissions) => {
  if (!grantsVisualPermission(permissions)) return;
  void saveSettings({ blurInactiveSplitPane: false });
  void syncInactiveSplitEffects();
});
chrome.runtime.onInstalled.addListener(() => {
  void (async () => {
    const tabs = await chrome.tabs.query({});
    blurredPartnersByOwner.clear();
    inactiveEffectByTab.clear();
    await Promise.allSettled(tabs.flatMap((tab) => tab.id === undefined ? [] : [removeInactiveEffectFromTab(tab.id)]));
    await syncInactiveSplitEffects(tabs);
  })();
});
chrome.runtime.onStartup.addListener(() => void syncInactiveSplitEffects());
