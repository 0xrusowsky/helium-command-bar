import { extensionIconDataUrl } from "../../shared/icon.js";
import { requireElement, requireElements } from "../../shared/dom.js";
import { getSettings, isSplitMode, onSettingsChanged, saveSettings } from "../../shared/settings.js";
import { applyCommandBarTheme, normalizeThemeColor } from "../../shared/theme.js";

/** @typedef {import("../../shared/settings.js").Settings} Settings */
/** @typedef {import("../../shared/settings.js").SplitMode} SplitMode */
/** @typedef {import("../../shared/search.js").ResultSection} ResultSection */
/** @typedef {{ [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings]} BooleanSettingKey */

/**
 * @typedef {object} BookmarkFolder
 * @property {string} id
 * @property {string} title
 * @property {number} depth Nesting level counting only folders with a visible title.
 * @property {string[]} ancestors Ids of the titled folders containing this one.
 */

/** @typedef {BookmarkFolder & { checkbox: HTMLInputElement, label: HTMLLabelElement }} BookmarkFolderEntry */

const saveStatus = requireElement("#save-status", HTMLElement);
const blurStatus = requireElement("#blur-status", HTMLElement);
const blurToggle = requireElement("#blur-inactive-split", HTMLInputElement);
const resultsStatus = requireElement("#results-status", HTMLElement);
const duplicatesStatus = requireElement("#duplicates-status", HTMLElement);
const duplicateTabsToggle = requireElement("#close-duplicate-tabs", HTMLInputElement);
const newTabsToggle = requireElement("#close-new-tabs", HTMLInputElement);
const themeStatus = requireElement("#theme-status", HTMLElement);
const themeColorInput = requireElement("#command-bar-color", HTMLInputElement);
const themeColorText = requireElement("#command-bar-color-text", HTMLInputElement);
const extensionIcon = requireElement("#extension-icon", HTMLImageElement);
const themePresets = requireElements("[data-color]", HTMLButtonElement);
const favoritesToggle = requireElement("#show-favorites", HTMLInputElement);
const resultSectionOrderList = requireElement("#result-section-order", HTMLOListElement);
const recentlyClosedToggle = requireElement("#show-recently-closed", HTMLInputElement);
const allFoldersToggle = requireElement("#all-favorite-folders", HTMLInputElement);
const folderOptions = requireElement("#favorite-folder-options", HTMLElement);
const folderList = requireElement("#favorite-folder-list", HTMLElement);
const choices = requireElements('input[name="defaultSplitMode"]', HTMLInputElement);
const arcSetupStatus = requireElement("#arc-setup-status", HTMLElement);
const arcSetupCheckboxes = requireElements('input[name="arc-setup-step"]', HTMLInputElement);
const heliumSettingButtons = requireElements(".open-helium-setting", HTMLButtonElement);
const commandAssignments = requireElement("#command-assignments", HTMLElement);
const coreStatus = requireElement("#core-status", HTMLElement);
const coreSetupMessage = requireElement("#core-setup-message", HTMLElement);
const refreshCommandsButton = requireElement("#refresh-commands", HTMLButtonElement);
const importCoreKarabinerLink = requireElement("#import-core-karabiner", HTMLAnchorElement);
const openExtensionShortcutsButton = requireElement("#open-extension-shortcuts", HTMLButtonElement);
const BLUR_PERMISSION = { origins: ["<all_urls>"] };
const KARABINER_BASE_URL = "https://raw.githubusercontent.com/0xrusowsky/helium-command-bar/main/integrations";
const CORE_KARABINER_RULE_URL = `${KARABINER_BASE_URL}/karabiner-core.json`;
/** Extension commands the core Karabiner rules trigger, with the shortcut each rule sends. */
const CORE_COMMANDS = Object.freeze({
  "open-command-bar": { label: "Open command bar", shortcut: "⇧⌘Space" },
  "cycle-split-pane": { label: "Next split pane", shortcut: "⌃⇧↑" },
  "previous-split-pane": { label: "Previous split pane", shortcut: "⌃⇧↓" },
  "next-tab-block": { label: "Next tab block", shortcut: "⌃⇧→" },
  "previous-tab-block": { label: "Previous tab block", shortcut: "⌃⇧←" }
});
/** @type {Record<ResultSection, string>} */
const RESULT_SECTION_LABELS = {
  open: "Open tabs",
  favorites: "Bookmarks",
  closed: "Recently closed"
};
/** @type {[HTMLInputElement, BooleanSettingKey, HTMLElement][]} */
const SETTING_TOGGLES = [
  [favoritesToggle, "showFavorites", resultsStatus],
  [recentlyClosedToggle, "showRecentlyClosed", resultsStatus],
  [duplicateTabsToggle, "closeDuplicateTabsOnActivation", duplicatesStatus],
  [newTabsToggle, "closeNewTabsOnActivation", duplicatesStatus]
];
const SAVED = "Saved";
/** @type {Map<HTMLElement, ReturnType<typeof setTimeout>>} */
const statusTimers = new Map();
/** @type {string[] | null} */
let favoriteFolderIds = null;
/** @type {BookmarkFolderEntry[]} */
let folderEntries = [];
/** @type {ResultSection[]} */
let resultSectionOrder = [];

