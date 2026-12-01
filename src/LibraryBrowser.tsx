import { RefreshButton } from "./components";
import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ChevronLeft, Folder, Search, Star, Info } from 'lucide-react';
import { api, errorMessage } from './api';
import { Busy, Card, Empty, Row, MediaDetailsContext } from './components';
import { itemKey } from './types';
import type { Connection, Library, MediaItem, Starred } from './types';
import {invalidateHomePreview} from './home-library';
import { librarySources, searchShelves, unifiedShelves } from './library-browser';
import { episodeSeasons, episodesForSeason } from './episodes';
import type { CatalogResult, LibraryMode, LibraryShelf } from './library-browser';
type Props = {connections:Connection[];library:Library;onOpen:(i:MediaItem)=>void;onBrowseSeries?:(i:MediaItem)=>void;onFavorite:(i:MediaItem)=>void;onStar:(s:Starred)=>void;onConnect:()=>void;query:string};
const kinds=[['movie','Movies'],['series','TV shows']] as const;
const saved=(library:Library,item:MediaItem)=>[...library.favorites,...(library.queue||[])].some(i=>itemKey(i)===itemKey(item));
const progress=(library:Library,item:MediaItem)=>{const p=library.progress.find(p=>itemKey(p.item)===itemKey(item));return p&&p.duration?p.seconds/p.duration*100:undefined;};
const starred=(library:Library,s:Starred)=>library.stars?.some(x=>x.connectionId===s.connectionId&&x.kind===s.kind&&x.id===s.id)||false;
function StarsButton({value,props}:{value:Starred;props:Props}) {const selected=starred(props.library,value);return <button className={`category-star icon-button ${selected?'selected':''}`} aria-label={`${selected?'Unstar':'Star'} ${value.title}`} aria-pressed={selected} onClick={()=>props.onStar(value)}><Star size={16} fill={selected?'currentColor':'none'}/></button>;}
function Grid({items,props,onOpen}:{items:MediaItem[];props:Props;onOpen?:(i:MediaItem)=>void}) {
  const details=useContext(MediaDetailsContext);
  if(items.length && items.every(i=>i.type==='episode')) {
    const seasons=episodeSeasons(items);
    return <div className="episode-seasons">{seasons.map(season=><section key={season}><h2>Season {season}</h2><div className="episode-grid">{episodesForSeason(items,season).map((item,index)=><div key={itemKey(item)} className="episode-tile"><button className={`episode-number ${item.watched||(progress(props.library,item)||0)>=97?'watched':''}`} title={item.title} aria-label={`Play episode ${item.episodeNumber??index+1}: ${item.title}`} onClick={()=>(onOpen||props.onOpen)(item)}><span>{item.episodeNumber??index+1}</span>{(item.watched||(progress(props.library,item)||0)>=97)&&<small aria-label="Watched">✓</small>}</button>{details&&<button className="episode-info icon-button" aria-label={`Information about ${item.title}`} onClick={()=>details.onDetails(item)}><Info size={16}/></button>}</div>)}</div></section>)}</div>;
  }
  return <div className="catalog-grid source-grid">{items.map(item=><div key={itemKey(item)}><Card item={item} onOpen={onOpen||props.onOpen} onFavorite={props.onFavorite} saved={saved(props.library,item)} progress={progress(props.library,item)}/></div>)}</div>;}
function SearchBox({query,onChange,children}:{query:string;onChange:(s:string)=>void;children?:React.ReactNode}) {return <div className="library-search"><div className="inline-search"><Search size={18}/><input aria-label="Search this library" value={query} placeholder="Search this library…" onChange={e=>onChange(e.target.value)}/></div>{children}</div>;}

