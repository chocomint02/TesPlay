import { useEffect, useState } from 'react';
import { Check, Minus, Plus, X } from 'lucide-react';
import type { SubtitleStyle } from './types';
import { defaultSubtitleStyle } from './player-preferences';
import { formatSubtitleDelay, stepSubtitleDelay } from './subtitle-delay';
import type { LanguageGroup, SubtitleChoice } from './subtitle-choices';
import './subtitle-menu.css';

const colors = [['#ffffff', 'White'], ['#ffe14d', 'Yellow'], ['#7fe3ff', 'Cyan'], ['#b8ff9f', 'Green']] as const;
const backgrounds = [[0, 'None'], [40, 'Light'], [75, 'Dark']] as const;

export default function SubtitleMenu({ groups, selectedKey, onChoose, delay, onDelay, delayAvailable, style, onStyle, onPaste, onClose }: {
  groups: LanguageGroup[]; selectedKey: string | null; onChoose: (choice: SubtitleChoice | null) => void;
  delay: number; onDelay: (value: number) => void; delayAvailable: boolean;
  style: SubtitleStyle; onStyle: (value: Partial<SubtitleStyle>) => void; onPaste: () => void; onClose: () => void;
}) {
  const selectedGroup = groups.find(group => group.choices.some(choice => choice.key === selectedKey));
  // null shows the "None" column state; undefined follows the selected track.
  const [language, setLanguage] = useState<string | null | undefined>(undefined);
  useEffect(() => setLanguage(undefined), [selectedKey]);
  const shownKey = language === undefined ? selectedGroup?.key ?? (selectedKey ? null : groups[0]?.key ?? null) : language;
  const shown = shownKey === null ? undefined : groups.find(group => group.key === shownKey);
  const on = selectedKey !== null;
  return <div className="subtitle-menu" role="dialog" aria-label="Subtitles">
    <header className="subtitle-menu-heading"><h2>Subtitles</h2><button className="icon-button" aria-label="Close subtitles" onClick={onClose}><X size={20} /></button></header>
    <div className="subtitle-menu-columns">
      <section className="subtitle-menu-languages" aria-label="Languages">
        <h3>Languages</h3>
        <div role="listbox" aria-label="Subtitle language">
          <button role="option" aria-selected={!on} className={`subtitle-language ${!on ? 'selected' : ''}`} onClick={() => { setLanguage(null); onChoose(null); }}>None</button>
          {groups.map(group => {
            const active = shownKey === group.key;
            return <button key={group.key || 'other'} role="option" aria-selected={active} className={`subtitle-language ${active ? 'selected' : ''} ${selectedGroup?.key === group.key ? 'playing' : ''}`} onClick={() => setLanguage(group.key)}>
              <span>{group.name}</span><span className="subtitle-count" aria-label={`${group.choices.length} tracks`}>{group.choices.length}</span>
            </button>;
          })}
        </div>
        {!groups.length && <p>No subtitles came with this source.</p>}
      </section>
      <section className="subtitle-menu-tracks" aria-label="Subtitles">
        <h3>Subtitles</h3>
        {shown ? <div className="subtitle-cards">
          {shown.choices.map(choice => {
            const selected = choice.key === selectedKey;
            return <button key={choice.key} className={`subtitle-card ${selected ? 'selected' : ''}`} aria-pressed={selected} onClick={() => onChoose(choice)}>
              <span className="subtitle-card-badges">
                <span className={`subtitle-badge ${choice.origin}`}>{choice.badge}</span>
                {choice.notes.map(note => <span key={note} className={`subtitle-badge note ${note === 'Matches this file' ? 'match' : ''}`}>{note}</span>)}
              </span>
              <span className="subtitle-card-title">{choice.title}</span>
              {selected && <Check className="subtitle-card-check" size={22} aria-hidden="true" />}
            </button>;
          })}
        </div> : <p className="subtitle-menu-empty">{on ? 'Choose a language.' : 'Subtitles are off. Choose a language to turn them on.'}</p>}
        <button className="text-button" onClick={onPaste}>Paste your own subtitles</button>
      </section>
      <section className="subtitle-menu-style" aria-label="Style">
        <h3>Style</h3>
        <div className="subtitle-style-block">
          <span>Subtitle delay</span>
          <div className="subtitle-stepper">
            <button aria-label="Show subtitles earlier" disabled={!on || !delayAvailable} onClick={() => onDelay(stepSubtitleDelay(delay, -1))}><Minus size={20} /></button>
            <output aria-live="polite">{formatSubtitleDelay(delay)}</output>
            <button aria-label="Show subtitles later" disabled={!on || !delayAvailable} onClick={() => onDelay(stepSubtitleDelay(delay, 1))}><Plus size={20} /></button>
          </div>
          <button className="subtitle-reset" disabled={delay === 0} onClick={() => onDelay(0)}>Reset</button>
          {on && !delayAvailable && <p>Timing can't be adjusted for this live subtitle track.</p>}
        </div>
        <div className="subtitle-style-block">
          <span>Size</span>
          <div className="subtitle-stepper">
            <button aria-label="Smaller subtitles" disabled={style.size <= 50} onClick={() => onStyle({ size: Math.max(50, style.size - 10) })}><Minus size={20} /></button>
            <output>{style.size}%</output>
            <button aria-label="Larger subtitles" disabled={style.size >= 200} onClick={() => onStyle({ size: Math.min(200, style.size + 10) })}><Plus size={20} /></button>
          </div>
        </div>
        <div className="subtitle-style-block">
          <span>Colour</span>
          <div className="subtitle-swatch-row" role="radiogroup" aria-label="Subtitle colour">
            {colors.map(([value, name]) => <button key={value} role="radio" aria-checked={style.textColor.toLowerCase() === value} aria-label={name} title={name} style={{ background: value }} onClick={() => onStyle({ textColor: value })} />)}
          </div>
        </div>
        <div className="subtitle-style-block">
          <span>Background</span>
          <div className="subtitle-segments" role="radiogroup" aria-label="Subtitle background">
            {backgrounds.map(([value, name]) => <button key={value} role="radio" aria-checked={style.backgroundOpacity === value} onClick={() => onStyle({ backgroundOpacity: value })}>{name}</button>)}
          </div>
        </div>
        <div className="subtitle-segments" role="group" aria-label="Text options">
          <button aria-pressed={style.outline} onClick={() => onStyle({ outline: !style.outline })}>Outline</button>
          <button aria-pressed={style.bold} onClick={() => onStyle({ bold: !style.bold })}>Bold</button>
        </div>
        <button className="subtitle-reset" onClick={() => onStyle({ ...defaultSubtitleStyle })}>Default style</button>
      </section>
    </div>
  </div>;
}
