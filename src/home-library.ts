import type { Connection, MediaItem } from './types';
export type HomeShelf = { id: string; title: string; connectionId: string; items: MediaItem[]; parent?: MediaItem; kind?: string; category?:string };
export type HomeResult = { shelves: HomeShelf[]; issues: string[] };
export type HomeCatalog = { items: MediaItem[]; catalogs?: {id:string;name:string;type:string;kind?:string}[]; partial?: boolean };
type Request = (path: string, signal: AbortSignal) => Promise<HomeCatalog>;
const message = (e: unknown) => e instanceof Error ? e.message : 'The library could not load.';
/** Catalog key shared by Home rows, hero sources and the Home settings list. */
export const catalogKey = (connectionId: string, type: string, id: string) => `${connectionId}:${type}:${id}`.replace(/[^A-Za-z0-9._:~-]/g, '_').slice(0, 300);
export type HomeRowSetting = { key: string; hidden?: boolean; title?: string };
/** Order, hide and rename Home rows. Rows the profile has not arranged keep their addon order after arranged rows. */
export function arrangeRows<T extends { key: string; title: string }>(rows: T[], settings: HomeRowSetting[]): T[] {
  const position = new Map(settings.map((row, index) => [row.key, index]));
  const saved = new Map(settings.map(row => [row.key, row]));
  return rows
    .map((row, index) => ({ row, index, order: position.get(row.key) ?? settings.length + index }))
    .filter(({ row }) => !saved.get(row.key)?.hidden)
    .sort((a, b) => a.order - b.order || a.index - b.index)
    .map(({ row }) => { const title = saved.get(row.key)?.title; return title ? { ...row, title } : row; });
}
export type HomeCatalogEntry = { key: string; id: string; name: string; type: string };
/** Without a profile choice, Home previews the first eight catalogs in addon order. */
export const defaultHomeSelection = (entries: HomeCatalogEntry[]) => entries.slice(0, 8);

/** Small previews from every provider, without crawling an entire library. */
export async function loadHomeConnection(c: Connection, request: Request, signal: AbortSignal, force = false, select: (entries: HomeCatalogEntry[]) => HomeCatalogEntry[] = defaultHomeSelection): Promise<HomeResult> {
  const shelves: HomeShelf[] = [], issues: string[] = [];
  const shelf = (id: string, title: string, items: MediaItem[], extra = {}) => shelves.push({ id, title, connectionId: c.id, items: items.slice(0, 20), ...extra });
  const catalog = (kind = 'all', parentId = '', category = '') => request(`/catalog?${new URLSearchParams({ connectionId: c.id, kind, parentId, category, sort:'recent', limit: '20', page: '1', ...(force?{refresh:'1'}:{}) })}`, signal);
  const collect = (results: PromiseSettledResult<HomeCatalog>[], names: string[], add: (value: HomeCatalog, index: number) => void) => {
    signal.throwIfAborted();
    results.forEach((r, index) => r.status === 'fulfilled' ? add(r.value, index) : issues.push(`${names[index]}: ${message(r.reason)}`));
  };
  try {
    if (!c.configured) return { shelves, issues: ['Finish setting up this connection in Connections.'] };
    if (c.type === 'stremio') {
      const root = await request(`/stremio/${c.id}/catalogs`, signal);
      const catalogs = select((root.catalogs || []).filter(entry => !c.access || c.access.kinds.includes(entry.kind || entry.type)).map(entry => ({ ...entry, key: catalogKey(c.id, entry.type, entry.id) })));
      collect(await Promise.allSettled(catalogs.map(entry => catalog(entry.type, '', entry.id))), catalogs.map(entry=>entry.name),
        (result,index)=>shelf(catalogs[index].key,catalogs[index].name,result.items,{kind:catalogs[index].type,category:catalogs[index].id}));
    } else issues.push('This provider does not have a supported library integration.');
    signal.throwIfAborted();
    return { shelves, issues };
  } catch (e) {
    if (signal.aborted) throw e;
    return { shelves, issues: [...issues, message(e)] };
  }
}