/** @param {SplitMode} mode */
function selectMode(mode) {
  for (const choice of choices) choice.checked = choice.value === mode;
}

/**
 * Briefly shows `text` in a section's status element.
 * @param {HTMLElement} statusElement
 * @param {string} [text]
 * @param {boolean} [error]
 */
function showStatus(statusElement, text = SAVED, error = false) {
  clearTimeout(statusTimers.get(statusElement));
  statusElement.textContent = text;
  statusElement.classList.toggle("error", error);
  statusElement.classList.add("visible");
  // Messages other than the save confirmation stay up longer so they can be read.
  const durationMs = text === SAVED ? 1800 : 2600;
  statusTimers.set(statusElement, setTimeout(() => statusElement.classList.remove("visible"), durationMs));
}

/**
 * Shows `value` as the selected accent color across the page.
 * @param {unknown} value
 * @returns {string} The normalized color.
 */
function setThemeColor(value) {
  const color = normalizeThemeColor(value);
  applyCommandBarTheme(document, color);
  extensionIcon.src = extensionIconDataUrl(color);
  themeColorInput.value = color;
  themeColorText.value = color;
  for (const preset of themePresets) {
    const selected = preset.dataset.color?.toLocaleLowerCase() === color;
    preset.classList.toggle("selected", selected);
    preset.setAttribute("aria-pressed", String(selected));
  }
  return color;
}

/** @param {unknown} value */
async function saveThemeColor(value) {
  await saveSettings({ commandBarColor: setThemeColor(value) });
  showStatus(themeStatus);
}

/** @param {ResultSection[]} order */
function renderResultSectionOrder(order) {
  resultSectionOrder = order;
  const rows = resultSectionOrder.map((key, index) => {
    const row = document.createElement("li");
    row.className = "section-order-row";
    const label = document.createElement("span");
    label.textContent = RESULT_SECTION_LABELS[key];
    const controls = document.createElement("span");
    controls.className = "section-order-controls";

    for (const [direction, symbol, title] of /** @type {const} */ ([
      [-1, "↑", `Move ${RESULT_SECTION_LABELS[key]} up`],
      [1, "↓", `Move ${RESULT_SECTION_LABELS[key]} down`]
    ])) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = symbol;
      button.title = title;
      button.setAttribute("aria-label", title);
      button.disabled = index + direction < 0 || index + direction >= resultSectionOrder.length;
      button.addEventListener("click", async () => {
        const nextOrder = [...resultSectionOrder];
        const targetIndex = index + direction;
        [nextOrder[index], nextOrder[targetIndex]] = [nextOrder[targetIndex], nextOrder[index]];
        renderResultSectionOrder(nextOrder);
        await saveSettings({ resultSectionOrder: nextOrder });
        showStatus(resultsStatus);
      });
      controls.append(button);
    }
    row.append(label, controls);
    return row;
  });
  resultSectionOrderList.replaceChildren(...rows);
}

