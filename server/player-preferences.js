import { httpError } from './security.js';

/** Profile playback settings. The first four fields have their own columns; the rest are stored as JSON. */
export const defaultSubtitleStyle = Object.freeze({
  size: 100,
  textColor: '#ffffff',
  backgroundOpacity: 0,
  outline: true,
  bold: false,
  bottomOffset: 8,
});

export const defaultPlayerPreferences = Object.freeze({
  audioLanguage: null,
  subtitleLanguage: null,
  subtitlesEnabled: false,
  qualityId: 'auto',
  secondaryAudioLanguage: null,
  secondarySubtitleLanguage: null,
  subtitleStyle: defaultSubtitleStyle,
  resizeMode: 'fit',
  holdToSpeed: true,
  holdToSpeedRate: 2,
  doubleTapSeek: 10,
  showLoadingOverlay: true,
  streamAutoPlay: 'manual',
  streamAutoPlayRegex: '',
  nextEpisodeMode: 'percent',
  nextEpisodePercent: 95,
  nextEpisodeMinutes: 2,
});

export const columnPlayerFields = ['audioLanguage', 'subtitleLanguage', 'subtitlesEnabled', 'qualityId'];
export const extendedPlayerFields = Object.keys(defaultPlayerPreferences).filter(key => !columnPlayerFields.includes(key));

const validLanguage = language => language === null || typeof language === 'string' && language.length <= 35 && /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/.test(language);
const number = (value, min, max) => typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
const oneOf = (value, choices) => choices.includes(value);

function validRegex(value) {
  if (typeof value !== 'string' || value.length > 200) return false;
  try { new RegExp(value, 'i'); return true; } catch { return false; }
}

function validSubtitleStyle(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const keys = Object.keys(defaultSubtitleStyle);
  if (Object.keys(value).some(key => !keys.includes(key))) return false;
  const style = { ...defaultSubtitleStyle, ...value };
  return number(style.size, 50, 200) && typeof style.textColor === 'string' && /^#[0-9a-f]{6}$/i.test(style.textColor)
    && number(style.backgroundOpacity, 0, 100) && typeof style.outline === 'boolean' && typeof style.bold === 'boolean'
    && number(style.bottomOffset, 0, 30);
}

export function validatePlayerPreferences(value, previous = defaultPlayerPreferences) {
  const fields = Object.keys(defaultPlayerPreferences);
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.keys(value).length || Object.keys(value).some(key => !fields.includes(key)))
    throw httpError(400, 'Choose valid playback defaults.');
  const result = { ...defaultPlayerPreferences, ...previous, ...value };
  // A style change names only the properties it changes.
  if (value.subtitleStyle && typeof value.subtitleStyle === 'object' && !Array.isArray(value.subtitleStyle))
    result.subtitleStyle = { ...defaultSubtitleStyle, ...previous.subtitleStyle, ...value.subtitleStyle };
  if (!validLanguage(result.audioLanguage) || !validLanguage(result.subtitleLanguage) || typeof result.subtitlesEnabled !== 'boolean' || !['auto', '1080p', '720p', '480p'].includes(result.qualityId))
    throw httpError(400, 'Choose valid audio, subtitle and quality defaults.');
  if (!validLanguage(result.secondaryAudioLanguage) || !validLanguage(result.secondarySubtitleLanguage))
    throw httpError(400, 'Choose valid fallback languages.');
  if (!validSubtitleStyle(result.subtitleStyle))
    throw httpError(400, 'Choose a valid subtitle style.');
  result.subtitleStyle = { ...defaultSubtitleStyle, ...result.subtitleStyle };
  if (!oneOf(result.resizeMode, ['fit', 'fill']) || typeof result.holdToSpeed !== 'boolean' || !oneOf(result.holdToSpeedRate, [1.5, 2, 2.5, 3])
    || !oneOf(result.doubleTapSeek, [5, 10, 15, 30]) || typeof result.showLoadingOverlay !== 'boolean')
    throw httpError(400, 'Choose valid player controls.');
  if (!oneOf(result.streamAutoPlay, ['manual', 'first', 'regex']) || !validRegex(result.streamAutoPlayRegex))
    throw httpError(400, 'Choose a valid source autoplay rule.');
  if (!oneOf(result.nextEpisodeMode, ['percent', 'minutes']) || !number(result.nextEpisodePercent, 50, 100) || !number(result.nextEpisodeMinutes, 0, 15))
    throw httpError(400, 'Choose when the next episode should appear.');
  return result;
}

/** Saved JSON can predate newer fields or contain values a later version no longer accepts. */
export function readExtendedPlayerPreferences(json) {
  let saved = {};
  try { saved = JSON.parse(json || '{}') || {}; } catch { saved = {}; }
  const result = {};
  for (const key of extendedPlayerFields) {
    if (!(key in saved)) { result[key] = defaultPlayerPreferences[key]; continue; }
    try {
      validatePlayerPreferences({ [key]: saved[key] });
      result[key] = key === 'subtitleStyle' ? { ...defaultSubtitleStyle, ...saved[key] } : saved[key];
    } catch { result[key] = defaultPlayerPreferences[key]; }
  }
  return result;
}
