import type { PlayerPreferences } from './types';
import type { EmbeddedSubtitleTrack } from './matroska-subtitles';

export type SubtitleMatch = 'file' | 'release' | 'similar';
export type SubtitleChoice = {
  key: string;
  origin: 'built-in' | 'addon' | 'pasted';
  engineId?: string;
  embeddedNumber?: number;
  language: string | null;
  languageKey: string;
  title: string;
  badge: string;
  notes: string[];
  match?: SubtitleMatch;
  forced: boolean;
  hearingImpaired: boolean;
  default: boolean;
};
export type LanguageGroup = { key: string; name: string; choices: SubtitleChoice[] };
type EngineTrack = { id: string; label: string; language: string | null; default: boolean; forced: boolean; origin: string };
export type AddonDetails = { source?: string; name?: string; match?: SubtitleMatch };

// OpenSubtitles uses a few codes outside ISO 639 for regional variants.
const aliases: Record<string, string> = { pob: 'pt-BR', pom: 'pt-MZ', spl: 'es-419', spn: 'es-ES', zht: 'zh-Hant', zhs: 'zh-Hans', ze: 'zh', zhe: 'zh' };
const names = new Intl.DisplayNames(['en'], { type: 'language' });

/** Canonical tag ("pt-BR"), or '' when the code is missing or unreadable. */
export function canonicalLanguage(code?: string | null) {
  const raw = code?.trim() || '';
  if (!raw || /^(und|unk|mul|zxx|xx)$/i.test(raw)) return '';
  const value = aliases[raw.toLowerCase()] || raw;
  try { return Intl.getCanonicalLocales(value)[0] || ''; } catch { return ''; }
}
/** Base language used to group tracks ("pt" for "pt-BR"). */
export const languageKey = (code?: string | null) => canonicalLanguage(code).split('-')[0].toLowerCase();
export function languageName(code?: string | null) {
  const tag = canonicalLanguage(code);
  if (!tag) return 'Unknown language';
  try { const name = names.of(tag); return name && name !== tag ? name : code || tag; } catch { return code || tag; }
}

const matchNotes: Record<SubtitleMatch, string> = { file: 'Matches this file', release: 'Same release', similar: 'Similar release' };

export function subtitleChoices({ engineTracks, addonDetails, embedded, pasted }: {
  engineTracks: EngineTrack[]; addonDetails: Map<string, AddonDetails>; embedded: EmbeddedSubtitleTrack[]; pasted: boolean;
}): SubtitleChoice[] {
  const builtIn = embedded.map<SubtitleChoice>(track => {
    const notes = [track.forced ? 'Forced' : '', track.hearingImpaired ? 'SDH' : '', track.codec === 'ass' ? 'Styled (ASS)' : ''].filter(Boolean);
    const language = languageName(track.language);
    const variant = canonicalLanguage(track.language).includes('-') ? language : '';
    return {
      key: track.id, origin: 'built-in', embeddedNumber: track.number, language: track.language, languageKey: languageKey(track.language),
      title: track.name && track.name.toLowerCase() !== language.toLowerCase() ? `${variant || language} · ${track.name}` : variant || language,
      badge: 'Built-in', notes, forced: track.forced, hearingImpaired: track.hearingImpaired, default: track.default,
    };
  });
  const fromEngine = engineTracks.map<SubtitleChoice>(track => {
    const details = addonDetails.get(track.id) || {};
    const hearingImpaired = /\b(sdh|cc|hi)\b/i.test(details.name || '');
    return {
      key: `engine:${track.id}`, origin: 'addon', engineId: track.id, language: track.language, languageKey: languageKey(track.language),
      // The label already numbers repeated languages; the release name is the useful detail.
      title: details.name || track.label.replace(/ · .*$/, ''),
      badge: details.source || (track.origin === 'hls-rendition' ? 'Stream' : 'Addon'),
      notes: [details.match ? matchNotes[details.match] : '', hearingImpaired ? 'SDH' : ''].filter(Boolean),
      match: details.match, forced: track.forced, hearingImpaired, default: track.default,
    };
  });
  const own: SubtitleChoice[] = pasted ? [{ key: 'pasted', origin: 'pasted', language: null, languageKey: '', title: 'Your subtitles', badge: 'Pasted', notes: [], forced: false, hearingImpaired: false, default: false }] : [];
  return [...builtIn, ...fromEngine, ...own];
}

/** Languages with their tracks; the profile's languages first, then alphabetical, unknown last. */
export function languageGroups(choices: SubtitleChoice[], preferences?: Pick<PlayerPreferences, 'subtitleLanguage' | 'secondarySubtitleLanguage'> | null): LanguageGroup[] {
  const groups = new Map<string, LanguageGroup>();
  for (const choice of choices) {
    let group = groups.get(choice.languageKey);
    if (!group) { group = { key: choice.languageKey, name: choice.languageKey ? languageName(choice.languageKey) : 'Other', choices: [] }; groups.set(choice.languageKey, group); }
    group.choices.push(choice);
  }
  const preferred = [preferences?.subtitleLanguage, preferences?.secondarySubtitleLanguage].map(languageKey).filter(Boolean);
  const order = (group: LanguageGroup) => { const index = preferred.indexOf(group.key); return index >= 0 ? index : group.key ? preferred.length : preferred.length + 1; };
  return [...groups.values()].sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name));
}

/** How likely a track is to be complete and timed to this file. */
function rank(choice: SubtitleChoice) {
  if (choice.origin === 'built-in') return choice.hearingImpaired ? 80 : choice.default ? 100 : 90;
  return choice.match === 'file' ? 70 : choice.match === 'release' ? 60 : choice.match === 'similar' ? 50 : 40;
}
const best = (choices: SubtitleChoice[]) => choices.map((choice, index) => ({ choice, index }))
  .sort((a, b) => rank(b.choice) - rank(a.choice) || a.index - b.index)[0]?.choice;

/**
 * The track to turn on when a title starts. Built-in tracks come first because
 * they are always timed to the file; then addon files matched to this release.
 * Forced tracks only translate signs and foreign lines, so they are never the default.
 */
export function automaticSubtitle(choices: SubtitleChoice[], preferences: Pick<PlayerPreferences, 'subtitlesEnabled' | 'subtitleLanguage' | 'secondarySubtitleLanguage'>) {
  if (!preferences.subtitlesEnabled) return undefined;
  const usable = choices.filter(choice => choice.origin !== 'pasted' && !choice.forced);
  if (!preferences.subtitleLanguage) {
    const builtIn = usable.filter(choice => choice.origin === 'built-in');
    return builtIn.find(choice => choice.default) || best(builtIn) || usable.find(choice => choice.default) || usable[0];
  }
  for (const language of [preferences.subtitleLanguage, preferences.secondarySubtitleLanguage]) {
    const key = languageKey(language);
    const found = key ? best(usable.filter(choice => choice.languageKey === key)) : undefined;
    if (found) return found;
  }
  return undefined;
}
