import { createExtensionIconImageData } from "../shared/icon.js";
import { getSettings, onSettingsChanged } from "../shared/settings.js";

/** @param {string} [color] The accent color to draw; read from settings when omitted. */
async function refreshActionIcon(color) {
  try {
    const accentColor = color ?? (await getSettings(["commandBarColor"])).commandBarColor;
    const imageData = Object.fromEntries(
      [16, 32, 48, 128].map((size) => [
        size,
        createExtensionIconImageData(accentColor, size)
      ])
    );
    await chrome.action.setIcon({ imageData });
  } catch (error) {
    console.info("Could not update the command bar icon", error);
  }
}

void refreshActionIcon();

onSettingsChanged((changes) => {
  if (changes.commandBarColor !== undefined) void refreshActionIcon(changes.commandBarColor);
});
chrome.runtime.onInstalled.addListener(() => void refreshActionIcon());
chrome.runtime.onStartup.addListener(() => void refreshActionIcon());
