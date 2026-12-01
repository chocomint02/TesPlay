import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowRight, Captions, Clock, Gauge, Languages, ListVideo, Play } from 'lucide-react';
import { api, errorMessage } from './api';
import type { PlayerPreferences, Preferences, SubtitleStyle } from './types';
import { autoPlaySource, normalizeLanguage, playbackLanguages, playbackQualities, withPlayerDefaults } from './player-preferences';
import { subtitleStyleVariables } from './subtitle-style';
import ChoicePicker, { type Choice } from './ChoicePicker';
import './player-settings.css';

type Full = Required<PlayerPreferences>;
const colors = [['#ffffff', 'White'], ['#ffd400', 'Yellow'], ['#7ee0ff', 'Cyan'], ['#a6ff8f', 'Green'], ['#ff9ad5', 'Pink']] as const;

function Switch({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled?: boolean; onChange: (value: boolean) => void }) {
  return <button type="button" className="dashboard-switch" role="switch" aria-label={label} aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)}><span className="dashboard-switch-track" aria-hidden="true"><span /></span></button>;
}

function Segmented<T extends string | number>({ label, value, choices, disabled, onChange }: { label: string; value: T; choices: readonly (readonly [T, string])[]; disabled?: boolean; onChange: (value: T) => void }) {
  return <div className="player-segmented" role="radiogroup" aria-label={label}>{choices.map(([id, text]) => <button type="button" role="radio" key={String(id)} aria-checked={value === id} disabled={disabled} onClick={() => onChange(id)}>{text}</button>)}</div>;
}

function Row({ title, help, children }: { title: string; help?: string; children: ReactNode }) {
  return <div className="dashboard-setting"><span><strong>{title}</strong>{help && <small>{help}</small>}</span>{children}</div>;
}

const nativeNames: Record<string, string> = { en: 'English', nl: 'Nederlands', de: 'Deutsch', fr: 'Français', es: 'Español', it: 'Italiano', pt: 'Português', tr: 'Türkçe', pl: 'Polski', ar: 'العربية' };
const qualityHelp: Record<string, string> = {
  auto: 'Plays the source as it is, at its original resolution.',
  '1080p': 'Full HD. Sharp on large screens; uses the most data.',
  '720p': 'HD. A good balance of picture and data.',
  '480p': 'Standard definition. Best for slow or metered connections.',
};

function LanguagePicker({ label, value, disabled, automatic, automaticHelp, onChange }: { label: string; value: string | null; disabled: boolean; automatic: string; automaticHelp: string; onChange: (value: string | null) => void }) {
  const normalized = normalizeLanguage(value);
  const choices: Choice[] = [
    { id: '', label: automatic, description: automaticHelp },
    ...playbackLanguages.map(([code, name]) => ({ id: code, label: name, description: nativeNames[code] !== name ? nativeNames[code] : undefined })),
    ...(normalized && !playbackLanguages.some(([code]) => code === normalized) ? [{ id: normalized, label: value || normalized }] : []),
  ];
  return <ChoicePicker label={label} value={normalized} choices={choices} disabled={disabled} onChange={id => onChange(id || null)} />;
}

