import { lazy, Suspense, useEffect, useState } from "react";
import { ArrowLeft, Search, SlidersHorizontal } from "lucide-react";
import { Busy, ConnectorLogo, Empty } from "./components";
import GlobalSearch from "./GlobalSearch";
import type { Connection, Library, MediaItem, Starred } from "./types";
const LibraryBrowser = lazy(() => import("./LibraryBrowser"));
const RemoteEpisodes = lazy(() => import("./RemoteEpisodes"));
export default function RemoteLibrary({
  connections,
  library,
  onOpen,
  onFavorite,
  onStar,
  onControls,
}: {
  connections: Connection[];
  library: Library;
  onOpen: (item: MediaItem) => void;
  onFavorite: (item: MediaItem) => void;
  onStar: (value: Starred) => void;
  onControls?: () => void;
}) {
  const [source, setSource] = useState<Connection | null>(
      () => connections[0] || null,
    ),
    [parent, setParent] = useState<MediaItem | undefined>(),
    [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const sources = connections;
  useEffect(() => {
    if (!source && connections.length) setSource(connections[0]);
  }, [source, connections]);
  const open = (item: MediaItem) => {
    if (item.type === "folder" || item.type === "series") {
      setSource(connections.find((c) => c.id === item.connectionId) || null);
      setParent(item);
      setQuery("");
      setSearch("");
    } else onOpen(item);
  };
  return (
    <section className="remote-library" aria-label="Screen library">
      <div className="remote-library-heading">
        <div>
          <span className="eyebrow">PLAY ON YOUR SCREEN</span>
          <h1>Find your next watch.</h1>
        </div>
        {onControls && (
          <button className="button ghost small" onClick={onControls}>
            <SlidersHorizontal size={18} />
            Controls
          </button>
        )}
      </div>
      <form
        className="inline-search"
        onSubmit={(e) => {
          e.preventDefault();
          setQuery(search.trim());
        }}
      >
        <Search size={18} />
        <input
          aria-label="Search screen library"
          placeholder="Search all your content"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            if (!e.target.value) setQuery("");
          }}
        />
        <button className="button ghost small">Search</button>
      </form>
      <nav
        className="remote-source-buttons"
        aria-label="Screen content sources"
      >
        {sources.map((c) => (
          <button
            aria-pressed={
              source?.id === c.id
            }
            key={c.id}
            onClick={() => {
              setSource(c);
              setParent(undefined);
              setSearch("");
              setQuery("");
            }}
          >
            <ConnectorLogo type={c.type} />
            <span>
              {c.name}
            </span>
          </button>
        ))}
      </nav>
      <Suspense fallback={<Busy label="Loading your library…" />}>
        {query ? (
          <GlobalSearch
            query={query}
            connections={connections}
            library={library}
            onOpen={open}
            onFavorite={onFavorite}
          />
        ) : source &&
          parent &&
          (parent.type === "series" ||
            (parent.type === "folder" && !!parent.seriesId)) ? (
          <section>
            <div className="remote-series-heading">
              <button
                type="button"
                className="icon-button"
                aria-label="Back to library"
                onClick={() => setParent(undefined)}
              >
                <ArrowLeft size={20} />
              </button>
              <h2>{parent.title}</h2>
            </div>
            <RemoteEpisodes
              key={`${source.id}:${parent.id}`}
              item={parent}
              onSelect={onOpen}
            />
          </section>
        ) : source ? (
          <LibraryBrowser
            key={`${source.id}:${parent?.id || ""}`}
            mode="catalog"
            selectedConnection={source}
            initialParent={parent}
            connections={connections}
            library={library}
            query=""
            onOpen={open}
            onBrowseSeries={(item) => setParent(item)}
            onFavorite={onFavorite}
            onStar={onStar}
            onConnect={() => {}}
          />
        ) : (
          <Empty title="Select a source">
            Choose a library above. Titles play on the paired screen.
          </Empty>
        )}
      </Suspense>
    </section>
  );
}
