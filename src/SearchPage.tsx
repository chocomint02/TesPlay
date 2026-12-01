import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { ArrowRight, Clapperboard, Layers, Search, X } from 'lucide-react';
import { Busy } from './components';
import type { Connection, Library, MediaItem } from './types';
import './search-page.css';

const GlobalSearch = lazy(() => import('./GlobalSearch'));
type Kind = 'all' | 'movie' | 'series';
const kinds: [Kind, string][] = [['all', 'All'], ['movie', 'Movies'], ['series', 'Series']];

/** The Search tab: one box for every addon catalog, plus shortcuts to browse movies and series. */
export default function SearchPage({ connections, library, onOpen, onFavorite, onBrowse }: {
  connections: Connection[]; library: Library; onOpen: (item: MediaItem) => void; onFavorite: (item: MediaItem) => void;
  onBrowse: (view: 'movies' | 'series') => void;
}) {
  const [draft, setDraft] = useState(''), [query, setQuery] = useState(''), [kind, setKind] = useState<Kind>('all');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { const timer = setTimeout(() => setQuery(draft.trim()), 350); return () => clearTimeout(timer); }, [draft]);
  useEffect(() => { if (matchMedia('(hover: hover)').matches) input.current?.focus(); }, []);
  return <section className="page-section search-page">
    <h1>Search</h1>
    <form className="search-page-box" role="search" onSubmit={event => { event.preventDefault(); setQuery(draft.trim()); input.current?.blur(); }}>
      <Search size={22} aria-hidden="true" />
      <input ref={input} type="search" enterKeyHint="search" value={draft} onChange={event => setDraft(event.target.value)} placeholder="Movies, series…" aria-label="Search movies and series" />
      {draft && <button type="button" className="icon-button" aria-label="Clear search" onClick={() => { setDraft(''); setQuery(''); input.current?.focus(); }}><X size={20} /></button>}
    </form>
    <div className="search-page-kinds" role="radiogroup" aria-label="Type">
      {kinds.map(([id, label]) => <button type="button" role="radio" key={id} aria-checked={kind === id} onClick={() => setKind(id)}>{label}</button>)}
    </div>
    {query
      ? <Suspense fallback={<Busy label="Searching…" />}><GlobalSearch embedded key={query} query={query} kind={kind === 'all' ? undefined : kind} connections={connections} library={library} onOpen={onOpen} onFavorite={onFavorite} /></Suspense>
      : <div className="search-page-browse">
        <h2>Browse</h2>
        <div>
          {kind !== 'series' && <button type="button" onClick={() => onBrowse('movies')}><Clapperboard size={26} aria-hidden="true" /><span><strong>Movies</strong><small>Every movie catalog from your addons</small></span><ArrowRight size={18} aria-hidden="true" /></button>}
          {kind !== 'movie' && <button type="button" onClick={() => onBrowse('series')}><Layers size={26} aria-hidden="true" /><span><strong>Series</strong><small>Every series catalog from your addons</small></span><ArrowRight size={18} aria-hidden="true" /></button>}
        </div>
      </div>}
  </section>;
}
