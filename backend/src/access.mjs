import { HttpError, snowflake } from "./config.mjs";
import { run } from "./db.mjs";

export const ownerByline = "Gatto_Gamer178";

export async function seedEditors(db, config) {
  for (const actor of config.editors) {
    if (actor === config.owner) continue;
    await db.run("INSERT OR IGNORE INTO editor_grants VALUES(?,?,?,?,?,?)",
      actor, "", config.local ? "Editor di prova" : "", 1, Date.now(), config.owner);
  }
}

export async function approvedAuthors(db) {
  const editors = await db.all("SELECT DISTINCT byline FROM editor_grants WHERE active=1 AND byline<>'' ORDER BY byline");
  return [...new Set([ownerByline, ...editors.map(({ byline }) => byline)])];
}

function name(input) {
  if (input === undefined) return "";
  if (typeof input !== "string" || input.length > 72 ||
      /[^\p{L}\p{M}\p{N} ._'’·-]/u.test(input)) throw new HttpError(400, "Nome non valido.");
  return input.trim();
}

export function mountAccess(app, config, db, auth) {
  const base = "/api/studio/access";
  app.get(base, auth.session, auth.owner, async (_req, res) => {
    res.json(await db.all("SELECT actor,label,byline,active,changed FROM editor_grants ORDER BY active DESC,changed DESC"));
  });
  app.put(base + "/:actor", auth.session, auth.csrf, auth.owner, async (req, res) => {
    const { actor } = req.params;
    if (!snowflake.test(actor) || actor === config.owner) throw new HttpError(400, "ID Editor non valido o riservato.");
    const { active, label, byline } = req.body ?? {};
    if (typeof active !== "boolean") throw new HttpError(400, "Stato non valido.");
    const now = Date.now();
    const commands = [
      run(`INSERT INTO editor_grants VALUES(?,?,?,?,?,?) ON CONFLICT(actor) DO UPDATE SET
        label=excluded.label,byline=excluded.byline,active=excluded.active,
        changed=excluded.changed,changed_by=excluded.changed_by`,
      actor, name(label), name(byline), Number(active), now, req.identity.id),
      run("INSERT INTO editor_audit VALUES(?,?,?,?)", actor, req.identity.id, now, Number(active)),
    ];
    if (!active) commands.push(run("DELETE FROM sessions WHERE actor=? AND purpose='studio'", actor));
    await db.batch(commands);
    res.sendStatus(204);
  });
}