/**
 * @param {chrome.bookmarks.BookmarkTreeNode[]} nodes
 * @returns {BookmarkFolder[]}
 */
function collectBookmarkFolders(nodes) {
  /** @type {BookmarkFolder[]} */
  const folders = [];

  /**
   * @param {chrome.bookmarks.BookmarkTreeNode} node
   * @param {number} depth
   * @param {string[]} ancestors
   */
  function visit(node, depth, ancestors) {
    if (node.url) return;
    const children = node.children || [];
    const hasDirectBookmarks = children.some((child) => Boolean(child.url));
    const title = node.title || (hasDirectBookmarks ? "Bookmarks bar" : "");
    const hasVisibleTitle = Boolean(title);
    const nextDepth = hasVisibleTitle ? depth + 1 : depth;
    const nextAncestors = hasVisibleTitle ? [...ancestors, node.id] : ancestors;
    if (hasVisibleTitle) {
      folders.push({ id: node.id, title, depth, ancestors });
    }
    for (const child of children) visit(child, nextDepth, nextAncestors);
  }

  for (const node of nodes) visit(node, 0, []);
  return folders;
}

/** @param {string[]} completedSteps */
function updateArcSetup(completedSteps) {
  const completed = new Set(completedSteps);
  for (const checkbox of arcSetupCheckboxes) {
    checkbox.checked = completed.has(checkbox.value);
    checkbox.closest(".setup-step")?.classList.toggle("completed", checkbox.checked);
  }
  const completedCount = arcSetupCheckboxes.filter((checkbox) => checkbox.checked).length;
  const setupComplete = completedCount === arcSetupCheckboxes.length;
  arcSetupStatus.textContent = setupComplete ? "Complete" : `${completedCount} of ${arcSetupCheckboxes.length}`;
  arcSetupStatus.classList.toggle("ready", setupComplete);
  arcSetupStatus.classList.toggle("incomplete", !setupComplete);
}

/** @param {string} folderId */
function isFolderSelected(folderId) {
  return favoriteFolderIds === null || favoriteFolderIds.includes(folderId);
}

function updateFolderAvailability() {
  const enabled = favoritesToggle.checked;
  folderOptions.classList.toggle("disabled", !enabled);
  allFoldersToggle.disabled = !enabled;
  for (const entry of folderEntries) {
    entry.checkbox.disabled = !enabled || allFoldersToggle.checked;
  }
}

/** @param {chrome.bookmarks.BookmarkTreeNode[]} nodes */
function renderBookmarkFolders(nodes) {
  folderEntries = collectBookmarkFolders(nodes).map((folder) => {
    const label = document.createElement("label");
    label.className = "folder-option";
    label.style.setProperty("--folder-depth", String(folder.depth));
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = isFolderSelected(folder.id);
    const title = document.createElement("span");
    title.textContent = folder.title;
    label.append(checkbox, title);
    return { ...folder, checkbox, label };
  });
  folderList.replaceChildren(...folderEntries.map((entry) => entry.label));

  for (const entry of folderEntries) {
    entry.checkbox.addEventListener("change", async () => {
      for (const descendant of folderEntries) {
        if (descendant.ancestors.includes(entry.id)) {
          descendant.checkbox.checked = entry.checkbox.checked;
        }
      }
      favoriteFolderIds = folderEntries
        .filter((candidate) => candidate.checkbox.checked)
        .map((candidate) => candidate.id);
      await saveSettings({ favoriteFolderIds });
      showStatus(resultsStatus);
    });
  }
  updateFolderAvailability();
}

async function loadBookmarkFolders() {
  if (!chrome.bookmarks) {
    folderList.textContent = "Reload the extension and approve bookmark access to choose folders.";
    folderOptions.classList.add("disabled");
    return;
  }
  renderBookmarkFolders(await chrome.bookmarks.getTree());
}

/** @param {boolean} enabled Stored blurInactiveSplitPane value. */
async function refreshBlurToggle(enabled) {
  const allowed = await chrome.permissions.contains(BLUR_PERMISSION);
  blurToggle.checked = enabled && allowed;
}

