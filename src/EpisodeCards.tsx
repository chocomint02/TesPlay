import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check, Info, Play } from "lucide-react";
import type { MediaItem } from "./types";
import { itemKey } from "./types";
import { episodePicker } from "./episodes";
import "./episode-cards.css";

/**
 * One season and episode picker for every screen: season chips above touch-sized episode cards.
 * `list` stacks wide cards (player panel, remote), `rail` scrolls cards sideways (details dialog),
 * `grid` fills the page (library). All layouts fall back to the stacked list in narrow containers.
 */
export type EpisodeCardsLayout = "list" | "rail" | "grid";

const seasonLabel = (season: number) => season === 0 ? "Specials" : `Season ${season}`;

function minutesLabel(seconds?: number) {
  if (!seconds) return "";
  const minutes = Math.max(1, Math.round(seconds / 60));
  return minutes >= 60 ? `${Math.floor(minutes / 60)}h${minutes % 60 ? ` ${minutes % 60}m` : ""}` : `${minutes} min`;
}

function airDate(value?: string) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/** Scroll only the given scroller, so opening a picker never moves the page or dialog behind it. */
function centerIn(scroller: HTMLElement | null, target: HTMLElement | null, axis: "x" | "y") {
  if (!scroller || !target) return;
  const outer = scroller.getBoundingClientRect();
  const inner = target.getBoundingClientRect();
  if (axis === "x") scroller.scrollLeft += inner.left - outer.left - (outer.width - inner.width) / 2;
  else scroller.scrollTop += inner.top - outer.top - (outer.height - inner.height) / 2;
}

function scrollParent(element: HTMLElement | null) {
  for (let node = element?.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if ((overflowY === "auto" || overflowY === "scroll") && node.scrollHeight > node.clientHeight) return node;
  }
  return null;
}

export default function EpisodeCards({ items, current, onSelect, layout = "list", disabled = false, currentLabel = "Now playing",
  progress, onDetails, revealCurrent = false }: {
  items: MediaItem[];
  current?: MediaItem;
  onSelect: (item: MediaItem) => void;
  layout?: EpisodeCardsLayout;
  disabled?: boolean;
  /** Shown on the current episode's card, such as "Now playing" or "Selected". */
  currentLabel?: string;
  /** Percent watched, when the screen knows it. */
  progress?: (item: MediaItem) => number | undefined;
  onDetails?: (item: MediaItem) => void;
  /** Scroll the surrounding panel so the current episode is visible when the picker opens. */
  revealCurrent?: boolean;
}) {
  const [browsedSeason, setBrowsedSeason] = useState<number | null>(null);
  const seasonRow = useRef<HTMLDivElement>(null);
  const cards = useRef<HTMLDivElement>(null);
  const { seasons, selected, season, episodes } = episodePicker(items, current, browsedSeason);
  const selectedKey = selected ? itemKey(selected) : "";

  useEffect(() => setBrowsedSeason(null), [current?.id, current?.connectionId]);

  // Keep the chosen season chip and current episode card in view, inside their own scrollers.
  useLayoutEffect(() => {
    const reveal = () => {
      centerIn(seasonRow.current, seasonRow.current?.querySelector<HTMLElement>('[aria-pressed="true"]') ?? null, "x");
      const active = cards.current?.querySelector<HTMLElement>('[aria-current="true"]') ?? null;
      if (!active) { if (cards.current && layout === "rail") cards.current.scrollLeft = 0; return; }
      if (layout === "rail") centerIn(cards.current, active, "x");
      else if (revealCurrent) centerIn(scrollParent(cards.current), active, "y");
    };
    reveal();
    // Dialogs open after their children lay out; measure again once the picker is on screen.
    const frame = requestAnimationFrame(reveal);
    return () => cancelAnimationFrame(frame);
  }, [season, selectedKey, layout, revealCurrent]);

  if (!items.length) return null;
  return <section className={`episode-cards episode-cards-${layout}`} aria-label="Choose a season and episode">
    {seasons.length > 1 && <div ref={seasonRow} className="episode-cards-seasons" role="group" aria-label="Seasons">
      {seasons.map(number => <button type="button" key={number} aria-pressed={season === number}
        onClick={() => setBrowsedSeason(number)}>{seasonLabel(number)}</button>)}
    </div>}
    {seasons.length === 1 && <h3 className="episode-cards-season-title">{seasonLabel(season)}</h3>}
    <div ref={cards} className="episode-cards-list" role="list" aria-label={`${seasonLabel(season)} episodes`}>
      {episodes.map((item, index) => {
        const number = item.episodeNumber ?? index + 1;
        const isCurrent = itemKey(item) === selectedKey;
        const percent = progress?.(item);
        const watched = !!item.watched || (percent ?? 0) >= 97;
        const title = item.title && item.title !== item.subtitle ? item.title : `Episode ${number}`;
        const meta = [minutesLabel(item.duration), airDate(item.publishedAt)].filter(Boolean).join(" · ");
        return <div role="listitem" key={itemKey(item)} className={`episode-card${isCurrent ? " current" : ""}${watched ? " watched" : ""}`}>
          <button type="button" className="episode-card-main" disabled={disabled} aria-current={isCurrent || undefined}
            aria-label={`${seasonLabel(season)}, episode ${number}: ${title}${isCurrent ? `, ${currentLabel.toLowerCase()}` : ""}${watched ? ", watched" : ""}`}
            onClick={() => onSelect(item)}>
            <span className="episode-card-thumb" aria-hidden="true">
              <span className="episode-card-fallback">{number}</span>
              {item.poster && <img src={item.poster} alt="" loading="lazy" decoding="async" onError={event => { event.currentTarget.hidden = true; }}/>}
              <span className="episode-card-badge">E{number}</span>
              {isCurrent && <span className="episode-card-now"><Play size={12} fill="currentColor"/>{currentLabel}</span>}
              {watched && !isCurrent && <span className="episode-card-watched"><Check size={13} strokeWidth={3}/></span>}
              {!!percent && percent > 0 && percent < 97 && <span className="episode-card-progress"><i style={{ width: `${percent}%` }}/></span>}
            </span>
            <span className="episode-card-text">
              <strong>{title}</strong>
              {meta && <span className="episode-card-meta">{meta}</span>}
              {item.description && <span className="episode-card-overview">{item.description}</span>}
            </span>
          </button>
          {onDetails && <button type="button" className="episode-card-info" aria-label={`Information about ${title}`}
            onClick={() => onDetails(item)}><Info size={16}/></button>}
        </div>;
      })}
    </div>
  </section>;
}
