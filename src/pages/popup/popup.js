import { getSettings } from "../../shared/settings.js";
import { applyCommandBarTheme } from "../../shared/theme.js";

const commandBar = createCommandBar({
  query: "",
  close: () => window.close(),
  reloadExtension: () => chrome.runtime.reload()
});
document.body.append(commandBar.element);
commandBar.focus();

applyCommandBarTheme(document, (await getSettings(["commandBarColor"])).commandBarColor);
