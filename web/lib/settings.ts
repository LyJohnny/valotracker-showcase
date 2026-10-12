'use client';

// Device-level preferences. Kept in localStorage: they describe this phone/browser,
// not the account, so they don't belong in the shared database.
export interface Settings {
  videoSound: boolean;
  autoplayVideo: boolean;
  confirmBeforeRefresh: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  videoSound: true,
  autoplayVideo: true,
  confirmBeforeRefresh: false,
};

const KEY = 'vshop:settings';

export function loadSettings(): Settings {
  try {
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: Settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {}
}
