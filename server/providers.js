import { registerStremioRoutes } from './stremio.js';
import { createMediaService, providerError } from "./media.js";

/** TesPlay now serves Stremio addons only. Every provider route belongs to stremio.js. */
export function registerProviderRoutes(app, ctx, dependencies = {}) {
  const media = ctx.media || createMediaService(ctx);
  registerStremioRoutes(app, { ...ctx, media }, dependencies);
  if (!ctx.media) {
    app.get(["/api/media/:token", "/api/v1/media/:token"], media.handler);
    app.post('/api/media/:token/audio-conversion', media.audioConversionHandler);
    app.delete(["/api/media/:token", "/api/v1/media/:token"], media.releaseHandler);
  }
  // stremio.js passes requests for other connection types on. Those types are no longer supported.
  const unsupported = (_req, _res, next) => next(providerError("This connection type is no longer supported. Use a Stremio connection.", 400));
  app.post("/api/connections/:id/test", unsupported);
  app.get(["/api/catalog", "/api/episodes", "/api/episodes/next", "/api/playback/options", "/api/playback"], unsupported);
}
