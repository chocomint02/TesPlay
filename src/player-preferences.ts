import type { PlaybackOptions, PlaybackSettings, PlayerPreferences, SubtitleStyle } from './types';

export const defaultSubtitleStyle: SubtitleStyle = { size: 100, textColor: '#ffffff', backgroundOpacity: 0, outline: true, bold: false, bottomOffset: 8 };
export const defaultPlayerPreferences: PlayerPreferences = {
  audioLanguage: null, subtitleLanguage: null, subtitlesEnabled: false, qualityId: 'auto',
  secondaryAudioLanguage: null, secondarySubtitleLanguage: null, subtitleStyle: defaultSubtitleStyle,
  resizeMode: 'fit', holdToSpeed: true, holdToSpeedRate: 2, doubleTapSeek: 10, showLoadingOverlay: true,
  streamAutoPlay: 'manual', streamAutoPlayRegex: '', nextEpisodeMode: 'percent', nextEpisodePercent: 95, nextEpisodeMinutes: 2,
};
/** Older servers and saved snapshots can omit newer fields. */
export const withPlayerDefaults = (value?: Partial<PlayerPreferences> | null): Required<PlayerPreferences> => ({
  ...defaultPlayerPreferences, ...value,
  subtitleStyle: { ...defaultSubtitleStyle, ...value?.subtitleStyle },
} as Required<PlayerPreferences>);
export const playbackLanguages = [['en', 'English'], ['nl', 'Dutch'], ['de', 'German'], ['fr', 'French'], ['es', 'Spanish'], ['it', 'Italian'], ['pt', 'Portuguese'], ['tr', 'Turkish'], ['pl', 'Polish'], ['ar', 'Arabic']] as const;
export const playbackQualities = [['auto', 'Auto / original'], ['1080p', '1080p'], ['720p', '720p'], ['480p', '480p']] as const;

export function normalizeLanguage(value?: string | null) {
  const code = value?.toLowerCase().split('-')[0] || '';
  return ({ eng: 'en', nld: 'nl', dut: 'nl', deu: 'de', ger: 'de', fra: 'fr', fre: 'fr', spa: 'es', ita: 'it', por: 'pt', tur: 'tr', pol: 'pl', ara: 'ar' } as Record<string, string>)[code] || code;
}

type LanguageChoice = { id: string; language?: string | null; selected?: boolean; default?: boolean };
export function preferredLanguageTrack<T extends LanguageChoice>(tracks: T[], language: string | null) {
  if (!language) return undefined;
  const matches = tracks.filter(track => normalizeLanguage(track.language) === normalizeLanguage(language));
  return matches.find(track => track.selected || track.default) || matches[0];
}

export function preferredAudioTrack<T extends LanguageChoice>(tracks: T[], preferences?: PlayerPreferences | null) {
  return preferredLanguageTrack(tracks, preferences?.audioLanguage || null) || preferredLanguageTrack(tracks, preferences?.secondaryAudioLanguage || null);
}

export function preferredSubtitleTrack<T extends LanguageChoice>(tracks: T[], preferences: PlayerPreferences) {
  if (!preferences.subtitlesEnabled) return undefined;
  if (!preferences.subtitleLanguage) return tracks.find(track => track.default) || tracks[0];
  return preferredLanguageTrack(tracks, preferences.subtitleLanguage) || preferredLanguageTrack(tracks, preferences.secondarySubtitleLanguage || null);
}

/** The first source whose label matches the saved pattern, or the first source for "first". */
export function autoPlaySource<T extends { id: string; label?: string; addon?: string; description?: string; unavailable?: boolean }>(sources: T[], preferences: PlayerPreferences): T | undefined {
  const playable = sources.filter(source => !source.unavailable);
  if (preferences.streamAutoPlay === 'first') return playable[0];
  if (preferences.streamAutoPlay !== 'regex' || !preferences.streamAutoPlayRegex) return undefined;
  let pattern: RegExp;
  try { pattern = new RegExp(preferences.streamAutoPlayRegex, 'i'); } catch { return undefined; }
  return playable.find(source => pattern.test([source.addon, source.label, source.description].filter(Boolean).join(' ')));
}

/** Seconds before the end at which the next-episode card appears. */
export function nextEpisodeLeadSeconds(duration: number, preferences: PlayerPreferences) {
  if (!(duration > 0)) return 0;
  const value = preferences.nextEpisodeMode === 'minutes' ? (preferences.nextEpisodeMinutes ?? 2) * 60 : duration * (100 - (preferences.nextEpisodePercent ?? 95)) / 100;
  return Math.max(0, Math.min(duration, value));
}

export function preferredQuality(choices: { id: string; label?: string | null; height?: number | null }[], preferred: PlayerPreferences['qualityId']) {
  if (preferred === 'auto') return 'auto';
  const exact = choices.find(choice => choice.id === preferred);
  if (exact) return exact.id;
  const target = Number.parseInt(preferred, 10);
  const heights = choices.filter(choice => choice.id !== 'auto').map(choice => ({ id: choice.id, height: choice.height || Number(/(\d{3,4})p/i.exec(choice.label || '')?.[1]) || 0 })).filter(choice => choice.height > 0).sort((a, b) => b.height - a.height);
  return heights.find(choice => choice.height <= target)?.id || heights.at(-1)?.id || 'auto';
}

export function defaultPlaybackSettings(options: PlaybackOptions, preferences: PlayerPreferences): PlaybackSettings {
  return {
    audioTrackId: preferredAudioTrack(options.audio, preferences)?.id || 'default',
    subtitleTrackId: preferredSubtitleTrack(options.subtitles, preferences)?.id || 'off',
    qualityId: preferredQuality(options.qualities, preferences.qualityId),
  };
}
