import assert from "node:assert/strict";
import test from "node:test";

import { getSettings, isSplitMode, onSettingsChanged } from "../src/shared/settings.js";

/**
 * Installs a fake `chrome.storage` holding `stored` in its sync area.
 * @param {Record<string, unknown>} stored
 */
function installChromeStorage(stored) {
  /** @type {Array<(changes: Record<string, chrome.storage.StorageChange>, areaName: string) => void>} */
  const listeners = [];
  /** @type {Record<string, unknown>[]} */
  const writes = [];
  const storage = {
    sync: {
      /** @param {string[]} keys */
      get: async (keys) => Object.fromEntries(keys.filter((key) => key in stored).map((key) => [key, stored[key]])),
      /** @param {Record<string, unknown>} items */
      set: async (items) => {
        writes.push(items);
      }
    },
    onChanged: {
      /** @param {(typeof listeners)[number]} listener */
      addListener: (listener) => listeners.push(listener)
    }
  };
  Object.assign(globalThis, { chrome: { storage } });
  return { listeners, writes };
}

test("reads missing settings as their defaults", async () => {
  installChromeStorage({});
  assert.deepEqual(await getSettings([
    "defaultSplitMode",
    "commandBarColor",
    "blurInactiveSplitPane",
    "closeDuplicateTabsOnActivation",
    "closeNewTabsOnActivation",
    "showFavorites",
    "showRecentlyClosed",
    "favoriteFolderIds",
    "resultSectionOrder",
    "arcSetupCompleted"
  ]), {
    defaultSplitMode: "compact",
    commandBarColor: "#505156",
    blurInactiveSplitPane: false,
    closeDuplicateTabsOnActivation: false,
    closeNewTabsOnActivation: false,
    showFavorites: true,
    showRecentlyClosed: true,
    favoriteFolderIds: null,
    resultSectionOrder: ["open", "favorites", "closed"],
    arcSetupCompleted: []
  });
});

test("normalizes malformed stored settings and returns only the requested keys", async () => {
  installChromeStorage({
    defaultSplitMode: "huge",
    commandBarColor: "#ABC",
    blurInactiveSplitPane: "yes",
    showFavorites: 0,
    favoriteFolderIds: ["1", 2, "3"],
    resultSectionOrder: ["closed", "bogus"],
    arcSetupCompleted: "restore-workspace"
  });
  assert.deepEqual(await getSettings([
    "defaultSplitMode",
    "commandBarColor",
    "blurInactiveSplitPane",
    "showFavorites",
    "favoriteFolderIds",
    "resultSectionOrder",
    "arcSetupCompleted"
  ]), {
    defaultSplitMode: "compact",
    commandBarColor: "#aabbcc",
    blurInactiveSplitPane: false,
    showFavorites: true,
    favoriteFolderIds: ["1", "3"],
    resultSectionOrder: ["closed", "open", "favorites"],
    arcSetupCompleted: []
  });
});

test("keeps valid stored settings", async () => {
  installChromeStorage({
    defaultSplitMode: "expanded",
    closeNewTabsOnActivation: true,
    showRecentlyClosed: false,
    favoriteFolderIds: []
  });
  assert.deepEqual(
    await getSettings(["defaultSplitMode", "closeNewTabsOnActivation", "showRecentlyClosed", "favoriteFolderIds"]),
    { defaultSplitMode: "expanded", closeNewTabsOnActivation: true, showRecentlyClosed: false, favoriteFolderIds: [] }
  );
});

test("reports only changed settings from the sync area, normalized", () => {
  const { listeners } = installChromeStorage({});
  /** @type {object[]} */
  const received = [];
  onSettingsChanged((changes) => received.push(changes));
  const [listener] = listeners;

  listener({ commandBarColor: { newValue: "#FFF", oldValue: "#505156" } }, "local");
  listener({ extensionUpdateState: { newValue: {} } }, "sync");
  listener({
    commandBarColor: { newValue: "#FFF" },
    favoriteFolderIds: { oldValue: ["1"] },
    extensionUpdateState: { newValue: {} }
  }, "sync");

  assert.deepEqual(received, [{ commandBarColor: "#ffffff", favoriteFolderIds: null }]);
});

test("recognizes split modes", () => {
  assert.equal(isSplitMode("compact"), true);
  assert.equal(isSplitMode("expanded"), true);
  assert.equal(isSplitMode("Compact"), false);
  assert.equal(isSplitMode(undefined), false);
});
