import { rateLimit } from "express-rate-limit";
import {
  cleanText,
  hashPassword,
  httpError,
  validateEmail,
  validatePassword,
  verifyPassword,
} from "./security.js";
import { validateGrants } from "./access.js";
import { validateUsername } from "./auth-context.js";
import {
  validatePlayerPreferences,
  defaultPlayerPreferences,
} from "./player-preferences.js";
export function registerAccountRoutes(
  app,
  { store, requireOwner, qrAuth, remote },
) {
  // Wrong current passwords count toward the same budget as sign-in attempts,
  // so a left-open browser cannot be used to guess the owner password.
  const passwordLimit = rateLimit({
    windowMs: 15 * 60_000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    message: { error: "Too many password attempts. Try again in 15 minutes." },
  });
  app.post(
    "/api/account/password",
    requireOwner,
    passwordLimit,
    async (req, res) => {
      const current = req.body?.currentPassword;
      if (typeof current !== "string" || !current)
        throw httpError(400, "Enter your current password.");
      const next = validatePassword(req.body?.newPassword);
      if (!(await verifyPassword(current, store.passwordHash(req.user.id))))
        throw httpError(403, "Your current password is incorrect.");
      if (next === current)
        throw httpError(400, "Choose a password you are not using now.");
      const ended = store.changePassword(
        req.user.id,
        await hashPassword(next),
        req.session.id,
      );
      for (const id of ended) remote?.closeSession(id);
      qrAuth.revokeUser(req.user.id);
      res.json({ ok: true, endedSessions: ended.length });
    },
  );
  app.use("/api/accounts", requireOwner);
  app.get("/api/accounts", (req, res) =>
    res.json({ accounts: store.listAccounts() }),
  );
  app.post("/api/accounts", async (req, res) => {
    const name = cleanText(req.body?.name, "Name", 60),
      username =
        req.body?.username === undefined
          ? undefined
          : validateUsername(req.body.username),
      email = username ? undefined : validateEmail(req.body?.email),
      password = validatePassword(req.body?.password);
    const grants = validateGrants(
      req.body?.grants || [],
      store.listConnections(req.user.id),
    );
    const playbackDefaults =
      req.body?.playbackDefaults === undefined
        ? defaultPlayerPreferences
        : validatePlayerPreferences(req.body.playbackDefaults);
    const account = store.createMember({
      name,
      email,
      username,
      passwordHash: await hashPassword(password),
      grants,
      playbackDefaults,
    });
    res.status(201).json({ account });
  });
  app.patch("/api/accounts/:id", async (req, res) => {
    const update = {};
    if (req.body?.name !== undefined)
      update.name = cleanText(req.body.name, "Name", 60);
    if (req.body?.disabled !== undefined) {
      if (typeof req.body.disabled !== "boolean")
        throw httpError(400, "Choose whether this account is enabled.");
      update.disabled = req.body.disabled;
    }
    if (req.body?.grants !== undefined)
      update.grants = validateGrants(
        req.body.grants,
        store.listConnections(req.user.id),
      );
    if (req.body?.password !== undefined)
      update.passwordHash = await hashPassword(
        validatePassword(req.body.password),
      );
    store.updateMember(req.params.id, update);
    if (update.passwordHash || update.disabled)
      qrAuth.revokeUser(req.params.id);
    res.json({ accounts: store.listAccounts() });
  });
  app.delete("/api/accounts/:id", (req, res) => {
    store.deleteMember(req.params.id);
    qrAuth.revokeUser(req.params.id);
    res.json({ ok: true });
  });
}
