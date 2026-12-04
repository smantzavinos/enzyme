/** Preferences are optional, especially for file:// viewers and restricted browsers. */
export function readPreference(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writePreference(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Keep the current view usable even when its preferences cannot be persisted.
  }
}
