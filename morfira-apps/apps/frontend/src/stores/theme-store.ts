import { create } from 'zustand';
import { persist } from 'zustand/middleware';

type Theme = 'light' | 'dark';

interface ThemeState {
  theme: Theme;
  /** Whether the user explicitly chose a theme — once true, per-app defaults stop overriding it. */
  userSet: boolean;
  toggleTheme: () => void;
  /**
   * Applies an app's preferred color scheme (G5). A default suggestion only: it is ignored once
   * the user has toggled the theme themselves, so the global toggle always wins.
   */
  applyAppDefault: (scheme: Theme | null) => void;
}

function applyTheme(theme: Theme) {
  document.documentElement.classList.toggle('dark', theme === 'dark');
}

export const useThemeStore = create<ThemeState>()(
  persist(
    (set) => ({
      theme: 'light',
      userSet: false,
      toggleTheme: () =>
        set((s) => {
          const next: Theme = s.theme === 'light' ? 'dark' : 'light';
          applyTheme(next);
          return { theme: next, userSet: true };
        }),
      applyAppDefault: (scheme: Theme | null) =>
        set((s) => {
          if (s.userSet || !scheme || scheme === s.theme) return s;
          applyTheme(scheme);
          return { theme: scheme };
        }),
    }),
    {
      name: 'morfira-theme',
      partialize: (state) => ({ theme: state.theme, userSet: state.userSet }),
      onRehydrateStorage: () => (state) => {
        if (state) applyTheme(state.theme);
      },
    }
  )
);
