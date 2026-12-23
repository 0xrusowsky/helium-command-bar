/**
 * The command bar UI shared by the overlay injected into pages and the popup
 * shown on protected pages. This is a classic script so that it can be
 * injected; its globals are function declarations only, which a later
 * injection into the same world may redeclare.
 */

/**
 * Sends a command bar request to the service worker.
 * @template {import("../shared/command-bar-protocol.js").CommandBarRequest} R
 * @param {R} request
 * @returns {Promise<import("../shared/command-bar-protocol.js").CommandBarResponse<R>>}
 */
function sendCommandBarRequest(request) {
  return chrome.runtime.sendMessage(request);
}

/**
 * Builds a command bar that searches as the user types and runs the chosen
 * result through the service worker.
 * @param {object} options
 * @param {string} options.query Initial input text.
 * @param {import("../shared/command-bar-protocol.js").CommandBarResults} [options.results]
 *   Results already loaded for the empty query, shown until results for
 *   `query` arrive. Without them, the bar shows no results until it has loaded
 *   them.
 * @param {() => void} options.close Dismisses the command bar. Called on
 *   Escape and after an action succeeds.
 * @param {() => void} options.reloadExtension Dismisses the command bar and
 *   reloads the extension.
 * @returns {{ element: HTMLElement, focus: () => void }} The command bar, for
 *   the caller to attach, and a function that focuses its input.
 */
