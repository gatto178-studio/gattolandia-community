import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { AuthorizationCode } from "simple-oauth2";
import { parse as cookies, serialize } from "cookie";
import { HttpError, localActors, snowflake } from "./config.mjs";

export const hash = (value) => createHash("sha256").update(value).digest("hex");
export const sign = (secret, value) => createHmac("sha256", secret).update(value).digest("hex");
export const random = () => randomBytes(32).toString("base64url");
export const equal = (first, second) => typeof first === "string" && typeof second === "string" &&
  Buffer.byteLength(first) === Buffer.byteLength(second) &&
  timingSafeEqual(Buffer.from(first), Buffer.from(second));

export async function consumeLimit(db, id, duration, max) {
  const now = Date.now();
  const window = Math.floor(now / duration);
  const row = await db.get(`INSERT INTO rates(id,count,expires) VALUES(?,1,?)
    ON CONFLICT(id) DO UPDATE SET count = min(count+1, ?)
    RETURNING count`, `${id}:${window}`, (window + 1) * duration, max + 1);
  if (row.count > max) throw new HttpError(429, "Troppi tentativi. Riprova più tardi.");
}

export function security(config, db) {
  const cookie = (key) => config.local ? key + "_" + config.port : "__Host-" + key;
  const options = { httpOnly: true, secure: !config.local, sameSite: "lax", path: "/" };
  const cookieValue = (req, key) => cookies(req.headers.cookie || "")[cookie(key)];
  const set = (res, key, value, maxAge) => res.append("Set-Cookie", serialize(cookie(key), value, { ...options, maxAge }));
  const role = async (actor) => actor === config.owner ? "owner" :
    (await db.get("SELECT active FROM editor_grants WHERE actor=?", actor))?.active ? "editor" : null;
  const origin = (req, expected) => {
    if (!expected.includes(req.get("Origin"))) throw new HttpError(403, "Origine non consentita.");
  };
  const client = config.oauth ? new AuthorizationCode({
    client: { id: config.env.DISCORD_CLIENT_ID, secret: config.env.DISCORD_CLIENT_SECRET },
    auth: { tokenHost: "https://discord.com", tokenPath: "/api/oauth2/token", authorizePath: "/oauth2/authorize" },
    options: { authorizationMethod: "body" },
    http: { timeout: 8000, retry: { limit: 0 } },
  }) : null;
  const callback = config.api + "/auth/discord/callback";

  const sessionKey = (purpose) => purpose === "studio" ? "gatto_session" : "gatto_follower";
  function requireSession(purpose) {
    return async (req, _res, next) => {
      const token = cookieValue(req, sessionKey(purpose));
      const actor = token && await db.get("SELECT * FROM sessions WHERE token=? AND purpose=? AND expires>?", hash(token), purpose, Date.now());
      const permission = actor && (purpose === "studio" ? await role(actor.actor) : "follower");
      if (!permission) throw new HttpError(401, "Sessione assente o accesso revocato.");
      req.identity = { id: actor.actor, role: permission, csrf: actor.csrf, token: actor.token };
      next();
    };
  }
  const session = requireSession("studio");
  const follower = requireSession("follower");

  function csrf(req, _res, next) {
    origin(req, [config.api]);
    if (!equal(req.get("X-CSRF-Token"), req.identity.csrf)) throw new HttpError(403, "Verifica CSRF fallita.");
    next();
  }

  function owner(req, _res, next) {
    if (req.identity.role !== "owner") throw new HttpError(403, "Operazione riservata al fondatore.");
    next();
  }

  async function login(req, res, actor, purpose) {
    if (typeof actor !== "string" || !snowflake.test(actor) || (purpose === "studio" && !await role(actor))) {
      throw new HttpError(403, "Questo utente Discord non è autorizzato.");
    }
    const token = random();
    const previous = cookieValue(req, sessionKey(purpose));
    const age = 8 * 60 * 60;
    if (previous) await db.run("DELETE FROM sessions WHERE token=? AND purpose=?", hash(previous), purpose);
    await db.run("INSERT INTO sessions(token,actor,csrf,expires,purpose) VALUES(?,?,?,?,?)",
      hash(token), actor, random(), Date.now() + age * 1000, purpose);
    set(res, sessionKey(purpose), token, age);
  }

  function mount(app) {
    app.get("/auth/discord", async (req, res) => {
      if (!client) throw new HttpError(503, "Accesso Discord disattivato.");
      const purpose = req.query.scopo === "aggiornamenti" ? "follower" : "studio";
      if (purpose === "follower" && !config.newsletter) throw new HttpError(503, "Iscrizioni non attive.");
      await consumeLimit(db, "oauth:" + sign(config.secret, req.clientIP), 900000, 30);
      const state = random();
      const binding = random();
      await db.run("INSERT INTO oauth_states(state,binding,expires,purpose) VALUES(?,?,?,?)", hash(state), hash(binding), Date.now() + 600000, purpose);
      set(res, "gatto_oauth", binding, 600);
      res.redirect(client.authorizeURL({ redirect_uri: callback, scope: "identify", state }));
    });

    app.get("/auth/discord/callback", async (req, res) => {
      if (!client) throw new HttpError(503, "Accesso Discord disattivato.");
      const { state, code } = req.query;
      const binding = cookieValue(req, "gatto_oauth");
      const pending = typeof state === "string" && typeof code === "string" && binding &&
        await db.get("DELETE FROM oauth_states WHERE state=? AND binding=? AND expires>? RETURNING purpose",
          hash(state), hash(binding), Date.now());
      if (!pending) throw new HttpError(403, "Tentativo OAuth scaduto o non valido.");
      if (pending.purpose === "follower" && !config.newsletter) throw new HttpError(503, "Iscrizioni non attive.");
      set(res, "gatto_oauth", "", 0);
      let profile;
      try {
        const { token } = await client.getToken({ code, redirect_uri: callback });
        const response = await fetch("https://discord.com/api/v10/users/@me", {
          redirect: "error", signal: AbortSignal.timeout(8000),
          headers: { Authorization: `Bearer ${token.access_token}` },
        });
        if (!response.ok) throw new Error();
        profile = await response.json();
      } catch {
        throw new HttpError(502, "Discord non ha completato l’accesso. Riprova.");
      }
      await login(req, res, profile.id, pending.purpose);
      res.redirect(303, pending.purpose === "studio" ? "/admin/" : "/iscrizioni/");
    });

    if (config.local) {
      app.post("/auth/local/follower", async (req, res) => {
        origin(req, [config.api]);
        if (!config.newsletter || !Object.hasOwn(localActors, req.body?.actor)) throw new HttpError(400, "Profilo locale non valido.");
        await login(req, res, localActors[req.body.actor], "follower");
        res.sendStatus(204);
      });
      app.post("/auth/local", async (req, res) => {
        origin(req, [config.api]);
        if (!Object.hasOwn(localActors, req.body?.actor)) throw new HttpError(400, "Profilo locale non valido.");
        await login(req, res, localActors[req.body.actor], "studio");
        res.sendStatus(204);
      });
    }

    app.post("/auth/logout", session, csrf, async (req, res) => {
      await db.run("DELETE FROM sessions WHERE token = ?", req.identity.token);
      set(res, "gatto_session", "", 0);
      res.sendStatus(204);
    });
  }

  return { mount, session, follower, csrf, owner };
}
