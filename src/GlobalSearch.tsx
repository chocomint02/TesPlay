import {useEffect,useState,useRef} from 'react';
import {api,errorMessage} from './api';
import {Busy,Card,Empty} from './components';
import {itemKey} from './types';
import type {Connection,Library,MediaItem} from './types';
import {searchConnection} from './global-search';
import type {SearchGroup} from './global-search';
export default function GlobalSearch({query,connections,library,onOpen,onFavorite,kind,embedded=false}:{query:string;connections:Connection[];library:Library;onOpen:(item:MediaItem)=>void;onFavorite:(item:MediaItem)=>void;kind?:'movie'|'series';embedded?:boolean}) {
 const currentQuery=useRef(query);currentQuery.current=query;
 const moreController=useRef<AbortController|null>(null);
 const [groups,setGroups]=useState<SearchGroup[]>([]),[pending,setPending]=useState<string[]>([]),[loadingMore,setLoadingMore]=useState<string|null>(null);
 useEffect(()=>{
   const controller=new AbortController();moreController.current?.abort();setLoadingMore(null);setGroups([]);setPending(connections.map(c=>c.id));
   for(const c of connections)void searchConnection(c,query,<T,>(path:string,signal:AbortSignal)=>api<T>(path,undefined,undefined,signal),controller.signal)
     .then(rows=>{if(!controller.signal.aborted)setGroups(g=>[...g,...rows]);})
     .catch(e=>{if(!controller.signal.aborted)setGroups(g=>[...g,{id:c.id,title:c.name,connection:c,items:[],path:'',page:1,error:errorMessage(e)}]);})
     .finally(()=>{if(!controller.signal.aborted)setPending(p=>p.filter(id=>id!==c.id));});
   return()=>{controller.abort();moreController.current?.abort();};
 },[connections,query]);
 const more=async(group:SearchGroup)=>{
   const originalQuery=query,controller=new AbortController();moreController.current?.abort();moreController.current=controller;setLoadingMore(group.id);
   try{const path=group.path+`&${group.nextPageToken?`pageToken=${encodeURIComponent(group.nextPageToken)}`:`page=${group.page+1}`}`;const result=await api<{items:MediaItem[];hasMore?:boolean;nextPageToken?:string|null}>(path,undefined,undefined,controller.signal);if(currentQuery.current!==originalQuery||controller.signal.aborted)return;setGroups(rows=>rows.map(row=>row.id===group.id?{...row,...result,items:[...row.items,...result.items],page:group.page+1,error:undefined}:row));}
   catch(e){if(controller.signal.aborted||currentQuery.current!==originalQuery)return;setGroups(rows=>rows.map(row=>row.id===group.id?{...row,error:errorMessage(e)}:row));}finally{if(!controller.signal.aborted&&currentQuery.current===originalQuery)setLoadingMore(null);}
 };
 const favorites=new Set([...library.favorites,...(library.queue||[])].map(itemKey));
 const ordered=connections.flatMap(c=>groups.filter(g=>g.connection.id===c.id&&(!kind||!g.kind||g.kind===kind)&&(!embedded||g.items.length||g.error)));
 return <section className={embedded?"global-results":"page-section global-results"} aria-label="Search results">{!embedded&&<div className="page-heading"><div><h1>Results for “{query}”</h1></div></div>}{ordered.map(group=><section className="search-source" key={group.id}><h2>{group.title}</h2>{group.error&&<p className="form-error" role="status">{group.error}</p>}{group.items.length?<><div className="catalog-grid">{group.items.map(item=><Card key={itemKey(item)} item={item} onOpen={onOpen} onFavorite={onFavorite} saved={favorites.has(itemKey(item))}/>)}</div></>:!group.error&&<p className="form-help">No matching titles in this library.</p>}{(group.hasMore||group.nextPageToken)&&<button className="button ghost small" disabled={loadingMore===group.id} onClick={()=>void more(group)}>{loadingMore===group.id?'Loading…':'More results'}</button>}</section>)}{!!pending.length&&<Busy label="Searching your connections…"/>}{embedded&&!pending.length&&connections.length>0&&!ordered.length&&<Empty title={`No results for “${query}”`}>Try another spelling, or a different type.</Empty>}{!connections.length&&<Empty title="No connections to search">Connect a source or ask your server owner to share one.</Empty>}</section>;
}
