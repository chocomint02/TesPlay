import { assertAllowed } from "./access.js";
import { cleanText, httpError, validateMediaItem } from "./security.js";
export function createLibraryContext(store, { getProfileId, getConnection, validateTransientItem }) {
  const stars = (req) =>
    store.stars(getProfileId(req)).filter((s) => {
      try {
        const c = store.visibleConnection(req.user.id, s.connectionId);
        if (
          s.kind === "section" &&
          c.access?.sections &&
          !c.access.sections.includes(s.id)
        )
          return false;
        if (
          s.kind === "category" &&
          c.access?.categories &&
          !c.access.categories.includes(s.id)
        )
          return false;
        return true;
      } catch {
        return false;
      }
    });
  function visibleLibrary(req) {
    const state = store.libraryState(getProfileId(req));
    const normalize = (i) => {
      const c = i.connectionId
        ? store.visibleConnection(req.user.id, i.connectionId)
        : null;
      return { ...i, ...(c ? { providerType: c.type } : {}) };
    };
    return {
      ...state,
      favorites: state.favorites
        .filter((i) => store.visibleItem(req.user.id, i))
        .map(normalize),
      progress: state.progress
        .filter((p) => store.visibleItem(req.user.id, p.item))
        .map((p) => ({ ...p, item: normalize(p.item) })),
      stars: stars(req),
      queue: store
        .queue(getProfileId(req))
        .filter((i) => store.visibleItem(req.user.id, i))
        .map(normalize),
    };
  }
  function ownedItem(req) {
    const item = validateMediaItem(req.body?.item);
    if (item.providerType === "remote-media") return validateTransientItem(req, item);
    if (item.connectionId) {
      const c = getConnection(req, item.connectionId);
      assertAllowed(c.access, item);
    } else if (req.user.role !== "owner")
      throw httpError(403, "Choose a title from a shared connection.");
    return item;
  }
  return { stars, visibleLibrary, ownedItem };
}

export function registerLibraryRoutes(
  app,
  { store, ctx, getProfileId, visibleLibrary, ownedItem },
) {
  app.get("/api/library/state", (req, res) => res.json(visibleLibrary(req)));
  function verifyProfile(req) {
    if (
      req.body?.profileId !== undefined &&
      req.body.profileId !== getProfileId(req)
    )
      throw httpError(
        409,
        "The active profile changed. Try again in this profile.",
      );
  }
  app.post("/api/library/favorites", (req, res) => {
    verifyProfile(req);
    const item = ownedItem(req);
    if (item.providerType === "remote-media") throw httpError(400, "Temporary videos stay in your phone remote until it disconnects.");
    res.json({
      favorites: store.toggleFavorite(getProfileId(req), item),
    });
  });
  app.post("/api/library/progress", async (req, res) => {
    if (
      req.body?.profileId !== undefined &&
      req.body.profileId !== getProfileId(req)
    )
      throw httpError(
        409,
        "The active profile changed. Reopen the title to continue.",
      );
    const item = ownedItem(req);
    const { seconds, duration } = req.body;
    if (
      !Number.isFinite(seconds) ||
      !Number.isFinite(duration) ||
      seconds < 0 ||
      duration < 0 ||
      seconds > 604800 ||
      duration > 604800 ||
      (duration > 0 && seconds > duration + 5)
    )
      throw httpError(
        400,
        "Playback progress must be a valid position and duration in seconds.",
      );
    // Phone uploads and pasted links expire with their pairing, so do not save
    // them as library history entries that can no longer be opened.
    if (item.providerType === "remote-media") return res.json({ ok: true });
    store.saveProgress(getProfileId(req), item, seconds, duration);
    res.json({ ok: true });
  });
  app.post("/api/library/stars", (req, res) => {
    verifyProfile(req);
    const value = req.body;
    if (value?.kind !== "category")
      throw httpError(400, "Choose a catalog to star.");
    const c = ctx.getConnection(req, value.connectionId);
    const id = cleanText(value.id, "Star ID", 200),
      title = cleanText(value.title, "Star name", 200);
    if (c.type !== "stremio") throw httpError(400, "Choose a Stremio catalog.");
    res.json({
      stars: store.toggleStar(getProfileId(req), {
        connectionId: c.id,
        kind: value.kind,
        id,
        title,
      }),
    });
  });
  app.post("/api/library/queue", (req, res) => {
    verifyProfile(req);
    const action = req.body?.action;
    const item = action === "clear" ? null : ownedItem(req);
    if (item?.providerType === "remote-media") throw httpError(400, "Temporary videos cannot be saved to a playlist. Play them from your phone remote.");
    if (item && ["series", "folder"].includes(item.type))
      throw httpError(400, "Choose a playable title for your queue.");
    store.updateQueue(getProfileId(req), action, item);
    res.json({ queue: visibleLibrary(req).queue });
  });
}
