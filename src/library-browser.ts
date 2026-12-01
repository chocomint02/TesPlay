import type { Connection, MediaItem } from './types';
export type CatalogResult = { items: MediaItem[]; categories?: {id:string;name:string}[]; hasMore?:boolean; nextPageToken?:string };
export type LibraryShelf = {id:string;title:string;connection:Connection;items:MediaItem[];parent?:MediaItem;kind:string;category?:string};
export type LibraryMode = 'movies'|'series'|'catalog';
type Request = <T>(path:string,signal:AbortSignal)=>Promise<T>;

export function librarySources(connections:Connection[]):Connection[] {
  return connections.filter(c=>c.type==='stremio');
}

/** One shelf per Stremio catalog of the requested kind. */
export async function unifiedShelves(c:Connection,mode:LibraryMode,request:Request,signal:AbortSignal,force=false):Promise<LibraryShelf[]> {
  const kind=mode==='series'?'series':'movie';
  if(c.type!=='stremio'||c.access&&!c.access.kinds.includes(kind)) return [];
  const shelf=(id:string,title:string,items:MediaItem[],parent?:MediaItem,wanted=kind):LibraryShelf=>({id:`${c.id}:${id}`,title,connection:c,items,parent,kind:wanted});
  const { catalogs } = await request<{catalogs:{id:string;name:string;type:string}[]}>(`/stremio/${c.id}/catalogs?kind=${kind}`, signal);
  const results = await Promise.allSettled(catalogs.slice(0, 12).map(async entry => {
    const result = await request<CatalogResult>(`/catalog?${new URLSearchParams({connectionId:c.id,kind,category:entry.id,limit:'12',...(force?{refresh:'1'}:{})})}`,signal);
    return {...shelf(entry.id,entry.name,result.items),category:entry.id};
  }));
  signal.throwIfAborted();
  if (results.length && results.every(r=>r.status==='rejected')) throw (results[0] as PromiseRejectedResult).reason;
  return results.flatMap(r=>r.status==='fulfilled'?[r.value]:[]);
}

/** Search every Stremio catalog of the requested kind that supports search, one shelf per catalog. */
export async function searchShelves(c:Connection,mode:LibraryMode,query:string,request:Request,signal:AbortSignal):Promise<LibraryShelf[]> {
  const kind=mode==='series'?'series':'movie';
  if(c.type!=='stremio'||c.access&&!c.access.kinds.includes(kind)) return [];
  const { catalogs } = await request<{catalogs:{id:string;name:string;type:string;kind?:string}[]}>(`/stremio/${c.id}/catalogs?${new URLSearchParams({kind,search:'1'})}`, signal);
  const results = await Promise.allSettled(catalogs.filter(entry=>(entry.kind||entry.type)===kind).slice(0, 12).map(async entry => {
    const result = await request<CatalogResult>(`/catalog?${new URLSearchParams({connectionId:c.id,kind,category:entry.id,q:query,limit:'40'})}`,signal);
    return {id:`${c.id}:search:${entry.id}`,title:entry.name,connection:c,items:result.items,kind,category:entry.id} as LibraryShelf;
  }));
  signal.throwIfAborted();
  if (results.length && results.every(r=>r.status==='rejected')) throw (results[0] as PromiseRejectedResult).reason;
  return results.flatMap(r=>r.status==='fulfilled'&&r.value.items.length?[r.value]:[]);
}
