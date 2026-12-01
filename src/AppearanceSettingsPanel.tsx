import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, Eye, EyeOff, Home as HomeIcon, LayoutGrid, Palette, PanelTop, Pencil, Sparkles, Star } from 'lucide-react';
import { api, errorMessage } from './api';
import { arrangeRows, catalogKey, posterCornerPresets, posterWidthPresets, themes, useAppearance, type Appearance, type AppearanceTheme, type HomeRowSetting, type PosterCorners, type PosterWidth } from './appearance';
import type { Connection } from './types';
import './player-settings.css';
import './appearance-settings.css';

type Catalog = { key: string; title: string; addonTitle: string; source: string; type: string };

function Switch({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled?: boolean; onChange: (value: boolean) => void }) {
  return <button type="button" className="dashboard-switch" role="switch" aria-label={label} aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)}><span className="dashboard-switch-track" aria-hidden="true"><span /></span></button>;
}
function Segmented<T extends string>({ label, value, choices, disabled, onChange }: { label: string; value: T; choices: readonly (readonly [T, string])[]; disabled?: boolean; onChange: (value: T) => void }) {
  return <div className="player-segmented" role="radiogroup" aria-label={label}>{choices.map(([id, text]) => <button type="button" role="radio" key={id} aria-checked={value === id} disabled={disabled} onClick={() => onChange(id)}>{text}</button>)}</div>;
}
function Row({ title, help, children }: { title: string; help?: string; children: ReactNode }) {
  return <div className="dashboard-setting"><span><strong>{title}</strong>{help && <small>{help}</small>}</span>{children}</div>;
}

/** Catalogs every connected addon offers for Home, in addon order. */
function useHomeCatalogs(connections: Connection[]) {
  const [catalogs, setCatalogs] = useState<Catalog[] | null>(null), [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    setCatalogs(null); setError('');
    void Promise.all(connections.filter(c => c.type === 'stremio' && c.configured).map(async c => {
      const root = await api<{ catalogs?: { id: string; name: string; type: string; kind?: string }[] }>(`/stremio/${c.id}/catalogs`, undefined, undefined, controller.signal);
      return (root.catalogs || []).filter(entry => !c.access || c.access.kinds.includes(entry.kind || entry.type))
        .map(entry => ({ key: catalogKey(c.id, entry.type, entry.id), title: entry.name, addonTitle: entry.name, source: c.name, type: entry.type }));
    })).then(lists => { if (!controller.signal.aborted) setCatalogs(lists.flat()); })
      .catch(reason => { if (!controller.signal.aborted) { setError(errorMessage(reason)); setCatalogs([]); } });
    return () => controller.abort();
  }, [connections]);
  return { catalogs, error };
}

function PosterPreview({ appearance }: { appearance: Appearance }) {
  const width = posterWidthPresets[appearance.posterWidth].px, radius = posterCornerPresets[appearance.posterCorners].px;
  const landscape = appearance.landscapePosters;
  return <div className="poster-preview" aria-label="Live preview">
    {['Midnight Run', 'Northern Lights', 'The Long Way'].map((title, index) => <div className="poster-preview-card" key={title} style={{ width: landscape ? width * 1.75 : width }}>
      <div className={`poster-preview-art art-${index}`} style={{ aspectRatio: landscape ? '16 / 9' : '2 / 3', borderRadius: radius }} />
      {appearance.posterLabels && <span>{title}</span>}
    </div>)}
    <small>{landscape ? `${Math.round(width * 1.75)} × ${Math.round(width * 1.75 * 9 / 16)}` : `${width} × ${Math.round(width * 1.5)}`} px · corners {radius} px</small>
  </div>;
}

