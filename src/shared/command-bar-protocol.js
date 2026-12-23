/**
 * Messages between the command bar surfaces and the service worker, and the
 * results they display.
 *
 * Both surfaces, the overlay injected into a page and the fallback popup on
 * protected pages, send {@link CommandBarRequest}s with
 * `chrome.runtime.sendMessage`. Each request acts on behalf of a requester tab:
 * the tab the overlay is injected into, or, for the popup, the active tab of
 * the last-focused window. A request with an invalid field rejects.
 */

/** @import { ResolvedInput, ResultSection, SettingsEntry, TabAction } from "./search.js" */

/**
 * A page shown in a result row.
 * @typedef {object} CommandBarPage
 * @property {string} title May be empty.
 * @property {string} url
 * @property {string} hostname The URL's host, its scheme when it has no host, or the raw URL when it does not parse.
 * @property {string} favIconUrl Empty when the page has no icon the command bar can load.
 */

/**
 * An open tab. `title` prefers the tab's bookmark title.
 * @typedef {CommandBarPage & {
 *   id: number,
 *   active: boolean,
 *   pinned: boolean,
 *   bookmarkId: string | null,
 * }} CommandBarTab
 */

/**
 * A browser destination. `tab` is an open tab already showing it, if any.
 * @typedef {object} CommandBarSettingRow
 * @property {"setting"} kind
 * @property {SettingsEntry} setting
 * @property {CommandBarTab | null} tab
 */

/**
 * Reloads the extension, which applies an update installed on disk.
 * @typedef {{ kind: "reload", description: string }} CommandBarReloadRow
 */

/** @typedef {CommandBarSettingRow | CommandBarReloadRow} CommandBarChildRow */

/**
 * A split view of open tabs, in tab order. Activating the split focuses
 * `representativeTabId`: its active tab, else its most recently used one.
 * @typedef {{ kind: "split", splitKey: string, tabs: CommandBarTab[], representativeTabId: number }} CommandBarSplitRow
 */

/**
 * One result. A setting row's `children` are revealed when it is expanded;
 * a setting with no children cannot expand.
 * @typedef {{ kind: "tab", tab: CommandBarTab }
 *   | CommandBarSplitRow
 *   | { kind: "bookmark", bookmark: CommandBarPage & { id: string, folder: string } }
 *   | { kind: "closed", closed: CommandBarPage & { sessionId: string } }
 *   | { kind: "history", history: CommandBarPage }
 *   | CommandBarSettingRow & { children: CommandBarChildRow[] }
 *   | CommandBarReloadRow
 *   | { kind: "launch", target: ResolvedInput }
 *   | { kind: "tab-action", action: TabAction }} CommandBarRow
 */

/**
 * A group of results: `search` holds the input-driven commands, the others
 * hold the sections the user orders in settings.
 * @typedef {{ id: "search" | ResultSection, rows: CommandBarRow[] }} CommandBarSection
 */

/**
 * @typedef {object} CommandBarResults
 * @property {CommandBarSection[]} sections Non-empty sections in display order.
 * @property {string} label Screen-reader summary of the match counts.
 * @property {boolean} defaultSplitExpanded Whether split rows list their tabs before the user enters them.
 */

/**
 * @typedef {object} CommandBarOverlaySession
 * @property {string} css The overlay's themed stylesheet, for a shadow root.
 * @property {number[]} blurredPartnerIds Split partners of the requester blurred while the overlay is open.
 * @property {CommandBarResults} results Results for the empty query.
 */

/**
 * @typedef {object} CommandBarActionResult
 * @property {boolean} ok False when there was nothing to open, e.g. the bookmark has no URL or the input is blank.
 */

/**
 * `open-overlay` starts an overlay session and `close-overlay` ends it;
 * `reload-extension` ends it and reloads the extension. The overlay passes
 * back the session's `blurredPartnerIds` so their blur is removed even if the
 * service worker restarted in between.
 * @typedef {{ type: "helium-command-bar:open-overlay" }
 *   | { type: "helium-command-bar:close-overlay", blurredPartnerIds: number[] }
 *   | { type: "helium-command-bar:reload-extension", blurredPartnerIds: number[] }
 *   | { type: "helium-command-bar:query", query: string }
 *   | { type: "helium-command-bar:activate-tab", tabId: number }
 *   | { type: "helium-command-bar:close-tab", tabId: number }
 *   | { type: "helium-command-bar:set-pinned", pinned: boolean }
 *   | { type: "helium-command-bar:set-favorite", favorite: boolean, bookmarkId: string | null }
 *   | { type: "helium-command-bar:restore-session", sessionId: string }
 *   | { type: "helium-command-bar:open-setting", settingId: string, tabId: number | null }
 *   | { type: "helium-command-bar:open-bookmark", bookmarkId: string }
 *   | { type: "helium-command-bar:open-history", url: string }
 *   | { type: "helium-command-bar:open-input", input: string }} CommandBarRequest
 */

/**
 * The response to request `R`.
 * @template {CommandBarRequest} R
 * @typedef {R extends { type: "helium-command-bar:query" } ? CommandBarResults
 *   : R extends { type: "helium-command-bar:open-overlay" } ? CommandBarOverlaySession
 *   : CommandBarActionResult} CommandBarResponse
 */

/**
 * Sent by the service worker to a tab's injected inactive-pane layer:
 * `focus` outlines the active split pane, `blur` blurs an inactive one, and
 * `remove` takes the layer away.
 * @typedef {{ type: "helium-command-bar:set-inactive-effect", mode: "focus" | "blur" | "remove" }} InactiveEffectMessage
 */

export {};