export function SourceBrowser({connection:c,initialParent,initialKind='all',initialCategory='',props,onBack}:{connection:Connection;initialParent?:MediaItem;initialKind?:string;initialCategory?:string;props:Props;onBack?:()=>void}) {
  const [kind]=useState(initialKind);
  const [folders,setFolders]=useState<MediaItem[]>(initialParent?[initialParent]:[]),[category,setCategory]=useState(initialCategory);
  const [draft,setDraft]=useState(props.query),[query,setQuery]=useState(props.query),[page,setPage]=useState(1),[tokens,setTokens]=useState<string[]>([]),[refresh,setRefresh]=useState(0);
  const [result,setResult]=useState<CatalogResult>({items:[]}),[categories,setCategories]=useState<{id:string;name:string}[]>([]),[busy,setBusy]=useState(true),[error,setError]=useState('');
  const lastRefresh=useRef(refresh);
  const parent=folders.at(-1);
  useEffect(()=>{const timer=setTimeout(()=>{setQuery(draft);setPage(1);setTokens([]);},300);return()=>clearTimeout(timer);},[draft]);
  useEffect(()=>setDraft(props.query),[props.query]);
  useEffect(()=>{
    const controller=new AbortController();setBusy(true);setError('');
    const params=new URLSearchParams({connectionId:c.id,kind,parentId:parent?.id||'',category,q:query,page:String(page)});
    const force=refresh!==lastRefresh.current;if(force)params.set('refresh','1');lastRefresh.current=refresh;
    if(tokens[page-1])params.set('pageToken',tokens[page-1]);
    void api<CatalogResult>(`/catalog?${params}`,undefined,undefined,controller.signal).then(r=>{if(!controller.signal.aborted){if(force)invalidateHomePreview(c.id);setResult(r);if(r.categories)setCategories(r.categories);}}).catch(e=>{if(!controller.signal.aborted)setError(errorMessage(e));}).finally(()=>{if(!controller.signal.aborted)setBusy(false);});
    return()=>controller.abort();
  },[c.id,kind,parent?.id,category,query,page,tokens,refresh]);
  const choose=(id:string)=>{setCategory(id);setPage(1);setTokens([]);};
  const open=(item:MediaItem)=>{if(props.onBrowseSeries&&(item.type==='series'||item.type==='folder'&&!!item.seriesId)){props.onBrowseSeries(item);return;}if(item.type==='folder'||item.type==='series'){setFolders(f=>[...f,item]);choose('');setDraft('');}else props.onOpen(item);};
  const visibleItems=result.items;
  const ordered=[...categories].sort((a,b)=>Number(starred(props.library,{connectionId:c.id,kind:'category',id:b.id,title:b.name}))-Number(starred(props.library,{connectionId:c.id,kind:'category',id:a.id,title:a.name}))||a.name.localeCompare(b.name));
  return <div className="library-layout">
    <aside className="library-sidebar" aria-label={`${c.name} categories`}>
      <div className="sidebar-label">{c.name}</div>
      <div className="sidebar-label">{parent?'Browse':'Categories'}</div>
      <button className={`sidebar-link ${!category?'selected':''}`} onClick={()=>choose('')}>All {parent?'episodes':'titles'}</button>
      <div className="sidebar-categories">{ordered.map(value=><div key={value.id} className="sidebar-category"><button className={`sidebar-link ${category===value.id?'selected':''}`} onClick={()=>choose(value.id)}>{value.name}</button>{!parent&&<StarsButton value={{connectionId:c.id,kind:'category',id:value.id,title:value.name}} props={props}/>}</div>)}</div>
    </aside>
    <div className="library-main">
      <div className="library-heading"><div>{onBack&&<button className="text-button" onClick={onBack}><ArrowLeft size={17}/> All sources</button>}<span className="eyebrow">{c.name}</span><h1>{parent?.title||kinds.find(k=>k[0]===kind)?.[1]||c.name}</h1></div><RefreshButton label="Refresh library" onRefresh={()=>setRefresh(n=>n+1)}/></div>
      {folders.length>0&&<div className="library-breadcrumbs"><button className="text-button" onClick={()=>{setFolders([]);choose('');}}>Library</button>{folders.map((f,index)=><button className="text-button" key={`${f.id}:${index}`} onClick={()=>{setFolders(a=>a.slice(0,index+1));choose('');}}><ArrowRight size={14}/>{f.title}</button>)}</div>}
      <SearchBox query={draft} onChange={setDraft}/>
      {error&&<div className="form-error" role="alert">{error}</div>}
      {busy?<Busy/>:visibleItems.length?<Grid items={visibleItems} props={props} onOpen={open}/>:!error&&<Empty title="No titles here">Choose another category or search.</Empty>}
      {(page>1||result.hasMore||result.nextPageToken)&&<div className="pagination"><button className="button ghost" disabled={page===1||busy} onClick={()=>setPage(p=>p-1)}><ChevronLeft size={16}/>Previous</button><span>Page {page}</span><button className="button ghost" disabled={busy||!result.hasMore&&!result.nextPageToken} onClick={()=>{if(result.nextPageToken)setTokens(t=>{const a=[...t];a[page]=result.nextPageToken!;return a;});setPage(p=>p+1);}}>Next<ArrowRight size={16}/></button></div>}
    </div>
  </div>;
}

