import './home.css';
import { RefreshButton } from "./components";
import { useEffect, useMemo, useRef, useState } from 'react';
import { Play, Info, Check, Plus, ArrowUpRight, Cable, SlidersHorizontal, Film, ChevronLeft, ChevronRight } from 'lucide-react';
import { api } from './api';
import { Busy, Card, Empty, Row } from './components';
import { arrangeRows, useAppearance } from './appearance';
import { itemKey } from './types';
import type { Connection, Library, MediaItem } from './types';
import { defaultHomeSelection, homeFeatures, loadHomeConnection, mergeHomeResult, readHomePreview, writeHomePreview } from './home-library';
import type { HomeCatalog, HomeCatalogEntry, HomeResult, HomeShelf } from './home-library';

type Progress = Library['progress'][number];
const MAX_ROWS = 20;
const minutesLeft = (p: Progress) => Math.max(1, Math.round((p.duration - p.seconds) / 60));
const episodeLabel = (item: MediaItem) => item.type === 'episode' && item.seasonNumber !== undefined ? `S${item.seasonNumber}:E${item.episodeNumber ?? '?'}` : '';

/** Continue watching as wide cards: artwork beside the title, episode and time left. */
function WideContinue({ items, onOpen, onDetails }: { items: Progress[]; onOpen: (item: MediaItem) => void; onDetails: (item: MediaItem) => void }) {
  return <section className="media-section continue-wide">
    <div className="section-heading"><div><h2>Continue watching</h2></div></div>
    <div className="continue-wide-rail">{items.map(p => <article className="continue-wide-card" key={itemKey(p.item)}>
      <button className="continue-wide-art" aria-label={`Resume ${p.item.subtitle || p.item.title}`} onClick={() => onOpen(p.item)}>
        {p.item.backdrop || p.item.poster ? <img src={p.item.backdrop || p.item.poster} alt="" loading="lazy" /> : <span className="art-fallback"><Film size={32} /></span>}
        <span className="continue-wide-play"><Play size={20} fill="currentColor" /></span>
        <span className="watch-progress"><span style={{ width: `${Math.min(100, p.seconds / p.duration * 100)}%` }} /></span>
      </button>
      <button className="continue-wide-copy" onClick={() => onDetails(p.item)}>
        <strong>{p.item.subtitle || p.item.title}</strong>
        <span>{[episodeLabel(p.item), p.item.subtitle ? p.item.title : p.item.year].filter(Boolean).join(' · ')}</span>
        <small>{minutesLeft(p)} min left</small>
      </button>
    </article>)}</div>
  </section>;
}

