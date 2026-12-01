import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { api, errorMessage } from './api';

export type AppearanceTheme = 'white' | 'crimson' | 'ocean' | 'violet' | 'emerald' | 'amber' | 'rose' | 'ember';
export type PosterWidth = 'dense' | 'compact' | 'standard' | 'balanced' | 'comfort' | 'large';
export type PosterCorners = 'sharp' | 'subtle' | 'classic' | 'rounded' | 'pill';
import type { HomeRowSetting } from './home-library';
export type { HomeRowSetting };
export type Appearance = {
  theme: AppearanceTheme; amoled: boolean;
  posterWidth: PosterWidth; posterCorners: PosterCorners; landscapePosters: boolean; posterLabels: boolean; catalogUnderline: boolean;
  showHero: boolean; heroSources: string[];
  showContinueWatching: boolean; continueWatchingStyle: 'card' | 'wide' | 'poster';
  rows: HomeRowSetting[];
  detailsBackground: 'normal' | 'cinematic';
};

export const defaultAppearance: Appearance = {
  theme: 'white', amoled: false,
  posterWidth: 'standard', posterCorners: 'classic', landscapePosters: false, posterLabels: true, catalogUnderline: true,
  showHero: true, heroSources: [],
  showContinueWatching: true, continueWatchingStyle: 'card',
  rows: [],
  detailsBackground: 'cinematic',
};

/** Accent and the text colour that stays readable on it. */
export const themes: Record<AppearanceTheme, { label: string; accent: string; onAccent: string }> = {
  white: { label: 'White', accent: '#f2f2f2', onAccent: '#111113' },
  crimson: { label: 'Crimson', accent: '#e5384f', onAccent: '#ffffff' },
  ocean: { label: 'Ocean', accent: '#2f8cff', onAccent: '#ffffff' },
  violet: { label: 'Violet', accent: '#8b5cf6', onAccent: '#ffffff' },
  emerald: { label: 'Emerald', accent: '#18b77e', onAccent: '#06130e' },
  amber: { label: 'Amber', accent: '#f5a524', onAccent: '#1a1204' },
  rose: { label: 'Rose', accent: '#f0508f', onAccent: '#ffffff' },
  ember: { label: 'Ember', accent: '#f56545', onAccent: '#ffffff' },
};
export const posterWidthPresets: Record<PosterWidth, { label: string; px: number }> = {
  dense: { label: 'Dense', px: 112 }, compact: { label: 'Compact', px: 132 }, standard: { label: 'Standard', px: 152 },
  balanced: { label: 'Balanced', px: 172 }, comfort: { label: 'Comfort', px: 196 }, large: { label: 'Large', px: 224 },
};
export const posterCornerPresets: Record<PosterCorners, { label: string; px: number }> = {
  sharp: { label: 'Sharp', px: 0 }, subtle: { label: 'Subtle', px: 4 }, classic: { label: 'Classic', px: 10 }, rounded: { label: 'Rounded', px: 16 }, pill: { label: 'Pill', px: 26 },
};

export const withAppearanceDefaults = (value?: Partial<Appearance> | null): Appearance => ({ ...defaultAppearance, ...value });

/** Apply the profile's look as CSS variables and data attributes on the root element. */
export function applyAppearance(value: Appearance, root: HTMLElement = document.documentElement) {
  const theme = themes[value.theme] || themes.white;
  const width = posterWidthPresets[value.posterWidth] || posterWidthPresets.standard;
  root.style.setProperty('--accent', theme.accent);
  root.style.setProperty('--on-accent', theme.onAccent);
  root.style.setProperty('--poster-width', `${width.px}px`);
  root.style.setProperty('--landscape-width', `${Math.round(width.px * 1.75)}px`);
  root.style.setProperty('--poster-radius', `${(posterCornerPresets[value.posterCorners] || posterCornerPresets.classic).px}px`);
  if (value.amoled) { root.style.setProperty('--bg', '#000000'); root.style.setProperty('--surface', '#0b0b0c'); root.style.setProperty('--raised', '#151517'); }
  else for (const name of ['--bg', '--surface', '--raised']) root.style.removeProperty(name);
  root.dataset.theme = value.theme;
  root.dataset.amoled = String(value.amoled);
  root.dataset.posterLabels = String(value.posterLabels);
  root.dataset.posterShape = value.landscapePosters ? 'landscape' : 'portrait';
  root.dataset.catalogUnderline = String(value.catalogUnderline);
  root.dataset.detailsBackground = value.detailsBackground;
}

export { arrangeRows, catalogKey } from './home-library';


const cacheKey = (identity: string) => `tesplay:appearance:v1:${identity}`;
function cached(identity: string): Appearance | null {
  try { const raw = localStorage.getItem(cacheKey(identity)); return raw ? withAppearanceDefaults(JSON.parse(raw)) : null; } catch { return null; }
}
function remember(identity: string, value: Appearance) {
  try { localStorage.setItem(cacheKey(identity), JSON.stringify(value)); } catch { /* Optional: the server copy is authoritative. */ }
}

export type AppearanceState = { appearance: Appearance; ready: boolean; error: string; update: (change: Partial<Appearance>) => Promise<void> };
export const AppearanceContext = createContext<AppearanceState>({ appearance: defaultAppearance, ready: false, error: '', update: async () => {} });
export const useAppearance = () => useContext(AppearanceContext);

/** Loads the selected profile's appearance; the last copy in this browser applies first to avoid a flash. */
export function useProfileAppearance(identity: string | null): AppearanceState {
  const [appearance, setAppearance] = useState<Appearance>(() => (identity && cached(identity)) || defaultAppearance);
  const [ready, setReady] = useState(false), [error, setError] = useState('');
  const current = useRef(identity); current.current = identity;
  const latest = useRef(appearance); latest.current = appearance;
  useEffect(() => { applyAppearance(appearance); }, [appearance]);
  useEffect(() => {
    setReady(false); setError('');
    if (!identity) { setAppearance(defaultAppearance); return; }
    const local = cached(identity); if (local) setAppearance(local);
    const controller = new AbortController();
    void api<Appearance>('/appearance', undefined, undefined, controller.signal)
      .then(value => { if (controller.signal.aborted) return; const full = withAppearanceDefaults(value); setAppearance(full); remember(identity, full); setReady(true); })
      .catch(reason => { if (!controller.signal.aborted) setError(errorMessage(reason)); });
    return () => controller.abort();
  }, [identity]);
  const update = useCallback(async (change: Partial<Appearance>) => {
    const requested = current.current, previous = latest.current;
    if (!requested) return;
    setAppearance({ ...previous, ...change }); setError('');
    try {
      const saved = withAppearanceDefaults(await api<Appearance>('/appearance', change, 'PATCH'));
      if (current.current === requested) { setAppearance(saved); remember(requested, saved); setReady(true); }
    } catch (reason) {
      if (current.current === requested) { setAppearance(previous); setError(errorMessage(reason)); }
    }
  }, []);
  return { appearance, ready, error, update };
}