export default function LibraryBrowser({mode,selectedConnection,initialParent,initialKind,initialCategory, ...props}:Props&{mode:LibraryMode;selectedConnection:Connection|null;initialParent?:MediaItem;initialKind?:string;initialCategory?:string}) {
  const sources=useMemo(()=>librarySources(props.connections),[props.connections]);
  const [filterId,setFilterId]=useState(''),[draft,setDraft]=useState(props.query),[query,setQuery]=useState(props.query),[refresh,setRefresh]=useState(0),[detail,setDetail]=useState<LibraryShelf|null>(null);
  const lastRefresh=useRef(refresh);
  const [shelves,setShelves]=useState<Record<string,LibraryShelf[]>>({}),[errors,setErrors]=useState<Record<string,string>>({}),[pending,setPending]=useState<string[]>([]);
  useEffect(()=>{const t=setTimeout(()=>setQuery(draft),300);return()=>clearTimeout(t);},[draft]);
  useEffect(()=>setDraft(props.query),[props.query]);
  useEffect(()=>{
    if(mode==='catalog')return;
    const force=refresh!==lastRefresh.current;lastRefresh.current=refresh;
    const controller=new AbortController(), available=sources.filter(c=>!filterId||c.id===filterId);
    setShelves(previous=>Object.fromEntries(available.filter(c=>previous[c.id]).map(c=>[c.id,previous[c.id]])));setErrors({});setPending(available.map(c=>c.id));
    for(const c of available) void unifiedShelves(c,mode,<T,>(path:string,signal:AbortSignal)=>api<T>(path,undefined,undefined,signal),controller.signal,force).then(rows=>{if(!controller.signal.aborted){if(force)invalidateHomePreview(c.id);setShelves(s=>({...s,[c.id]:rows}));}}).catch(e=>{if(!controller.signal.aborted)setErrors(s=>({...s,[c.id]:errorMessage(e)}));}).finally(()=>{if(!controller.signal.aborted)setPending(p=>p.filter(id=>id!==c.id));});
    return()=>controller.abort();
  },[mode,sources,filterId,refresh]);
  // Typing in the search box searches the addon catalogs themselves, not just the rows already loaded.
  const [found,setFound]=useState<Record<string,LibraryShelf[]>>({}),[searching,setSearching]=useState<string[]>([]),[searchErrors,setSearchErrors]=useState<Record<string,string>>({});
  const searchQuery=query.trim();
  useEffect(()=>{
    setFound({});setSearchErrors({});
    if(mode==='catalog'||!searchQuery){setSearching([]);return;}
    const controller=new AbortController(), available=sources.filter(c=>!filterId||c.id===filterId);
    setSearching(available.map(c=>c.id));
    for(const c of available) void searchShelves(c,mode,searchQuery,<T,>(path:string,signal:AbortSignal)=>api<T>(path,undefined,undefined,signal),controller.signal)
      .then(rows=>{if(!controller.signal.aborted)setFound(s=>({...s,[c.id]:rows}));})
      .catch(e=>{if(!controller.signal.aborted)setSearchErrors(s=>({...s,[c.id]:errorMessage(e)}));})
      .finally(()=>{if(!controller.signal.aborted)setSearching(p=>p.filter(id=>id!==c.id));});
    return()=>controller.abort();
  },[mode,sources,filterId,searchQuery]);
  if(mode==='catalog'&&selectedConnection) return <section className="page-section library-page"><SourceBrowser key={`${selectedConnection.id}:${initialParent?.id||''}:${initialKind}`} connection={selectedConnection} initialParent={initialParent} initialKind={initialKind} initialCategory={initialCategory} props={props}/></section>;
  if(detail) return <section className="page-section library-page"><SourceBrowser key={detail.id} connection={detail.connection} initialParent={detail.parent} initialKind={detail.kind} initialCategory={detail.category} props={props} onBack={()=>setDetail(null)}/></section>;
  const allShelves=sources.flatMap(c=>shelves[c.id]||[]);
  const matches=(i:MediaItem)=>!query||`${i.title} ${i.subtitle||''}`.toLowerCase().includes(query.toLowerCase());
  const visible=searchQuery?sources.flatMap(c=>found[c.id]||[]):allShelves.map(s=>({...s,items:s.items.filter(matches)})).filter(s=>s.items.length);
  const waiting=searchQuery?searching:pending, problems=searchQuery?searchErrors:errors;
  return <section className="page-section library-page"><div className="library-layout">
    <aside className="library-sidebar" aria-label="Library sources"><div className="sidebar-label">Your sources</div><button className={`sidebar-link ${!filterId?'selected':''}`} onClick={()=>setFilterId('')}>All connections</button>{sources.map(c=><button className={`sidebar-link ${filterId===c.id?'selected':''}`} key={c.id} onClick={()=>setFilterId(c.id)}><Folder size={18}/> {c.name}</button>)}</aside>
    <div className="library-main"><div className="library-heading"><div><span className="eyebrow">YOUR COLLECTION, TOGETHER</span><h1>{mode==='series'?'TV shows':'Movies'}</h1><p>Browse your collection by connection.</p></div><RefreshButton label="Refresh all libraries" onRefresh={()=>setRefresh(n=>n+1)}/></div>
      <SearchBox query={draft} onChange={setDraft}/>
      {sources.map(c=>problems[c.id]&&<div className="home-source-status" role="status" key={c.id}><div><strong>{c.name}</strong><p>{problems[c.id]}</p></div></div>)}
      {visible.map(s=><Row key={s.id} title={s.title} items={s.items} onOpen={props.onOpen} onFavorite={props.onFavorite} isSaved={i=>saved(props.library,i)} progress={i=>progress(props.library,i)} more={searchQuery?undefined:()=>setDetail(s)}/>)}
      {waiting.length>0&&<Busy label={searchQuery?`Searching ${mode==='series'?'series':'movies'} for “${searchQuery}”…`:'Loading connected libraries…'}/>}
      {!waiting.length&&!visible.length&&<Empty title={searchQuery?`No ${mode==='series'?'series':'movies'} found for “${searchQuery}”`:'No titles available'} action={searchQuery?undefined:<button className="button ghost" onClick={props.onConnect}>Connections<ArrowRight size={16}/></button>}>{searchQuery?'Try another spelling, or enable an addon with search in Connections.':'Choose a connection or library to browse.'}</Empty>}
    </div>
  </div></section>;
}