export default function Home({ cacheIdentity, connections, library, signedIn, query, connectionsReady, connectionsError, onReloadConnections, canManage, onOpen, onFavorite, onDetails, onBrowse, onNavigate, onArrange }: {
  cacheIdentity:string; connections: Connection[]; library: Library; signedIn: boolean; query: string; connectionsReady: boolean; connectionsError: string; onReloadConnections: () => Promise<void>; canManage: boolean;
  onOpen: (item: MediaItem) => void; onFavorite: (item: MediaItem) => void; onDetails: (item: MediaItem) => void;
  onBrowse: (c: Connection, parent?: MediaItem, kind?: string, category?:string) => void; onConnect: (type?: string) => void;
  onNavigate: (view: 'connections' | 'movies' | 'list') => void; onArrange?: () => void;
}) {
  const { appearance } = useAppearance();
  const [results, setResults] = useState<Record<string, HomeResult>>({});
  const [pending, setPending] = useState<string[]>([]), [refresh, setRefresh] = useState(0), [heroIndex, setHeroIndex] = useState(0), [heroPaused,setHeroPaused]=useState(false);
  const lastRefresh=useRef(refresh);
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const connected = signedIn && connections.length > 0;
  // Which catalogs load depends on order, visibility and hero picks; renaming a row does not reload it.
  const selection = useMemo(() => JSON.stringify([appearance.rows.map(row => [row.key, !!row.hidden]), appearance.heroSources]), [appearance.rows, appearance.heroSources]);
  useEffect(() => {
    const controller = new AbortController();
    if (!connected) { setResults({}); setPending([]); return () => controller.abort(); }
    const [savedRows, heroSources] = JSON.parse(selection) as [[string, boolean][], string[]];
    const rows = savedRows.map(([key, hidden]) => ({ key, hidden }));
    const select = (entries: HomeCatalogEntry[]) => {
      if (!rows.length && !heroSources.length) return defaultHomeSelection(entries);
      const shown = arrangeRows(entries.map(entry => ({ ...entry, title: entry.name })), rows).slice(0, MAX_ROWS);
      return [...shown, ...entries.filter(entry => heroSources.includes(entry.key) && !shown.some(row => row.key === entry.key))];
    };
    const force=refresh!==lastRefresh.current;lastRefresh.current=refresh;
    const cachedResults:Record<string,HomeResult>={};
    for(const c of connections)try{const value=readHomePreview(cacheIdentity,c,sessionStorage,selection);if(value)cachedResults[c.id]=value;}catch{/* Storage may be disabled. */}
    setResults(previous => Object.fromEntries(connections.filter(c => cachedResults[c.id]||previous[c.id]).map(c => [c.id, cachedResults[c.id]||previous[c.id]])));
    const requested=connections.filter(c=>force||!cachedResults[c.id]);
    setPending(requested.map(c => c.id));
    for (const c of requested) void loadHomeConnection(c, (path, signal) => api<HomeCatalog>(path, undefined, undefined, signal), controller.signal, force, select)
      .then(result => { if (!controller.signal.aborted) setResults(previous => {
        const merged=force?mergeHomeResult(previous[c.id],result):result;
        try{writeHomePreview(cacheIdentity,c,merged,sessionStorage,selection);}catch{/* Storage may be disabled. */}
        return { ...previous, [c.id]: merged };
      }); })
      .finally(() => { if (!controller.signal.aborted) setPending(previous => previous.filter(id => id !== c.id)); })
      .catch(() => { /* An aborted request belongs to the previous home/profile. */ });
    return () => controller.abort();
  }, [cacheIdentity, connected, connections, refresh, selection]);
  const allShelves = useMemo(() => connections.flatMap(c => results[c.id]?.shelves || []), [connections, results]);
  const shelves = useMemo(() => arrangeRows(allShelves.map(shelf => ({ ...shelf, key: shelf.id })), appearance.rows).filter(shelf => shelf.items.length), [allShelves, appearance.rows]);
  const featured = useMemo(() => {
    if (!connected || !appearance.showHero) return [];
    const sources = appearance.heroSources.length ? allShelves.filter(shelf => appearance.heroSources.includes(shelf.id)) : shelves;
    return homeFeatures(sources, { series: true, limit: 8 });
  }, [connected, appearance.showHero, appearance.heroSources, allShelves, shelves]);
  useEffect(()=>{if(featured.length<2||heroPaused||query||window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;const timer=window.setInterval(()=>{if(document.visibilityState==='visible')setHeroIndex(index=>(index+1)%featured.length);},8000);return()=>window.clearInterval(timer);},[featured.length,heroPaused,query,heroIndex]);
  const hero = featured[heroIndex % Math.max(1, featured.length)];
  const favorites = new Set([...library.favorites,...(library.queue||[])].map(itemKey));
  const progress = new Map(library.progress.map(p => [itemKey(p.item), p.duration ? p.seconds / p.duration * 100 : 0]));
  const continuing = appearance.showContinueWatching ? library.progress.filter(p => p.duration > 0 && p.seconds > 5 && p.seconds / p.duration < 0.97).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 12) : [];
  const viewAll = (shelf: HomeShelf) => { const c = connections.find(c => c.id === shelf.connectionId); if (c) onBrowse(c, shelf.parent, shelf.kind, shelf.category); };
  const searchItems = [...new Map([...(connected ? allShelves.flatMap(s => s.items) : []), ...library.favorites, ...library.progress.map(p => p.item)].map(i => [itemKey(i), i])).values()]
    .filter(i => `${i.title} ${i.categoryLabel || ''} ${i.source} ${i.subtitle || ''}`.toLowerCase().includes(query.toLowerCase()));
  const currentHeroIndex = featured.length ? heroIndex % featured.length : 0;
  const stepHero = (direction: 1 | -1) => setHeroIndex((currentHeroIndex + direction + featured.length) % Math.max(1, featured.length));
  const saved = (i: MediaItem) => favorites.has(itemKey(i)), progressOf = (i: MediaItem) => progress.get(itemKey(i));
  if (signedIn && (!connectionsReady || (connectionsError && !connections.length))) return <section className="page-section home-loading">
    <h1>Home</h1>
    {connectionsError ? <div className="home-source-status" role="alert"><div><strong>Your connections could not load</strong><p>{connectionsError}</p></div><button className="button ghost" onClick={() => void onReloadConnections().catch(() => {})}>Try again</button></div> : <Busy label="Loading your connections…" />}
  </section>;
  if (query) return <section className="page-section">
    <div className="page-heading"><div><h1>Results for “{query}”</h1><p>Search a catalog for its complete collection.</p></div></div>
    {pending.length > 0 && <Busy label="Loading your catalogs…" />}
    {searchItems.length ? <div className="catalog-grid">{searchItems.map(item => <Card key={itemKey(item)} item={item} onOpen={onOpen} onFavorite={onFavorite} saved={saved(item)} progress={progressOf(item)} />)}</div> : !pending.length && <Empty title="No matches on Home">Search to look through every addon catalog.</Empty>}
  </section>;
  const heroSaved = hero && saved(hero);
  return <div className={`nuvio-home ${hero ? 'with-hero' : ''}`}>
    {hero ? <section className="hero" aria-label="Featured"
      onTouchStart={e => { swipe.current = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null; }}
      onTouchEnd={e => { const start = swipe.current, touch = e.changedTouches[0]; swipe.current = null; if (!start || !touch || featured.length < 2) return;
        const dx = touch.clientX - start.x, dy = touch.clientY - start.y; if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) stepHero(dx < 0 ? 1 : -1); }}
      onPointerEnter={() => setHeroPaused(true)} onPointerLeave={() => setHeroPaused(false)}
      onFocusCapture={() => setHeroPaused(true)} onBlurCapture={e => { if (!e.currentTarget.contains(e.relatedTarget)) setHeroPaused(false); }}>
      <div className="hero-art" key={itemKey(hero)} style={{ backgroundImage: hero.backdrop || hero.poster ? `url(${hero.backdrop || hero.poster})` : undefined }} />
      <div className="hero-vignette" />
      <div className="hero-content">
        <h1 title={hero.title} className={hero.title.length > 40 ? 'very-long-title' : hero.title.length > 20 ? 'long-title' : ''}>{Array.from(hero.title).length > 90 ? Array.from(hero.title).slice(0, 87).join('').trimEnd() + '…' : hero.title}</h1>
        <div className="hero-meta">
          {hero.type === 'series' ? <span>Series</span> : hero.type === 'movie' ? <span>Movie</span> : null}
          {hero.year && <span>{hero.year}</span>}
          {!!hero.duration && <span>{Math.round(hero.duration / 60)} min</span>}
          {(hero.categoryLabel || hero.category) && <span>{hero.categoryLabel || hero.category?.split(' · ')[0]}</span>}
        </div>
        {hero.description && <p>{hero.description}</p>}
        <div className="hero-actions">
          <button className="button primary" onClick={() => onOpen(hero)}><Play size={18} fill="currentColor" />Play</button>
          <button className="button ghost" onClick={() => onDetails(hero)}><Info size={18} />More info</button>
          <button className="icon-button hero-save" onClick={() => onFavorite(hero)} aria-label={heroSaved ? 'Remove from My list' : 'Add to My list'} title={heroSaved ? 'In My list' : 'Add to My list'}>{heroSaved ? <Check size={20} /> : <Plus size={20} />}</button>
        </div>
      </div>
      {featured.length > 1 && <>
        <button type="button" className="hero-arrow prev" aria-label="Previous featured title" onClick={() => stepHero(-1)}><ChevronLeft size={26} /></button>
        <button type="button" className="hero-arrow next" aria-label="Next featured title" onClick={() => stepHero(1)}><ChevronRight size={26} /></button>
      </>}
      {featured.length > 1 && <div className="hero-pages" role="group" aria-label="Featured titles">{featured.map((item, index) => <button key={itemKey(item)} className={currentHeroIndex === index ? 'selected' : ''} aria-label={`Feature ${item.title}`} aria-pressed={currentHeroIndex === index} onClick={() => setHeroIndex(index)}><span /></button>)}</div>}
    </section> : (!connected || pending.length > 0 && !allShelves.length) && <section className="page-section home-loading">
      <h1>{connections.length ? 'Home' : 'Your addons. One screen.'}</h1>
      {pending.length ? <Busy label="Loading your catalogs…" /> : <p>{connections.length ? 'No catalogs yet. Add an addon with catalogs.' : canManage ? 'Connect Stremio to bring your addons into TesPlay.' : 'Your server owner can share connections with your account.'}</p>}
    </section>}
    <div className="home-content">
      {continuing.length > 0 && (appearance.continueWatchingStyle === 'wide'
        ? <WideContinue items={continuing} onOpen={onOpen} onDetails={onDetails} />
        : <Row presentation={appearance.continueWatchingStyle === 'card' ? 'continue' : undefined} title="Continue watching" items={continuing.map(p => p.item)} onOpen={onOpen} onFavorite={onFavorite} isSaved={saved} progress={progressOf} />)}
      {connected ? connections.map(c => <div key={c.id}>
        {results[c.id]?.issues.map((issue, index) => <div className="home-source-status" role="status" key={index}><div><strong>{c.name}</strong><p>{issue}</p></div><button className="text-button" onClick={() => onBrowse(c)}>Open <ArrowUpRight size={16} /></button></div>)}
        {!pending.includes(c.id) && results[c.id] && !results[c.id].issues.length && !results[c.id].shelves.some(s => s.items.length) && <div className="home-source-status"><div><strong>{c.name}</strong><p>No titles in these catalogs yet.</p></div><button className="text-button" onClick={() => onBrowse(c)}>Browse <ArrowUpRight size={16} /></button></div>}
      </div>) : canManage ? null : <Empty title="No libraries shared yet">Your server owner can share connections with your account.</Empty>}
      {connected && shelves.map(shelf => <Row key={shelf.id} title={shelf.title} subtitle={connections.length > 1 ? connections.find(c => c.id === shelf.connectionId)?.name : undefined} items={shelf.items} onOpen={onOpen} onFavorite={onFavorite} isSaved={saved} progress={progressOf} more={() => viewAll(shelf)} />)}
      {library.favorites.length > 0 && <Row title="My list" items={library.favorites} onOpen={onOpen} onFavorite={onFavorite} isSaved={saved} more={() => onNavigate('list')} />}
      {canManage && !connections.length && <div className="connect-banner"><div><Cable size={24} /><div><h3>Add your addons</h3><p>Connect your Stremio account or addon links.</p></div></div><button className="button ghost" onClick={() => onNavigate('connections')}>Add a connection <Plus size={18} /></button></div>}
      {connected && <div className="home-footer">
        {onArrange && <button className="text-button" onClick={onArrange}><SlidersHorizontal size={16} />Arrange Home rows</button>}
        <RefreshButton label="Refresh Home" disabled={pending.length > 0} onRefresh={() => setRefresh(value => value + 1)} />
      </div>}
    </div>
  </div>;
}