/** @param {boolean} enabled */
function setKarabinerImportLink(enabled) {
  if (enabled) {
    importCoreKarabinerLink.href = `karabiner://karabiner/assets/complex_modifications/import?url=${encodeURIComponent(CORE_KARABINER_RULE_URL)}`;
    importCoreKarabinerLink.classList.remove("disabled");
    importCoreKarabinerLink.setAttribute("aria-disabled", "false");
    importCoreKarabinerLink.removeAttribute("title");
  } else {
    importCoreKarabinerLink.removeAttribute("href");
    importCoreKarabinerLink.classList.add("disabled");
    importCoreKarabinerLink.setAttribute("aria-disabled", "true");
    importCoreKarabinerLink.title = "Assign the expected extension shortcuts first";
  }
}

async function refreshCommandAssignments() {
  refreshCommandsButton.disabled = true;
  try {
    const commands = await chrome.commands.getAll();
    const assignedShortcuts = new Map(commands.map((command) => [command.name, command.shortcut]));
    const coreCommands = Object.entries(CORE_COMMANDS);
    commandAssignments.replaceChildren(...coreCommands.map(([name, { label, shortcut: expected }]) => {
      const assigned = assignedShortcuts.get(name);
      const row = document.createElement("div");
      row.className = "command-assignment";
      const commandLabel = document.createElement("span");
      commandLabel.textContent = label;
      const shortcut = document.createElement("kbd");
      shortcut.textContent = assigned || `Assign ${expected}`;
      shortcut.classList.toggle("unassigned", !assigned);
      const mismatched = Boolean(assigned) && assigned !== expected;
      shortcut.classList.toggle("mismatched", mismatched);
      if (mismatched) shortcut.title = `Karabiner expects ${expected}`;
      row.append(commandLabel, shortcut);
      return row;
    }));

    const coreReadyCount = coreCommands.filter(([name, { shortcut }]) => assignedShortcuts.get(name) === shortcut).length;
    const coreReady = coreReadyCount === coreCommands.length;
    coreStatus.textContent = coreReady ? "Ready" : `${coreReadyCount} of ${coreCommands.length} ready`;
    coreStatus.classList.toggle("ready", coreReady);
    coreStatus.classList.toggle("incomplete", !coreReady);
    coreSetupMessage.textContent = coreReady
      ? "All five bridge shortcuts match the core Karabiner mappings."
      : "Assign the expected shortcuts shown above before importing the core Karabiner rules. Chromium only installs four defaults, so assign Previous split pane to Ctrl-Shift-Down manually. Existing custom assignments are not overwritten.";
    setKarabinerImportLink(coreReady);
  } catch (error) {
    commandAssignments.textContent = (error instanceof Error && error.message) || "Could not read extension shortcuts.";
    coreStatus.textContent = "Unavailable";
    setKarabinerImportLink(false);
  } finally {
    refreshCommandsButton.disabled = false;
  }
}

/**
 * Reflects stored settings in the form; settings absent from `settings` are left as shown.
 * @param {Partial<Settings>} settings
 */
function applySettings(settings) {
  if (settings.commandBarColor !== undefined) setThemeColor(settings.commandBarColor);
  if (settings.defaultSplitMode !== undefined) selectMode(settings.defaultSplitMode);
  for (const [toggle, key] of SETTING_TOGGLES) {
    const checked = settings[key];
    if (checked !== undefined) toggle.checked = checked;
  }
  if (settings.arcSetupCompleted !== undefined) updateArcSetup(settings.arcSetupCompleted);
  if (settings.resultSectionOrder !== undefined) renderResultSectionOrder(settings.resultSectionOrder);
  if (settings.favoriteFolderIds !== undefined) {
    favoriteFolderIds = settings.favoriteFolderIds;
    allFoldersToggle.checked = favoriteFolderIds === null;
    for (const entry of folderEntries) entry.checkbox.checked = isFolderSelected(entry.id);
  }
  if (settings.showFavorites !== undefined || settings.favoriteFolderIds !== undefined) {
    updateFolderAvailability();
  }
  if (settings.blurInactiveSplitPane !== undefined) void refreshBlurToggle(settings.blurInactiveSplitPane);
}

