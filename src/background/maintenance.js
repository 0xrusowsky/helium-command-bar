import { duplicateTabIds } from "../shared/search.js";
import { unfocusedNewTabIds } from "../shared/navigation.js";
import { getSettings } from "../shared/settings.js";
import { checkForExtensionUpdate } from "../shared/update.js";

/**
 * Runs best-effort upkeep before a user-invoked command: the periodic update
 * check, then closing duplicate and unfocused New Tab tabs when enabled in
 * settings. Tabs matching `preferredTabId` survive duplicate cleanup.
 * @param {number} preferredTabId
 */
export async function runMaintenance(preferredTabId) {
  await checkForExtensionUpdate();
  const [tabs, settings] = await Promise.all([
    chrome.tabs.query({}),
    getSettings(["closeDuplicateTabsOnActivation", "closeNewTabsOnActivation"]),
  ]);
  const tabIds = new Set(
    settings.closeNewTabsOnActivation ? unfocusedNewTabIds(tabs) : [],
  );
  if (settings.closeDuplicateTabsOnActivation) {
    for (const tabId of duplicateTabIds(tabs, preferredTabId)) tabIds.add(tabId);
  }
  if (tabIds.size) await chrome.tabs.remove([...tabIds]);
}

chrome.runtime.onStartup.addListener(() => {
  void checkForExtensionUpdate({ force: true }).catch((error) => {
    console.info("Could not check for an extension update at startup", error);
  });
});
