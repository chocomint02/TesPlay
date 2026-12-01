import { httpError } from './security.js';

/** Profile appearance: theme, poster cards, Home layout and catalog rows. */
export const appearanceThemes = ['white', 'crimson', 'ocean', 'violet', 'emerald', 'amber', 'rose', 'ember'];
export const posterWidths = ['dense', 'compact', 'standard', 'balanced', 'comfort', 'large'];
export const posterCorners = ['sharp', 'subtle', 'classic', 'rounded', 'pill'];

export const defaultAppearance = Object.freeze({
  theme: 'white',
  amoled: false,
  posterWidth: 'standard',
  posterCorners: 'classic',
  landscapePosters: false,
  posterLabels: true,
  catalogUnderline: true,
  showHero: true,
  heroSources: [],
  showContinueWatching: true,
  continueWatchingStyle: 'card',
  rows: [],
  detailsBackground: 'cinematic',
});

const MAX_ROWS = 100;
const rowKey = /^[A-Za-z0-9._:~-]{1,300}$/;
const oneOf = (value, choices) => choices.includes(value);

function validRows(rows) {
  if (!Array.isArray(rows) || rows.length > MAX_ROWS) return false;
  const seen = new Set();
  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return false;
    if (Object.keys(row).some(key => !['key', 'hidden', 'title'].includes(key))) return false;
    if (typeof row.key !== 'string' || !rowKey.test(row.key) || seen.has(row.key)) return false;
    if (row.hidden !== undefined && typeof row.hidden !== 'boolean') return false;
    if (row.title !== undefined && (typeof row.title !== 'string' || row.title.length > 80 || /[\u0000-\u001f]/.test(row.title))) return false;
    seen.add(row.key);
  }
  return true;
}

export function validateAppearance(value, previous = defaultAppearance) {
  const fields = Object.keys(defaultAppearance);
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.keys(value).length || Object.keys(value).some(key => !fields.includes(key)))
    throw httpError(400, 'Choose valid appearance settings.');
  const result = { ...defaultAppearance, ...previous, ...value };
  if (!oneOf(result.theme, appearanceThemes) || typeof result.amoled !== 'boolean')
    throw httpError(400, 'Choose a valid theme.');
  if (!oneOf(result.posterWidth, posterWidths) || !oneOf(result.posterCorners, posterCorners)
    || typeof result.landscapePosters !== 'boolean' || typeof result.posterLabels !== 'boolean' || typeof result.catalogUnderline !== 'boolean')
    throw httpError(400, 'Choose a valid poster style.');
  if (typeof result.showHero !== 'boolean' || typeof result.showContinueWatching !== 'boolean'
    || !oneOf(result.continueWatchingStyle, ['card', 'wide', 'poster']) || !oneOf(result.detailsBackground, ['normal', 'cinematic']))
    throw httpError(400, 'Choose a valid Home layout.');
  if (!Array.isArray(result.heroSources) || result.heroSources.length > MAX_ROWS || result.heroSources.some(key => typeof key !== 'string' || !rowKey.test(key)) || new Set(result.heroSources).size !== result.heroSources.length)
    throw httpError(400, 'Choose valid hero catalogs.');
  if (!validRows(result.rows))
    throw httpError(400, 'Choose valid Home rows.');
  result.rows = result.rows.map(row => ({ key: row.key, ...(row.hidden ? { hidden: true } : {}), ...(row.title?.trim() ? { title: row.title.trim() } : {}) }));
  return result;
}

/** Saved JSON from another version falls back field by field. */
export function readAppearance(json) {
  let saved = {};
  try { saved = JSON.parse(json || '{}') || {}; } catch { saved = {}; }
  const result = {};
  for (const key of Object.keys(defaultAppearance)) {
    if (!(key in saved)) { result[key] = defaultAppearance[key]; continue; }
    try { result[key] = validateAppearance({ [key]: saved[key] })[key]; } catch { result[key] = defaultAppearance[key]; }
  }
  return result;
}