/** Player settings for the selected profile, grouped like the player itself. */
export default function PlayerSettingsPanel({ identity, profileName, preferences, preferencesBusy, preferencesReady, onAutoplay, onReloadPreferences, onHistory }: {
  identity: string; profileName: string;
  preferences: Preferences; preferencesBusy: boolean; preferencesReady: boolean;
  onAutoplay: (value: boolean) => Promise<void>; onReloadPreferences: () => Promise<void>; onHistory: () => void;
}) {
  const [value, setValue] = useState<Full | null>(null), [busy, setBusy] = useState(true), [error, setError] = useState('');
  const [pattern, setPattern] = useState(''), [patternError, setPatternError] = useState('');
  const current = useRef(identity); current.current = identity;
  useEffect(() => {
    const controller = new AbortController();
    setBusy(true); setValue(null); setError('');
    void api<PlayerPreferences>('/player/preferences', undefined, undefined, controller.signal)
      .then(saved => { if (!controller.signal.aborted) { const full = withPlayerDefaults(saved); setValue(full); setPattern(full.streamAutoPlayRegex); } })
      .catch(e => { if (!controller.signal.aborted) setError(errorMessage(e)); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [identity]);
  async function save(change: Partial<PlayerPreferences>) {
    if (!value) return;
    const requested = identity;
    // Show the change immediately; the saved response replaces it.
    setValue({ ...value, ...change, subtitleStyle: { ...value.subtitleStyle, ...change.subtitleStyle } } as Full);
    setError('');
    try {
      const saved = withPlayerDefaults(await api<PlayerPreferences>('/player/preferences', change, 'PATCH'));
      if (current.current === requested) setValue(saved);
    } catch (e) {
      if (current.current === requested) { setError(errorMessage(e)); setValue(value); }
    }
  }
  const style = (change: Partial<SubtitleStyle>) => void save({ subtitleStyle: change as SubtitleStyle });
  function savePattern() {
    if (!value || pattern === value.streamAutoPlayRegex) return;
    try { new RegExp(pattern, 'i'); } catch { setPatternError('This pattern is not valid. Check brackets and special characters.'); return; }
    setPatternError('');
    void save({ streamAutoPlayRegex: pattern });
  }
  const off = busy || !value;
  const v = value || withPlayerDefaults(null);
  const example = [{ id: 'a', addon: 'Torrentio', label: '4K HDR', description: '2160p · 18 GB' }, { id: 'b', addon: 'Torrentio', label: '1080p', description: 'WEB-DL · 3 GB' }];
  const matched = v.streamAutoPlay === 'regex' && pattern ? autoPlaySource(example, { ...v, streamAutoPlayRegex: pattern }) : undefined;

  return <div className="player-settings">
    <article className="settings-card dashboard-panel"><div className="dashboard-panel-heading"><Play size={21} /><div><h2>Playback</h2><p>How the player behaves for {profileName}.</p></div></div>
      <Row title="Play the next episode" help="Continue automatically when an episode ends.">
        <Switch label="Play next episode automatically" checked={preferences.autoPlayNext} disabled={preferencesBusy || !preferencesReady} onChange={value => void onAutoplay(value)} />
      </Row>
      {!preferencesReady && !preferencesBusy && <button className="button ghost small" onClick={() => void onReloadPreferences()}>Retry account preferences</button>}
      <Row title="Show the next episode" help={v.nextEpisodeMode === 'percent' ? `When ${v.nextEpisodePercent}% of the episode has played.` : `${v.nextEpisodeMinutes} minute${v.nextEpisodeMinutes === 1 ? '' : 's'} before the end.`}>
        <div className="player-setting-stack">
          <Segmented label="Show the next episode by" value={v.nextEpisodeMode} disabled={off} choices={[['percent', 'Percent'], ['minutes', 'Minutes']] as const} onChange={nextEpisodeMode => void save({ nextEpisodeMode })} />
          {v.nextEpisodeMode === 'percent'
            ? <ChoicePicker label="Percent watched" disabled={off} value={String(v.nextEpisodePercent)} onChange={id => void save({ nextEpisodePercent: Number(id) })}
                choices={[80, 85, 90, 95, 97, 99].map(n => ({ id: String(n), label: `${n}% watched`, description: n >= 97 ? 'Right as the credits start.' : n >= 90 ? 'Around the end credits.' : 'Before the episode wraps up.' }))} />
            : <ChoicePicker label="Minutes before the end" disabled={off} value={String(v.nextEpisodeMinutes)} onChange={id => void save({ nextEpisodeMinutes: Number(id) })}
                choices={[0.5, 1, 2, 3, 5, 10].map(n => ({ id: String(n), label: n < 1 ? '30 seconds before the end' : `${n} minute${n === 1 ? '' : 's'} before the end`, description: n <= 1 ? 'Good for shows with short credits.' : n >= 5 ? 'Good for shows with long credits or recaps.' : undefined }))} />}
        </div>
      </Row>
      <Row title="Loading screen" help="Show the title's artwork while a stream starts.">
        <Switch label="Show loading screen" checked={v.showLoadingOverlay} disabled={off} onChange={showLoadingOverlay => void save({ showLoadingOverlay })} />
      </Row>
      <Row title="Picture size" help="Fit shows the whole picture. Fill crops it to cover the screen.">
        <Segmented label="Picture size" value={v.resizeMode} disabled={off} choices={[['fit', 'Fit'], ['fill', 'Fill']] as const} onChange={resizeMode => void save({ resizeMode })} />
      </Row>
      <Row title="Playback quality" help="Uses the nearest available quality.">
        <ChoicePicker label="Preferred playback quality" disabled={off} value={v.qualityId} onChange={id => void save({ qualityId: id as PlayerPreferences['qualityId'] })}
          choices={playbackQualities.map(([id, label]) => ({ id, label, description: qualityHelp[id] }))} />
      </Row>
    </article>

    <article className="settings-card dashboard-panel"><div className="dashboard-panel-heading"><Gauge size={21} /><div><h2>Controls</h2><p>Gestures on the picture.</p></div></div>
      <Row title="Double-tap to skip" help="Double-tap the left or right side of the picture.">
        <Segmented label="Double-tap skip amount" value={v.doubleTapSeek} disabled={off} choices={[[5, '5s'], [10, '10s'], [15, '15s'], [30, '30s']] as const} onChange={doubleTapSeek => void save({ doubleTapSeek })} />
      </Row>
      <Row title="Hold to speed up" help="Press and hold the picture to play faster until you let go.">
        <Switch label="Hold to speed up" checked={v.holdToSpeed} disabled={off} onChange={holdToSpeed => void save({ holdToSpeed })} />
      </Row>
      {v.holdToSpeed && <Row title="Hold speed">
        <Segmented label="Hold speed" value={v.holdToSpeedRate} disabled={off} choices={[[1.5, '1.5×'], [2, '2×'], [2.5, '2.5×'], [3, '3×']] as const} onChange={holdToSpeedRate => void save({ holdToSpeedRate })} />
      </Row>}
    </article>

    <article className="settings-card dashboard-panel"><div className="dashboard-panel-heading"><Languages size={21} /><div><h2>Audio and subtitles</h2><p>Chosen automatically when a title offers them. The fallback is used when the first choice is missing.</p></div></div>
      <Row title="Audio language"><LanguagePicker label="Preferred audio language" automatic="Automatic" automaticHelp="Use the track the title marks as its default." value={v.audioLanguage} disabled={off} onChange={audioLanguage => void save({ audioLanguage })} /></Row>
      <Row title="Fallback audio language"><LanguagePicker label="Fallback audio language" automatic="None" automaticHelp="Don't try another language." value={v.secondaryAudioLanguage} disabled={off} onChange={secondaryAudioLanguage => void save({ secondaryAudioLanguage })} /></Row>
      <Row title="Subtitles by default" help="Turn subtitles on when a title starts.">
        <Switch label="Subtitles by default" checked={v.subtitlesEnabled} disabled={off} onChange={subtitlesEnabled => void save({ subtitlesEnabled })} />
      </Row>
      <Row title="Subtitle language"><LanguagePicker label="Preferred subtitle language" automatic="Automatic" automaticHelp="Use the subtitle the title marks as its default." value={v.subtitleLanguage} disabled={off} onChange={subtitleLanguage => void save({ subtitleLanguage })} /></Row>
      <Row title="Fallback subtitle language"><LanguagePicker label="Fallback subtitle language" automatic="None" automaticHelp="Don't try another language." value={v.secondarySubtitleLanguage} disabled={off} onChange={secondarySubtitleLanguage => void save({ secondarySubtitleLanguage })} /></Row>
    </article>

    <article className="settings-card dashboard-panel"><div className="dashboard-panel-heading"><Captions size={21} /><div><h2>Subtitle style</h2><p>Applies to every subtitle track, including subtitles you paste.</p></div></div>
      <div className="subtitle-preview" aria-hidden="true" style={subtitleStyleVariables(v.subtitleStyle)}><div className="subtitle-preview-picture" /><div className="tesplayer-captions styled-captions"><span>Where are we going tonight?</span></div></div>
      <Row title="Size" help={`${v.subtitleStyle.size}%`}>
        <input className="player-range" type="range" aria-label="Subtitle size" min={50} max={200} step={10} disabled={off} value={v.subtitleStyle.size} onChange={e => style({ size: Number(e.target.value) })} />
      </Row>
      <Row title="Text colour">
        <div className="subtitle-swatches" role="radiogroup" aria-label="Subtitle text colour">{colors.map(([color, name]) => <button type="button" role="radio" key={color} aria-label={name} aria-checked={v.subtitleStyle.textColor.toLowerCase() === color} disabled={off} style={{ background: color }} onClick={() => style({ textColor: color })} />)}</div>
      </Row>
      <Row title="Background" help={v.subtitleStyle.backgroundOpacity ? `${v.subtitleStyle.backgroundOpacity}% black box behind the text.` : 'No box behind the text.'}>
        <input className="player-range" type="range" aria-label="Subtitle background opacity" min={0} max={100} step={10} disabled={off} value={v.subtitleStyle.backgroundOpacity} onChange={e => style({ backgroundOpacity: Number(e.target.value) })} />
      </Row>
      <Row title="Outline" help="A dark edge keeps text readable on bright scenes.">
        <Switch label="Subtitle outline" checked={v.subtitleStyle.outline} disabled={off} onChange={outline => style({ outline })} />
      </Row>
      <Row title="Bold text"><Switch label="Bold subtitles" checked={v.subtitleStyle.bold} disabled={off} onChange={bold => style({ bold })} /></Row>
      <Row title="Position" help={`${v.subtitleStyle.bottomOffset}% from the bottom of the picture.`}>
        <input className="player-range" type="range" aria-label="Subtitle distance from the bottom" min={0} max={30} step={2} disabled={off} value={v.subtitleStyle.bottomOffset} onChange={e => style({ bottomOffset: Number(e.target.value) })} />
      </Row>
    </article>

    <article className="settings-card dashboard-panel"><div className="dashboard-panel-heading"><ListVideo size={21} /><div><h2>Sources</h2><p>What happens after you choose a title.</p></div></div>
      <Row title="Choose a source" help={v.streamAutoPlay === 'manual' ? 'Always show the list of sources.' : v.streamAutoPlay === 'first' ? 'Play the first source your addons return.' : 'Play the first source whose name matches your pattern. Otherwise show the list.'}>
        <Segmented label="Source autoplay" value={v.streamAutoPlay} disabled={off} choices={[['manual', 'Ask me'], ['first', 'First'], ['regex', 'Match']] as const} onChange={streamAutoPlay => void save({ streamAutoPlay })} />
      </Row>
      {v.streamAutoPlay === 'regex' && <label className="player-pattern">
        <span><strong>Pattern</strong><small>A regular expression matched against the addon, name and details. For example <code>2160p|4K</code> or <code>1080p.*WEB</code>.</small></span>
        <input aria-label="Source pattern" spellCheck={false} maxLength={200} disabled={off} value={pattern} placeholder="1080p|2160p" onChange={e => { setPattern(e.target.value); setPatternError(''); }} onBlur={savePattern} onKeyDown={e => { if (e.key === 'Enter') savePattern(); }} />
        {patternError ? <p className="form-error" role="alert">{patternError}</p> : pattern && <small className="player-pattern-example">{matched ? `Example: would play “${matched.label}”.` : 'Example: no match, so the list would open.'}</small>}
      </label>}
    </article>
    {error && <p className="form-error" role="alert">{error}</p>}
    <button className="text-button dashboard-history" onClick={onHistory}><Clock size={16} />View watch history<ArrowRight size={16} /></button>
  </div>;
}
