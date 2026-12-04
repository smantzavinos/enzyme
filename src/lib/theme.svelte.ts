const browser = typeof document !== 'undefined';

const STORAGE_KEY = 'enzyme-theme';

/** Dark-mode preference, initialised from the class app.html sets before paint. */
let dark = $state(browser && document.documentElement.classList.contains('dark'));

export const theme = {
  get dark(): boolean {
    return dark;
  },
  toggle(): void {
    dark = !dark;
    if (!browser) return;
    document.documentElement.classList.toggle('dark', dark);
    try {
      localStorage.setItem(STORAGE_KEY, dark ? 'dark' : 'light');
    } catch {
      /* storage unavailable: preference is session-only */
    }
  }
};