/** Appearance for the selected profile: theme, poster cards, Home layout and Home rows. */
export default function AppearanceSettingsPanel({ connections, profileName }: { connections: Connection[]; profileName: string }) {
  const { appearance: a, ready, error, update } = useAppearance();
  const { catalogs, error: catalogError } = useHomeCatalogs(connections);
  const [renaming, setRenaming] = useState<string | null>(null), [draft, setDraft] = useState('');
  const save = (change: Partial<Appearance>) => void update(change);
  const off = !ready;
  // The full list in the profile's order, hidden rows included, so they can be shown again.
  const ordered = useMemo(() => {
    if (!catalogs) return [];
    const visible = arrangeRows(catalogs, a.rows.map(row => ({ ...row, hidden: false })));
    return visible.map(row => ({ ...row, hidden: !!a.rows.find(saved => saved.key === row.key)?.hidden }));
  }, [catalogs, a.rows]);
  const rowsWith = (next: { key: string; hidden: boolean; title: string; addonTitle: string }[]): HomeRowSetting[] =>
    next.map(row => ({ key: row.key, ...(row.hidden ? { hidden: true } : {}), ...(row.title !== row.addonTitle ? { title: row.title } : {}) }));
  const move = (index: number, by: number) => {
    const next = [...ordered]; const [row] = next.splice(index, 1); next.splice(index + by, 0, row);
    save({ rows: rowsWith(next) });
  };
  const toggleHidden = (index: number) => save({ rows: rowsWith(ordered.map((row, i) => i === index ? { ...row, hidden: !row.hidden } : row)) });
  const rename = (index: number) => {
    const title = draft.trim().slice(0, 80);
    save({ rows: rowsWith(ordered.map((row, i) => i === index ? { ...row, title: title || row.addonTitle } : row)) });
    setRenaming(null);
  };
  const toggleHero = (key: string) => save({ heroSources: a.heroSources.includes(key) ? a.heroSources.filter(k => k !== key) : [...a.heroSources, key] });
  const visibleCount = ordered.filter(row => !row.hidden).length;

  return <div className="player-settings appearance-settings">
    <article className="settings-card dashboard-panel"><div className="dashboard-panel-heading"><Palette size={21} /><div><h2>Theme</h2><p>Colours for {profileName} on every screen.</p></div></div>
      <div className="theme-swatches" role="radiogroup" aria-label="Theme colour">{(Object.keys(themes) as AppearanceTheme[]).map(id => <button type="button" role="radio" key={id} aria-checked={a.theme === id} disabled={off} onClick={() => save({ theme: id })}>
        <span className="theme-swatch" style={{ background: themes[id].accent }} />{themes[id].label}
      </button>)}</div>
      <Row title="AMOLED black" help="Pure black backgrounds for OLED screens."><Switch label="AMOLED black" checked={a.amoled} disabled={off} onChange={amoled => save({ amoled })} /></Row>
    </article>

    <article className="settings-card dashboard-panel"><div className="dashboard-panel-heading"><LayoutGrid size={21} /><div><h2>Poster cards</h2><p>Card size and corners for every row and grid.</p></div></div>
      <PosterPreview appearance={a} />
      <Row title="Width"><Segmented label="Poster width" value={a.posterWidth} disabled={off} choices={(Object.keys(posterWidthPresets) as PosterWidth[]).map(id => [id, posterWidthPresets[id].label] as const)} onChange={posterWidth => save({ posterWidth })} /></Row>
      <Row title="Corner radius"><Segmented label="Poster corner radius" value={a.posterCorners} disabled={off} choices={(Object.keys(posterCornerPresets) as PosterCorners[]).map(id => [id, posterCornerPresets[id].label] as const)} onChange={posterCorners => save({ posterCorners })} /></Row>
      <Row title="Landscape posters" help="Use wide artwork instead of tall posters."><Switch label="Landscape posters" checked={a.landscapePosters} disabled={off} onChange={landscapePosters => save({ landscapePosters })} /></Row>
      <Row title="Show titles under posters"><Switch label="Show titles under posters" checked={a.posterLabels} disabled={off} onChange={posterLabels => save({ posterLabels })} /></Row>
    </article>

    <article className="settings-card dashboard-panel"><div className="dashboard-panel-heading"><HomeIcon size={21} /><div><h2>Home</h2><p>What appears on Home and how it looks.</p></div></div>
      <Row title="Hero section" help="A large rotating feature at the top of Home."><Switch label="Show hero section" checked={a.showHero} disabled={off} onChange={showHero => save({ showHero })} /></Row>
      <Row title="Continue watching" help="Titles you started, at the top of Home."><Switch label="Show continue watching" checked={a.showContinueWatching} disabled={off} onChange={showContinueWatching => save({ showContinueWatching })} /></Row>
      {a.showContinueWatching && <Row title="Continue watching style" help={a.continueWatchingStyle === 'card' ? 'Landscape artwork with the title below.' : a.continueWatchingStyle === 'wide' ? 'Artwork beside the title, episode and time left.' : 'Poster artwork with a progress bar.'}>
        <Segmented label="Continue watching style" value={a.continueWatchingStyle} disabled={off} choices={[['card', 'Card'], ['wide', 'Wide'], ['poster', 'Poster']] as const} onChange={continueWatchingStyle => save({ continueWatchingStyle })} />
      </Row>}
      <Row title="Accent line under row titles"><Switch label="Accent line under row titles" checked={a.catalogUnderline} disabled={off} onChange={catalogUnderline => save({ catalogUnderline })} /></Row>
    </article>

    <article className="settings-card dashboard-panel"><div className="dashboard-panel-heading"><PanelTop size={21} /><div><h2>Home rows</h2><p>{catalogs ? `${visibleCount} of ${ordered.length} catalogs shown · ${a.heroSources.length ? `${a.heroSources.length} in the hero` : 'hero uses every row'}` : 'Loading your addon catalogs…'}</p></div></div>
      {catalogError && <p className="form-error" role="alert">{catalogError}</p>}
      {catalogs && !ordered.length && <p className="form-help">Add a Stremio addon with catalogs to arrange Home rows.</p>}
      <ol className="home-row-list">{ordered.map((row, index) => <li key={row.key} className={row.hidden ? 'hidden-row' : ''}>
        <div className="home-row-order"><button className="icon-button" aria-label={`Move ${row.title} up`} disabled={off || index === 0} onClick={() => move(index, -1)}><ArrowUp size={16} /></button><button className="icon-button" aria-label={`Move ${row.title} down`} disabled={off || index === ordered.length - 1} onClick={() => move(index, 1)}><ArrowDown size={16} /></button></div>
        {renaming === row.key
          ? <form className="home-row-rename" onSubmit={e => { e.preventDefault(); rename(index); }}><input aria-label={`Name for ${row.addonTitle}`} autoFocus maxLength={80} value={draft} onChange={e => setDraft(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') setRenaming(null); }} /><button className="button primary small">Save</button><button type="button" className="button ghost small" onClick={() => setRenaming(null)}>Cancel</button></form>
          : <div className="home-row-name"><strong>{row.title}</strong><small>{[row.source, row.type === 'series' ? 'Series' : row.type === 'movie' ? 'Movies' : row.type.charAt(0).toUpperCase() + row.type.slice(1), row.title !== row.addonTitle ? `was “${row.addonTitle}”` : ''].filter(Boolean).join(' · ')}</small></div>}
        <div className="home-row-actions">
          <button className={`icon-button ${a.heroSources.includes(row.key) ? 'active' : ''}`} aria-pressed={a.heroSources.includes(row.key)} aria-label={`Use ${row.title} in the hero`} title="Use in the hero" disabled={off || row.hidden} onClick={() => toggleHero(row.key)}><Star size={16} /></button>
          <button className="icon-button" aria-label={`Rename ${row.title}`} title="Rename" disabled={off} onClick={() => { setRenaming(row.key); setDraft(row.title); }}><Pencil size={16} /></button>
          <button className="icon-button" aria-pressed={!row.hidden} aria-label={`${row.hidden ? 'Show' : 'Hide'} ${row.title}`} title={row.hidden ? 'Show on Home' : 'Hide from Home'} disabled={off} onClick={() => toggleHidden(index)}>{row.hidden ? <EyeOff size={16} /> : <Eye size={16} />}</button>
        </div>
      </li>)}</ol>
      {!!a.rows.length && <button className="text-button" disabled={off} onClick={() => save({ rows: [], heroSources: [] })}>Reset to addon order</button>}
    </article>

    <article className="settings-card dashboard-panel"><div className="dashboard-panel-heading"><Sparkles size={21} /><div><h2>Details page</h2><p>How a title's page looks.</p></div></div>
      <Row title="Background" help={a.detailsBackground === 'cinematic' ? 'A soft blurred backdrop behind the page.' : 'The standard app background.'}>
        <Segmented label="Details background" value={a.detailsBackground} disabled={off} choices={[['cinematic', 'Cinematic'], ['normal', 'Normal']] as const} onChange={detailsBackground => save({ detailsBackground })} />
      </Row>
    </article>
    {error && <p className="form-error" role="alert">{error}</p>}
  </div>;
}
