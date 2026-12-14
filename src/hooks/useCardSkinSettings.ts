import { useSyncExternalStore } from 'react';

// Keep the existing hand preference. Retired per-card skin toggles have no
// bearing on OHR ownership, art or the opponent's displayed printing.
const STORAGE_KEY = 'ohr_card_skin_settings_v2';
const CHANGE_EVENT = 'ohr-card-skin-settings-change';

const handEffectsEnabled = () => {
  try {
    return JSON.parse(window.localStorage.getItem(STORAGE_KEY) || '{}').handEffectsEnabled !== false;
  } catch {
    return true;
  }
};

function subscribe(listener: () => void) {
  window.addEventListener('storage', listener);
  window.addEventListener(CHANGE_EVENT, listener);
  return () => {
    window.removeEventListener('storage', listener);
    window.removeEventListener(CHANGE_EVENT, listener);
  };
}

function setHandEffectsEnabled(enabled: boolean) {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ handEffectsEnabled: enabled }));
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export const useCardSkinSettings = () => ({
  handEffectsEnabled: useSyncExternalStore(subscribe, handEffectsEnabled, () => true),
  setHandEffectsEnabled,
});