applySettings(await getSettings([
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
]));
await Promise.all([
  loadBookmarkFolders(),
  refreshCommandAssignments()
]);

refreshCommandsButton.addEventListener("click", () => void refreshCommandAssignments());
openExtensionShortcutsButton.addEventListener("click", () => {
  void chrome.tabs.create({ url: "helium://extensions/shortcuts" });
});
for (const button of heliumSettingButtons) {
  button.addEventListener("click", () => {
    void chrome.tabs.create({ url: button.dataset.settingsUrl });
  });
}
for (const checkbox of arcSetupCheckboxes) {
  checkbox.addEventListener("change", async () => {
    const arcSetupCompleted = arcSetupCheckboxes
      .filter((candidate) => candidate.checked)
      .map((candidate) => candidate.value);
    updateArcSetup(arcSetupCompleted);
    await saveSettings({ arcSetupCompleted });
  });
}

themeColorInput.addEventListener("input", () => setThemeColor(themeColorInput.value));
themeColorInput.addEventListener("change", () => void saveThemeColor(themeColorInput.value));
themeColorText.addEventListener("change", () => void saveThemeColor(themeColorText.value));
themeColorText.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    void saveThemeColor(themeColorText.value);
  }
});
for (const preset of themePresets) {
  preset.addEventListener("click", () => void saveThemeColor(preset.dataset.color));
}

for (const choice of choices) {
  choice.addEventListener("change", async () => {
    if (!choice.checked || !isSplitMode(choice.value)) return;
    await saveSettings({ defaultSplitMode: choice.value });
    showStatus(saveStatus);
  });
}

for (const [toggle, key, statusElement] of SETTING_TOGGLES) {
  toggle.addEventListener("change", async () => {
    await saveSettings({ [key]: toggle.checked });
    if (toggle === favoritesToggle) updateFolderAvailability();
    showStatus(statusElement);
  });
}

allFoldersToggle.addEventListener("change", async () => {
  if (allFoldersToggle.checked) {
    favoriteFolderIds = null;
    for (const entry of folderEntries) entry.checkbox.checked = true;
  } else {
    favoriteFolderIds = folderEntries.map((entry) => entry.id);
  }
  await saveSettings({ favoriteFolderIds });
  updateFolderAvailability();
  showStatus(resultsStatus);
});

if (chrome.bookmarks) {
  for (const event of [
    chrome.bookmarks.onCreated,
    chrome.bookmarks.onRemoved,
    chrome.bookmarks.onChanged,
    chrome.bookmarks.onMoved,
    chrome.bookmarks.onChildrenReordered,
    chrome.bookmarks.onImportEnded
  ].filter(Boolean)) {
    event.addListener(() => void loadBookmarkFolders());
  }
}

blurToggle.addEventListener("change", async () => {
  blurToggle.disabled = true;
  try {
    if (blurToggle.checked) {
      const granted = await chrome.permissions.request(BLUR_PERMISSION);
      if (!granted) {
        blurToggle.checked = false;
        showStatus(blurStatus, "Permission not granted", true);
        return;
      }
      await saveSettings({ blurInactiveSplitPane: true });
      showStatus(blurStatus, "Enabled");
    } else {
      await saveSettings({ blurInactiveSplitPane: false });
      await chrome.permissions.remove(BLUR_PERMISSION);
      showStatus(blurStatus, "Disabled");
    }
  } catch (error) {
    blurToggle.checked = false;
    showStatus(blurStatus, (error instanceof Error && error.message) || "Could not change permission", true);
  } finally {
    blurToggle.disabled = false;
  }
});

onSettingsChanged(applySettings);

chrome.permissions.onRemoved.addListener((permissions) => {
  if (permissions.origins?.some((origin) => origin === "<all_urls>" || origin === "*://*/*")) {
    blurToggle.checked = false;
  }
});
