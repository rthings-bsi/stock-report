'use client';

import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { registerVeloHubChartPlugin, syncAllChartsToTheme } from '@/lib/velohubChartPlugin';

export type UITheme = 'fore' | 'velohub';

export const UI_THEME_STORAGE_KEY = 'spindo_ui_theme';

export interface UIThemeOption {
  id: UITheme;
  label: string;
  shortLabel: string;
  description: string;
  swatch: string;
  accent: string;
}

export const UI_THEME_OPTIONS: UIThemeOption[] = [
  {
    id: 'fore',
    label: 'Fore Emerald',
    shortLabel: 'UI 1',
    description: 'Linen hangat & hijau botanikal (Default)',
    swatch: '#006041',
    accent: '#d0d784',
  },
  {
    id: 'velohub',
    label: 'VeloHub Spatial',
    shortLabel: 'UI 2',
    description: 'Spatial 3D glass, periwinkle violet & HUD',
    swatch: '#6C63FF',
    accent: '#8AD81F',
  },
];

interface UIThemeContextValue {
  theme: UITheme;
  setTheme: (next: UITheme) => void;
  toggleTheme: () => void;
  isVeloHub: boolean;
  /** @deprecated alias kept for backward compatibility */
  isEcogrid: boolean;
}

const UIThemeContext = createContext<UIThemeContextValue>({
  theme: 'fore',
  setTheme: () => {},
  toggleTheme: () => {},
  isVeloHub: false,
  isEcogrid: false,
});

function normalizeStoredTheme(raw: string | null): UITheme | null {
  if (raw === 'velohub' || raw === 'ecogrid') return 'velohub';
  if (raw === 'fore') return 'fore';
  return null;
}

function applyDomTheme(theme: UITheme) {
  if (typeof document === 'undefined') return;
  document.documentElement.setAttribute('data-ui-theme', theme);
  syncAllChartsToTheme(theme);
}

export function UIThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<UITheme>('fore');

  useEffect(() => {
    registerVeloHubChartPlugin();
    try {
      const saved = normalizeStoredTheme(localStorage.getItem(UI_THEME_STORAGE_KEY));
      if (saved) {
        setThemeState(saved);
        applyDomTheme(saved);
        if (saved === 'velohub') {
          localStorage.setItem(UI_THEME_STORAGE_KEY, 'velohub');
        }
        return;
      }
    } catch {}
    applyDomTheme('fore');
  }, []);

  const setTheme = useCallback((next: UITheme) => {
    setThemeState(next);
    applyDomTheme(next);
    try {
      localStorage.setItem(UI_THEME_STORAGE_KEY, next);
    } catch {}
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => {
      const next: UITheme = prev === 'fore' ? 'velohub' : 'fore';
      applyDomTheme(next);
      try {
        localStorage.setItem(UI_THEME_STORAGE_KEY, next);
      } catch {}
      return next;
    });
  }, []);

  const isVeloHub = theme === 'velohub';

  return (
    <UIThemeContext.Provider
      value={{
        theme,
        setTheme,
        toggleTheme,
        isVeloHub,
        isEcogrid: isVeloHub,
      }}
    >
      {children}
    </UIThemeContext.Provider>
  );
}

export function useUITheme(): UIThemeContextValue {
  return useContext(UIThemeContext);
}
