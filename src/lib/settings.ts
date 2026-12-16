export interface Settings {
  paused: boolean;
  /** Minimum seconds a tab must be visible before it is indexed. */
  dwellSeconds: number;
  /** Pages with fewer words are ignored (app UIs, login pages, etc.). */
  minWords: number;
  excludedDomains: string[];
}

export const DEFAULT_SETTINGS: Settings = {
  paused: false,
  dwellSeconds: 8,
  minWords: 150,
  // Sensitive by default — users can edit this list in Settings.
  excludedDomains: [
    "mail.google.com",
    "outlook.live.com",
    "outlook.office.com",
    "accounts.google.com",
    "web.whatsapp.com",
    "messenger.com",
    "paypal.com",
    "localhost",
  ],
};

export async function getSettings(): Promise<Settings> {
  const { settings } = await chrome.storage.local.get("settings");
  return { ...DEFAULT_SETTINGS, ...(settings ?? {}) };
}

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const next = { ...(await getSettings()), ...patch };
  await chrome.storage.local.set({ settings: next });
  return next;
}