function createCommandBar({ query, results, close, reloadExtension }) {
  /** @typedef {import("../shared/command-bar-protocol.js").CommandBarChildRow} CommandBarChildRow */
  /** @typedef {import("../shared/command-bar-protocol.js").CommandBarPage} CommandBarPage */
  /** @typedef {import("../shared/command-bar-protocol.js").CommandBarRequest} CommandBarRequest */
  /** @typedef {import("../shared/command-bar-protocol.js").CommandBarResults} CommandBarResults */
  /** @typedef {import("../shared/command-bar-protocol.js").CommandBarRow} CommandBarRow */
  /** @typedef {import("../shared/command-bar-protocol.js").CommandBarSection} CommandBarSection */
  /** @typedef {import("../shared/command-bar-protocol.js").CommandBarSplitRow} CommandBarSplitRow */
  /** @typedef {import("../shared/command-bar-protocol.js").CommandBarTab} CommandBarTab */
  /** @typedef {Exclude<CommandBarRow, CommandBarSplitRow>} LeafRow */
  /** @typedef {Exclude<CommandBarRequest, { type: "helium-command-bar:query" | "helium-command-bar:open-overlay" }>} ActionRequest */
  /**
   * What a selectable element stands for: a result row, a row inside an
   * expanded setting, a split view, or a tab inside an entered split view.
   * @typedef {{ kind: "row", row: LeafRow }
   *   | { kind: "child", parentSettingId: string, row: CommandBarChildRow }
   *   | { kind: "split-group", row: CommandBarSplitRow }
   *   | { kind: "split-member", splitKey: string, tab: CommandBarTab }} NavigationTarget
   */

  const ICON_PATHS = {
    search: "m21 21-4.35-4.35m2.35-5.15a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0Z",
    url: "M14 5h5v5m0-5L10 14m7 0v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1h4",
    favorite: "m12 3 2.8 5.67 6.26.91-4.53 4.42 1.07 6.24L12 18.1 6.4 21l1.07-6.24-4.53-4.42 6.26-.91L12 3Z",
    pin: "M16 9V4l1-1V2H7v1l1 1v5c0 1.66-1.34 3-3 3v2h7v7h2v-7h7v-2c-1.66 0-3-1.34-3-3Z",
    split: "M4 5.5h7v13H4a1 1 0 0 1-1-1v-11a1 1 0 0 1 1-1Zm9 0h7a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-7v-13Z",
    keyboard: "M4 6h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Zm3 4h.01M10 10h.01M13 10h.01M16 10h.01M7 14h10",
    extensions: "M8.5 3H5a2 2 0 0 0-2 2v3.5h1.5a2.5 2.5 0 1 1 0 5H3V17a2 2 0 0 0 2 2h3.5v-1.5a2.5 2.5 0 1 1 5 0V19H17a2 2 0 0 0 2-2v-3.5h1.5a2.5 2.5 0 1 0 0-5H19V5a2 2 0 0 0-2-2h-3.5v1.5a2.5 2.5 0 1 1-5 0V3Z",
    bookmarks: "M6 4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18l-6-4-6 4V4Z",
    settings: "M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.09a2 2 0 0 1 1 1.73v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.38a2 2 0 0 0-.73-2.73l-.15-.09a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2Zm-.22 13a3 3 0 1 1 0-6 3 3 0 0 1 0 6Z"
  };
  const SECTION_TITLES = { search: "Search", open: "Open", favorites: "Bookmarks", closed: "History" };
  const EMPTY_TEXT = "No open or recently closed tabs found";
  const isMac = /Mac/.test(navigator.platform);

  /**
   * @template {keyof HTMLElementTagNameMap} K
   * @param {K} tag
   * @param {string} [className]
   * @param {string} [text]
   * @returns {HTMLElementTagNameMap[K]}
   */
  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  /**
   * @param {string} pathData
   * @param {string} [className]
   */
  function svgIcon(pathData, className = "row-icon") {
    const namespace = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(namespace, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.classList.add(className);
    const path = document.createElementNS(namespace, "path");
    path.setAttribute("d", pathData);
    svg.append(path);
    return svg;
  }

  const commandBar = element("section", "command-bar");
  commandBar.setAttribute("aria-label", "Helium Command Bar");

  const queryInput = element("input");
  queryInput.id = "query";
  queryInput.type = "text";
  queryInput.autocomplete = "off";
  queryInput.autocapitalize = "off";
  queryInput.spellcheck = false;
  queryInput.placeholder = "Search open/closed tabs or enter a URL…";
  queryInput.setAttribute("aria-controls", "results");
  queryInput.setAttribute("aria-autocomplete", "list");
  queryInput.value = query;
  const escapeHint = element("kbd", "", "esc");
  escapeHint.id = "escape-hint";
  const searchBox = element("div", "search-box");
  searchBox.append(svgIcon(ICON_PATHS.search, "search-icon"), queryInput, escapeHint);

  const resultLabel = element("div", "visually-hidden");
  resultLabel.id = "result-label";
  resultLabel.setAttribute("role", "status");
  resultLabel.setAttribute("aria-live", "polite");
  const emptyElement = element("div", "empty", EMPTY_TEXT);
  emptyElement.id = "empty";
  emptyElement.hidden = true;
  const resultsElement = element("div");
  resultsElement.id = "results";
  resultsElement.setAttribute("role", "listbox");
  resultsElement.setAttribute("aria-label", "Command results");

  const selectHelp = element("span");
  selectHelp.append(element("kbd", "", "↑"), element("kbd", "", "↓"), " select");
  const openHelp = element("span");
  openHelp.append(element("kbd", "", "↵"), " open");
  const closeHelp = element("span");
  closeHelp.append(element("kbd", "", "⌘⌫"), " close tab");
  const footer = element("footer");
  footer.append(selectHelp, openHelp, closeHelp);

  commandBar.append(searchBox, resultLabel, emptyElement, resultsElement, footer);

  /** @type {CommandBarSection[]} */
  let sections = [];
  let defaultSplitExpanded = false;
  /** @type {Array<{ element: HTMLElement, target: NavigationTarget }>} */
  let navigationItems = [];
  let selectedIndex = 0;
  /** @type {HTMLElement | null} */
  let selectedElement = null;
  let queryGeneration = 0;
  /** @type {Set<string>} */
  const splitNavigationKeys = new Set();
  /** @type {Set<string>} */
  const expandedSettingIds = new Set();

  /**
   * @param {"result" | "split-column"} prefix Class name prefix.
   * @param {string} title
   * @param {string} subtitle
   */
  function details(prefix, title, subtitle) {
    const node = element("span", `${prefix}-details`);
    node.append(element("span", `${prefix}-title`, title), element("span", `${prefix}-subtitle`, subtitle));
    return node;
  }

  /** @param {string} className */
  function option(className) {
    const node = element("li", className);
    node.setAttribute("role", "option");
    return node;
  }

  /**
   * @param {CommandBarPage} page
   * @param {string} boxClass
   * @param {string} fallbackClass
   * @param {string} imageClass
   */
  function faviconBox(page, boxClass, fallbackClass, imageClass) {
    const iconBox = element("span", boxClass);
    const fallback = element(
      "span",
      fallbackClass,
      (page.title || page.hostname || "T").trim().charAt(0).toLocaleUpperCase()
    );
    iconBox.append(fallback);
    if (page.favIconUrl) {
      const favicon = element("img", imageClass);
      favicon.src = page.favIconUrl;
      favicon.alt = "";
      favicon.referrerPolicy = "no-referrer";
      favicon.addEventListener("load", () => fallback.remove());
      favicon.addEventListener("error", () => favicon.remove());
      iconBox.append(favicon);
    }
    return iconBox;
  }

  /**
   * @param {CommandBarTab} tab
   * @param {HTMLElement} container
   */
  function appendTabIndicators(tab, container) {
    /**
     * @param {string} className
     * @param {string} label
     * @param {string} pathData
     * @param {string} iconClass
     */
    const indicator = (className, label, pathData, iconClass) => {
      const node = element("span", className);
      node.title = label;
      node.setAttribute("aria-label", label);
      node.append(svgIcon(pathData, iconClass));
      return node;
    };
    if (tab.bookmarkId) {
      container.append(indicator("favorite-tab-indicator", "Favorite", ICON_PATHS.favorite, "favorite-tab-icon"));
    }
    if (tab.pinned) {
      container.append(indicator("pinned-tab-indicator", "Pinned tab", ICON_PATHS.pin, "pinned-tab-icon"));
    }
  }

  /**
   * @param {CommandBarTab} tab
   * @param {boolean} splitMember
   */
  function tabRow(tab, splitMember) {
    const row = option(`result-row tab-row${splitMember ? " split-member-row" : ""}`);
    const trailing = element("span", "row-trailing");
    if (tab.active) trailing.append(element("span", "current-pill", "Active"));
    appendTabIndicators(tab, trailing);
    const closeButton = element("button", "close-tab", "×");
    closeButton.type = "button";
    closeButton.title = "Close tab";
    closeButton.setAttribute("aria-label", `Close ${tab.title || "tab"}`);
    closeButton.addEventListener("click", (event) => {
      event.stopPropagation();
      void closeTab(tab.id);
    });
    trailing.append(closeButton, element("kbd", "tab-enter-hint", "↵"));
    row.append(
      faviconBox(tab, "favicon-box", "favicon-fallback", "favicon"),
      details("result", tab.title || "Untitled tab", tab.hostname),
      trailing
    );
    return row;
  }

  /**
   * @param {CommandBarPage} page
   * @param {string} folder Shown after the hostname; omitted when empty.
   */
  function pageRow(page, folder) {
    const row = option("result-row bookmark-row");
    row.append(
      faviconBox(page, "favicon-box favorite-favicon-box", "favicon-fallback", "favicon"),
      details("result", page.title || "Untitled bookmark", folder ? `${page.hostname} · ${folder}` : page.hostname),
      element("kbd", "enter-hint", "↵")
    );
    return row;
  }

  /**
   * @param {keyof typeof ICON_PATHS} icon
   * @param {string} title
   * @param {string} subtitle
   * @param {boolean} expandable
   */
  function settingRow(icon, title, subtitle, expandable) {
    const row = option("result-row setting-row");
    const iconBox = element("span", `setting-icon-box ${icon}`);
    iconBox.append(svgIcon(ICON_PATHS[icon], "setting-icon"));
    row.append(iconBox, details("result", title, subtitle), element("kbd", "enter-hint", expandable ? "→" : "↵"));
    return row;
  }

  /**
   * @param {LeafRow | CommandBarChildRow} row
   * @returns {HTMLElement}
   */
  function leafRowElement(row) {
    switch (row.kind) {
      case "tab":
        return tabRow(row.tab, false);
      case "bookmark":
        return pageRow(row.bookmark, row.bookmark.folder);
      case "closed":
        return pageRow(row.closed, "History");
      case "history":
        return pageRow(row.history, "History");
      case "setting":
        return settingRow(
          row.setting.icon,
          row.setting.title,
          `${row.setting.description} · ${row.tab ? "Open tab" : "Helium"}`,
          "children" in row && row.children.length > 0
        );
      case "reload":
        return settingRow("settings", "Update extension", `${row.description} · Helium`, false);
      case "launch": {
        const { target } = row;
        const launch = option("result-row launch-row");
        const iconBox = element("span", "launch-icon-box");
        iconBox.append(svgIcon(target.kind === "url" ? ICON_PATHS.url : ICON_PATHS.search));
        const hint = element("kbd", "enter-hint", isMac ? "⌘↵" : "Ctrl↵");
        hint.title = "Always open or search the input in a new tab";
        launch.append(
          iconBox,
          target.kind === "url"
            ? details("result", `Open ${target.display}`, "New tab")
            : details("result", `Search for “${target.text}”`, "Default search engine · New tab"),
          hint
        );
        return launch;
      }
      case "tab-action": {
        const { action } = row;
        const tabAction = option("result-row tab-action-row");
        const iconBox = element("span", `tab-action-icon-box ${action.icon}`);
        iconBox.append(action.icon === "favorite"
          ? svgIcon(ICON_PATHS.favorite, "favorite-action-icon")
          : svgIcon(ICON_PATHS.pin, "pin-action-icon"));
        tabAction.append(iconBox, details("result", action.title, action.description), element("kbd", "enter-hint", "↵"));
        return tabAction;
      }
    }
  }

  /**
   * @param {number} size
   * @param {boolean} navigationEntered
   * @param {string} label
   */
  function expandedGroup(size, navigationEntered, label) {
    const group = element("li", `split-group expanded${navigationEntered ? " navigation-entered" : ""}`);
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", `${label} with ${size} options`);
    const header = element("div", "split-group-header");
    header.append(
      svgIcon(ICON_PATHS.split, "split-group-icon"),
      label,
      element("kbd", "split-navigation-hint", navigationEntered ? "←" : "→")
    );
    const entries = element("ul", "split-group-entries");
    entries.setAttribute("role", "presentation");
    group.append(header, entries);
    return { group, entries };
  }

  /** @param {CommandBarSplitRow} row */
  function splitElement(row) {
    const navigationEntered = splitNavigationKeys.has(row.splitKey);
    if (!defaultSplitExpanded && !navigationEntered) {
      const group = element("li", "split-group collapsed");
      group.setAttribute("role", "group");
      group.setAttribute("aria-label", `Split view with ${row.tabs.length} tabs`);
      const columns = element("span", "split-columns");
      for (const tab of row.tabs) {
        const column = element("button", "split-column");
        column.type = "button";
        column.title = `Open split and focus ${tab.title || "tab"}`;
        column.append(
          faviconBox(tab, "compact-favicon-box", "", ""),
          details("split-column", tab.title || "Untitled tab", tab.hostname)
        );
        appendTabIndicators(tab, column);
        column.addEventListener("click", (event) => {
          event.stopPropagation();
          void activateTab(tab.id);
        });
        columns.append(column);
      }
      const hint = element("kbd", "split-navigation-hint", "→");
      hint.title = "Enter split navigation";
      const collapsed = element("div", "result-row split-collapsed-row");
      collapsed.setAttribute("role", "option");
      collapsed.append(columns, hint);
      group.append(bind(collapsed, { kind: "split-group", row }));
      return group;
    }

    const { group, entries } = expandedGroup(row.tabs.length, navigationEntered, "Split view");
    for (const tab of row.tabs) {
      const tabElement = tabRow(tab, true);
      if (navigationEntered) {
        entries.append(bind(tabElement, { kind: "split-member", splitKey: row.splitKey, tab }));
        continue;
      }
      tabElement.setAttribute("role", "presentation");
      tabElement.addEventListener("mousedown", (event) => event.preventDefault());
      tabElement.addEventListener("click", (event) => {
        event.stopPropagation();
        void activateTab(tab.id);
      });
      entries.append(tabElement);
    }
    if (!navigationEntered) {
      group.setAttribute("role", "option");
      bind(group, { kind: "split-group", row });
    }
    return group;
  }

  /** @param {CommandBarRow} row */
  function rowElement(row) {
    if (row.kind === "split") return splitElement(row);
    if (row.kind === "setting" && row.children.length && expandedSettingIds.has(row.setting.id)) {
      const { group, entries } = expandedGroup(row.children.length, true, row.setting.title);
      for (const child of row.children) {
        const childElement = leafRowElement(child);
        childElement.classList.add("split-member-row");
        entries.append(bind(childElement, { kind: "child", parentSettingId: row.setting.id, row: child }));
      }
      return group;
    }
    return bind(leafRowElement(row), { kind: "row", row });
  }

  /**
   * Makes `node` the next selectable result.
   * @param {HTMLElement} node
   * @param {NavigationTarget} target
   */
  function bind(node, target) {
    const index = navigationItems.length;
    navigationItems.push({ element: node, target });
    node.id = `result-${index}`;
    node.setAttribute("aria-selected", "false");
    node.addEventListener("mousedown", (event) => event.preventDefault());
    node.addEventListener("click", () => void activate(target));
    node.addEventListener("mouseenter", () => setSelected(index, false));
    return node;
  }

  function render() {
    navigationItems = [];
    selectedElement = null;
    const fragment = document.createDocumentFragment();
    for (const section of sections) {
      const list = element("ul", "result-section-list");
      list.setAttribute("role", "presentation");
      for (const row of section.rows) list.append(rowElement(row));
      const sectionElement = element("section", "result-section");
      sectionElement.append(element("div", "result-section-heading", SECTION_TITLES[section.id]), list);
      fragment.append(sectionElement);
    }
    resultsElement.replaceChildren(fragment);
    emptyElement.hidden = sections.length > 0;
    setSelected(Math.max(0, Math.min(selectedIndex, navigationItems.length - 1)), false);
    queryInput.focus({ preventScroll: true });
  }

  /**
   * Re-renders, then selects the first result matching `isTarget`, if any.
   * @param {(target: NavigationTarget) => boolean} isTarget
   */
  function renderAndSelect(isTarget) {
    render();
    const index = navigationItems.findIndex(({ target }) => isTarget(target));
    if (index !== -1) setSelected(index);
  }

  /**
   * @param {number} index Wraps around at both ends.
   * @param {boolean} [scroll]
   */
  function setSelected(index, scroll = true) {
    if (!navigationItems.length) return;
    selectedIndex = (index + navigationItems.length) % navigationItems.length;
    const next = navigationItems[selectedIndex].element;
    if (selectedElement !== next) {
      selectedElement?.classList.remove("selected");
      selectedElement?.setAttribute("aria-selected", "false");
      next.classList.add("selected");
      next.setAttribute("aria-selected", "true");
      selectedElement = next;
    }
    queryInput.setAttribute("aria-activedescendant", next.id);
    if (scroll) next.scrollIntoView({ block: "nearest" });
  }

  /** @param {CommandBarResults} nextResults */
  function showResults(nextResults) {
    ({ sections, defaultSplitExpanded } = nextResults);
    resultLabel.textContent = nextResults.label;
    emptyElement.textContent = EMPTY_TEXT;
    render();
  }

  /** @param {boolean} resetSelection */
  async function refresh(resetSelection) {
    const generation = ++queryGeneration;
    try {
      const nextResults = await sendCommandBarRequest({
        type: "helium-command-bar:query",
        query: queryInput.value
      });
      if (generation !== queryGeneration) return;
      if (resetSelection) selectedIndex = 0;
      showResults(nextResults);
    } catch (error) {
      console.error("Could not refresh command bar", error);
      if (generation !== queryGeneration) return;
      sections = [];
      render();
      resultLabel.textContent = "Unable to read tabs";
      emptyElement.textContent = "Reload the extension and try again";
    }
  }

  /** @param {ActionRequest} request */
  async function sendAction(request) {
    try {
      const { ok } = await sendCommandBarRequest(request);
      if (ok) close();
    } catch (error) {
      console.error("Command bar action failed", error);
    }
  }

  /** @param {number} tabId */
  function activateTab(tabId) {
    return sendAction({ type: "helium-command-bar:activate-tab", tabId });
  }

  function openInput() {
    return sendAction({ type: "helium-command-bar:open-input", input: queryInput.value });
  }

  /** @param {number} tabId */
  async function closeTab(tabId) {
    try {
      await sendCommandBarRequest({ type: "helium-command-bar:close-tab", tabId });
    } catch (error) {
      console.error("Could not close tab", error);
      return;
    }
    await refresh(false);
  }

  /**
   * @param {NavigationTarget} target
   * @returns {Promise<void>}
   */
  async function activate(target) {
    if (target.kind === "split-group") return activateTab(target.row.representativeTabId);
    if (target.kind === "split-member") return activateTab(target.tab.id);
    const { row } = target;
    switch (row.kind) {
      case "tab":
        return activateTab(row.tab.id);
      case "bookmark":
        return sendAction({ type: "helium-command-bar:open-bookmark", bookmarkId: row.bookmark.id });
      case "closed":
        return sendAction({ type: "helium-command-bar:restore-session", sessionId: row.closed.sessionId });
      case "history":
        return sendAction({ type: "helium-command-bar:open-history", url: row.history.url });
      case "setting":
        return sendAction({
          type: "helium-command-bar:open-setting",
          settingId: row.setting.id,
          tabId: row.tab?.id ?? null
        });
      case "reload":
        return reloadExtension();
      case "launch":
        return openInput();
      case "tab-action":
        return sendAction(row.action.id === "toggle-favorite"
          ? {
              type: "helium-command-bar:set-favorite",
              favorite: row.action.nextFavorite,
              bookmarkId: row.action.bookmarkId
            }
          : { type: "helium-command-bar:set-pinned", pinned: row.action.nextPinned });
    }
  }

  /**
   * @param {KeyboardEvent} event
   * @param {string} direction
   * @param {number} keyCode
   */
  function isArrowKey(event, direction, keyCode) {
    return event.key === `Arrow${direction}` ||
      event.key === direction ||
      event.code === `Arrow${direction}` ||
      event.keyCode === keyCode;
  }

  /**
   * @param {KeyboardEvent} event
   * @param {string} key
   * @param {number} keyCode
   */
  function isKey(event, key, keyCode) {
    return event.key === key || event.code === key || event.keyCode === keyCode;
  }

  queryInput.addEventListener("input", () => {
    splitNavigationKeys.clear();
    expandedSettingIds.clear();
    void refresh(true);
  });
  queryInput.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    /** @type {NavigationTarget | undefined} */
    const target = navigationItems[selectedIndex]?.target;

    if (isArrowKey(event, "Down", 40) || (event.ctrlKey && event.key === "n")) {
      event.preventDefault();
      setSelected(selectedIndex + 1);
    } else if (isArrowKey(event, "Up", 38) || (event.ctrlKey && event.key === "p")) {
      event.preventDefault();
      setSelected(selectedIndex - 1);
    } else if (isArrowKey(event, "Right", 39)) {
      if (target?.kind === "split-group") {
        event.preventDefault();
        const { splitKey } = target.row;
        splitNavigationKeys.add(splitKey);
        renderAndSelect((candidate) => candidate.kind === "split-member" && candidate.splitKey === splitKey);
      } else if (target?.kind === "row" && target.row.kind === "setting" && target.row.children.length) {
        event.preventDefault();
        const settingId = target.row.setting.id;
        expandedSettingIds.add(settingId);
        renderAndSelect((candidate) => candidate.kind === "child" && candidate.parentSettingId === settingId);
      }
    } else if (isArrowKey(event, "Left", 37)) {
      if (target?.kind === "split-member") {
        event.preventDefault();
        const { splitKey } = target;
        splitNavigationKeys.delete(splitKey);
        renderAndSelect((candidate) => candidate.kind === "split-group" && candidate.row.splitKey === splitKey);
      } else if (target?.kind === "child") {
        event.preventDefault();
        const { parentSettingId } = target;
        expandedSettingIds.delete(parentSettingId);
        renderAndSelect((candidate) =>
          candidate.kind === "row" && candidate.row.kind === "setting" && candidate.row.setting.id === parentSettingId
        );
      }
    } else if (isKey(event, "Enter", 13)) {
      event.preventDefault();
      if (event.metaKey || event.ctrlKey) void openInput();
      else if (target) void activate(target);
    } else if (isKey(event, "Backspace", 8) && (event.metaKey || event.ctrlKey)) {
      const tab = target?.kind === "split-member"
        ? target.tab
        : target?.kind === "row" && target.row.kind === "tab"
          ? target.row.tab
          : null;
      if (tab) {
        event.preventDefault();
        void closeTab(tab.id);
      }
    } else if (isKey(event, "Escape", 27)) {
      event.preventDefault();
      close();
    }
  });

  if (results) showResults(results);
  if (!results || query) void refresh(true);

  return { element: commandBar, focus: () => queryInput.focus({ preventScroll: true }) };
}