/** Alternate providers so the featured area is not dominated by one library. */
export function homeFeatures(shelves: Pick<HomeShelf,'connectionId'|'items'>[], { series = false, limit = 6 } = {}): MediaItem[] {
  const providers = new Map<string, MediaItem[]>();
  const seen = new Set<string>();
  const date=(item:MediaItem)=>Date.parse(item.publishedAt || item.addedAt || '') || 0;
  for (const shelf of shelves) for (const item of shelf.items) {
    if (['folder','audio','live'].includes(item.type) || item.type === 'series' && !series) continue;
    const connectionId=item.connectionId || shelf.connectionId;
    const key=JSON.stringify([connectionId,item.type,item.id]);
    if(seen.has(key))continue;
    seen.add(key);
    const items=providers.get(connectionId)||[];
    items.push(item);
    providers.set(connectionId,items);
  }
  const featured:MediaItem[]=[];
  const groups=[...providers.values()].map(items=>items.sort((a,b)=>date(b)-date(a)));
  for(let index=0;featured.length<limit && groups.some(items=>index<items.length);index++) {
    for(const items of groups) {if(items[index])featured.push(items[index]);if(featured.length===limit)break;}
  }
  return featured;
}

/** Keep known shelves when a provider only returns a partial refresh. */
export function mergeHomeResult(previous:HomeResult|undefined,next:HomeResult):HomeResult {
 if(!previous || !next.issues.length)return next;
 const shelves=new Map(previous.shelves.map(shelf=>[shelf.id,shelf]));
 for(const shelf of next.shelves)shelves.set(shelf.id,shelf);
 return {...next,shelves:[...shelves.values()]};
}

// A reload reuses the browser's last successful Home preview. Provider catalogs
// are cached on the server as well; this snapshot avoids a loading interstitial.
export function readHomePreview(identity:string, c:Connection, storage:Pick<Storage,'getItem'>, variant=''):HomeResult|undefined {
  try {
    const saved=JSON.parse(storage.getItem(`tesplay:home:v1:${identity}`)||'{}')[c.id];
    if(saved?.fingerprint!==homePreviewFingerprint(c,variant)||!Array.isArray(saved.result?.shelves))return;
    if(saved.result.shelves.some((s:HomeShelf)=>s.connectionId!==c.id||typeof s.id!=='string'||typeof s.title!=='string'||!Array.isArray(s.items)||s.items.some(i=>typeof i.id!=='string'||typeof i.title!=='string')))return;
    return {shelves:saved.result.shelves,issues:[]};
  } catch { return; }
}
export function writeHomePreview(identity:string,c:Connection,result:HomeResult,storage:Pick<Storage,'getItem'|'setItem'>,variant=''):void {
  if(result.issues.length&&!result.shelves.length)return;
  try {
    const key=`tesplay:home:v1:${identity}`,saved=JSON.parse(storage.getItem(key)||'{}');
    saved[c.id]={fingerprint:homePreviewFingerprint(c,variant),result:{shelves:result.shelves,issues:[]}};
    const json=JSON.stringify(saved);if(json.length<2_000_000)storage.setItem(key,json);
  } catch { /* Private browsing and full storage still use the server catalog. */ }
}
function homePreviewFingerprint(c:Connection,variant:string):string {
  return JSON.stringify([c,variant]);
}

export function invalidateHomePreview(connectionId:string):void {
  try {
    for(let i=0;i<sessionStorage.length;i++){
      const key=sessionStorage.key(i);if(!key?.startsWith('tesplay:home:v1:'))continue;
      const saved=JSON.parse(sessionStorage.getItem(key)||'{}');delete saved[connectionId];sessionStorage.setItem(key,JSON.stringify(saved));
    }
  } catch { /* Optional browser snapshot. */ }
}
