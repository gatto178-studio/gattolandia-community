import { randomUUID } from "node:crypto";
import { HttpError, publicOrigin, refPattern } from "./config.mjs";
import { escape } from "./content.mjs";
import { consumeLimit, equal, hash, sign } from "./security.mjs";
import { run } from "./db.mjs";
import { ensureRemoteResult, marker, RemoteError } from "./integrations.mjs";

const day = 86400_000;
const articlePattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const buttonText = { confirm: "Conferma iscrizione", unsubscribe: "Disiscriviti" };

const token = (generation, kind) => hash(`newsletter:${kind}:${generation}`);
const url = (config, generation, kind) => `${config.api}/iscrizioni/${kind}/${token(generation, kind)}`;

function document(title, content) {
  return `<!doctype html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex,nofollow"><title>${title} · Gattolandia</title>
  <link rel="icon" href="/studio/isola.webp" type="image/webp"><link rel="stylesheet" href="/studio/css/site.css">
  <link rel="stylesheet" href="/studio/admin.css"></head><body class="studio-login"><main class="login-panel">
  <p class="eyebrow">Segui gli aggiornamenti</p><h1>${title}</h1>${content}</main></body></html>`;
}

function announcement(input) {
  const values = {};
  for (const [key, max] of [["title", 85], ["body", 700], ["article", 75]]) {
    if (typeof input?.[key] !== "string" || input[key].length > max) throw new HttpError(400, "Campi annuncio non validi.");
    values[key] = input[key].replace(/[<>@`\p{Cf}]/gu, "").replace(/(?:https?:\/\/|www\.|discord\.gg\/)\S+/gi, "").trim();
  }
  if (values.article && !articlePattern.test(values.article)) throw new HttpError(400, "Scegli un articolo del Diario.");
  return values;
}

async function liveArticles(db) {
  const live = await db.get("SELECT catalog FROM releases WHERE status='online' ORDER BY created DESC LIMIT 1");
  return live ? JSON.parse(live.catalog).map(({ doc }) => ({ slug: doc.slug, title: doc.title })) : [];
}

export function contentFor(config, row, notice) {
  const unsubscribe = row.generation ? url(config, row.generation, "unsubscribe") : config.api + "/iscrizioni/";
  const markerText = marker(row.id);
  if (row.kind === "test") {
    return {
      embeds: [{ title: "Conferma iscrizione", description: "Conferma dal pulsante qui sotto solo dopo aver ricevuto questo DM. Puoi disiscriverti in qualsiasi momento.",
        color: 0x318e91, footer: { text: markerText } }],
      components: [{ type: 1, components: [
        { type: 2, style: 5, label: "Conferma iscrizione", url: url(config, row.generation, "confirm") },
        { type: 2, style: 5, label: "Disiscriviti", url: unsubscribe },
      ] }],
      allowed_mentions: { parse: [], users: [], roles: [], replied_user: false },
    };
  }
  const components = [];
  if (notice.article) {
    const root = config.local ? config.api + "/local/site" : publicOrigin;
    components.push({ type: 2, style: 5, label: "Leggi l’articolo", url: `${root}/diario/${notice.article}.html` });
  }
  if (row.kind === "announcement") components.push({ type: 2, style: 5, label: "Disiscriviti", url: unsubscribe });
  return {
    embeds: [{
      title: clippedTitle(`${row.kind === "preview" ? "PROVA · " : ""}${notice.title}`),
      description: String(notice.body).slice(0, 4096), color: 0x536d78,
      footer: { text: markerText },
    }],
    ...(components.length ? { components: [{ type: 1, components }] } : {}),
    allowed_mentions: { parse: [], users: [], roles: [], replied_user: false },
  };
}

const clippedTitle = (value) => value.slice(0, 256);

function previewFor(config, row, notice) {
  const message = contentFor(config, row, notice);
  const embed = message.embeds[0];
  const actions = (message.components || []).flatMap((item) => item.components.map((button) => button.label));
  return [embed.title, embed.description, ...actions.map((label) => `[${label}]`)].filter(Boolean).join("\n\n");
}

export function mountNewsletter(app, config, db, auth, express) {
  const enabled = (_req, _res, next) => {
    if (!config.newsletter) throw new HttpError(503, "Iscrizioni e annunci non attivi.");
    next();
  };
  app.get("/iscrizioni/", (_req, res) => {
    const signIn = !config.newsletter ? "<p>Le iscrizioni non sono ancora attive.</p>" : config.local ?
      '<p>Ambiente simulato. Usa solo dati di prova.</p><div class="studio-controls"><button class="studio-button" data-login="subscriber">Simula iscritto</button><button class="studio-button" data-login="blocked">Simula DM bloccato</button></div>' :
      '<a class="button outline" href="/auth/discord?scopo=aggiornamenti">Accedi con Discord</a>';
    res.type("html").send(document("Aggiornamenti via Discord", `${signIn}
      <p>Ricevi solo gli annunci scelti dal team. Per iscriverti, richiedi il DM di prova e conferma di averlo ricevuto. Puoi revocare l’iscrizione da questa pagina o dal link negli annunci. <a href="${config.local ? "/privacy.html" : publicOrigin + "/privacy.html"}">Come trattiamo i dati</a>.</p>
      <section id="follower-actions" hidden>
      <label class="studio-check"><input id="opt-in" type="checkbox"> Desidero ricevere gli annunci di Gattolandia via DM.</label>
      <div class="studio-controls"><button type="button" class="button primary" id="test-dm" disabled>Mandami il DM di prova</button>
      <button type="button" class="studio-button" id="leave-news">Disiscrivimi</button></div>
      <p><a id="simulated-confirm" hidden>Apri conferma nel DM simulato</a></p></section>
      <p role="status" id="follow-status"></p><a href="${config.local ? "/" : publicOrigin}">Torna alla vetrina</a>
      ${config.newsletter ? '<script src="/studio/follower.js" defer></script>' : ''}`));
  });

  app.get("/api/follower", enabled, auth.follower, async (req, res) => {
    const row = await db.get("SELECT generation,state,expires FROM followers WHERE actor=?", req.identity.id);
    const state = !row ? "none" : row.expires && row.expires <= Date.now() ? "expired" : row.state;
    res.json({ csrf: req.identity.csrf, state, link: config.local && state === "accepted" ? url(config, row.generation, "confirm") : null });
  });
  app.post("/api/follower/opt-in", enabled, auth.follower, auth.csrf, async (req, res) => {
    if (req.body?.consent !== true) throw new HttpError(400, "Serve un consenso esplicito.");
    const actor = req.identity.id;
    await consumeLimit(db, "opt-in:" + actor, day, 4);
    const generation = randomUUID();
    const now = Date.now();
    const [saved] = await db.batch([
      run(`INSERT INTO followers VALUES(?,?,?,?,?,?,?) ON CONFLICT(actor) DO UPDATE SET
          generation=excluded.generation,confirm_hash=excluded.confirm_hash,revoke_hash=excluded.revoke_hash,
          state=excluded.state,updated=excluded.updated,expires=excluded.expires
        WHERE followers.state<>'active'
          AND (followers.state NOT IN ('pending','accepted') OR followers.expires<=excluded.updated)`,
        actor, generation, hash(token(generation, "confirm")), hash(token(generation, "unsubscribe")), "pending", now, now + day),
      run(`INSERT INTO notice_jobs(id,kind,actor,generation,created,next)
        SELECT ?,'test',actor,generation,?,? FROM followers WHERE actor=? AND generation=? AND changes()=1`,
        randomUUID(), now, now, actor, generation),
    ]);
    if (!saved.changes) throw new HttpError(409, "Hai già un’iscrizione o un DM in attesa di conferma.");
    res.sendStatus(202);
  });

  const revoke = (where, value) => db.run(`UPDATE followers SET state='revoked', updated=?, expires=0, confirm_hash=NULL, revoke_hash=NULL
    WHERE ${where}=? AND state<>'revoked'`, Date.now(), value);
  app.post("/api/follower/unsubscribe", auth.follower, auth.csrf, async (req, res) => {
    if (req.body?.confirm !== true) throw new HttpError(400, "Conferma la disiscrizione.");
    await revoke("actor", req.identity.id);
    res.sendStatus(204);
  });

  app.get("/iscrizioni/:action/:token", (req, res) => {
    const { action, token: raw } = req.params;
    if (!Object.hasOwn(buttonText, action) || !/^[a-f0-9]{64}$/.test(raw)) throw new HttpError(404, "Link non valido.");
    res.set("Referrer-Policy", "same-origin").type("html").send(document(buttonText[action], `<p>Premi il pulsante per registrare la tua scelta.</p>
      <form method="post"><button class="button primary" type="submit">${buttonText[action]}</button></form>
      <a href="/iscrizioni/">Torna agli aggiornamenti</a>`));
  });
  app.post("/iscrizioni/:action/:token", express.urlencoded({ extended: false, limit: "1kb" }), async (req, res) => {
    const { action, token: raw } = req.params;
    if (req.get("Origin") !== config.api) throw new HttpError(403, "Origine non consentita.");
    if (!Object.hasOwn(buttonText, action) || !/^[a-f0-9]{64}$/.test(raw)) throw new HttpError(404, "Link non valido.");
    const result = action === "unsubscribe" ? await revoke("revoke_hash", hash(raw)) :
      config.newsletter && await db.run(`UPDATE followers SET state='active', updated=?, expires=0, confirm_hash=NULL
        WHERE confirm_hash=? AND state='accepted' AND expires>?`, Date.now(), hash(raw), Date.now());
    res.type("html").send(document(buttonText[action], `<p>${result?.changes ?
      (action === "confirm" ? "Ricezione confermata. Iscrizione attiva." : "Disiscrizione confermata.") :
      "Link scaduto, già usato o non valido."}</p><a href="/iscrizioni/">Torna agli aggiornamenti</a>`));
  });

  const route = "/api/studio/announcements";
  const get = async (id) => {
    const row = refPattern.test(id) && await db.get("SELECT * FROM announcements WHERE id=?", id);
    if (!row) throw new HttpError(404, "Annuncio non trovato.");
    return row;
  };
  const draftRequired = (row) => {
    if (row.status !== "draft") throw new HttpError(409, "Annuncio già inviato in coda.");
    if (!row.title || row.body.length < 8) throw new HttpError(422, "Inserisci un titolo e almeno otto caratteri di testo.");
  };
  const audience = () => db.all("SELECT actor,generation FROM followers WHERE state='active' ORDER BY actor");
  const preparation = (row, recipients) => sign(config.secret, JSON.stringify([row, recipients]));
  const guards = [auth.session, auth.owner];
  const mutations = [...guards, auth.csrf, enabled];
  const recordMutations = [...guards, auth.csrf];

  app.get(route, ...guards, async (req, res) => {
    const rows = await db.all(`SELECT a.*,(SELECT COUNT(*) FROM notice_jobs j WHERE j.announcement=a.id AND j.kind='announcement') AS total
      FROM announcements a ORDER BY updated DESC`);
    const status = await db.all("SELECT announcement,kind,state,COUNT(*) AS total FROM notice_jobs WHERE announcement IS NOT NULL GROUP BY announcement,kind,state");
    const proofs = await db.all(`SELECT announcement,state,created FROM notice_jobs
      WHERE kind='preview' AND actor=? AND announcement IS NOT NULL ORDER BY created DESC`, req.identity.id);
    res.json({ rows, status, proofs, articles: await liveArticles(db), enabled: config.newsletter });
  });
  app.post(route, ...mutations, async (req, res) => {
    const draft = announcement(req.body);
    if (draft.article && !(await liveArticles(db)).some(({ slug }) => slug === draft.article)) throw new HttpError(400, "Articolo non online.");
    const id = randomUUID();
    await db.run("INSERT INTO announcements(id,title,body,article,updated) VALUES(?,?,?,?,?)",
      id, draft.title, draft.body, draft.article, Date.now());
    res.status(201).json({ id });
  });
  app.post(route + "/:id/trash", ...recordMutations, async (req, res) => {
    const row = await get(req.params.id);
    if (req.body?.confirm !== true || req.body.version !== row.updated || row.status !== "draft") {
      throw new HttpError(409, "La bozza è cambiata o non è più eliminabile.");
    }
    const deliveries = await db.get("SELECT id FROM notice_jobs WHERE announcement=? AND kind='announcement' LIMIT 1", row.id);
    if (deliveries) throw new HttpError(409, "L’annuncio ha già una consegna associata e non può essere cestinato.");
    const [detached, removed] = await db.batch([
      run("UPDATE notice_jobs SET announcement=NULL WHERE announcement=? AND kind='preview'", row.id),
      run("DELETE FROM announcements WHERE id=? AND status='draft' AND updated=? AND NOT EXISTS (SELECT 1 FROM notice_jobs WHERE announcement=? AND kind='announcement')",
        row.id, row.updated, row.id),
    ]);
    void detached;
    if (!removed.changes) throw new HttpError(409, "Lo stato dell’annuncio è cambiato. Ricarica l’elenco.");
    res.sendStatus(204);
  });
  app.post(route + "/:id/archive", ...recordMutations, async (req, res) => {
    const row = await get(req.params.id);
    if (req.body?.confirm !== true || req.body.version !== row.updated || row.status !== "queued") {
      throw new HttpError(409, "L’annuncio è cambiato. Ricarica l’elenco prima di archiviarlo.");
    }
    const activeJob = await db.get("SELECT id FROM notice_jobs WHERE announcement=? AND kind='announcement' AND state IN ('queued','sending','uncertain') LIMIT 1", row.id);
    if (activeJob) throw new HttpError(409, "La consegna è ancora in corso. Attendi che termini.");
    const updated = await db.run("UPDATE announcements SET status='archived',updated=? WHERE id=? AND status='queued' AND updated=? " +
      "AND NOT EXISTS (SELECT 1 FROM notice_jobs WHERE announcement=? AND kind='announcement' AND state IN ('queued','sending','uncertain'))",
      Date.now(), row.id, row.updated, row.id);
    if (!updated.changes) throw new HttpError(409, "Lo stato è cambiato. Ricarica l’elenco.");
    res.sendStatus(204);
  });
  app.put(route + "/:id", ...mutations, async (req, res) => {
    const { id, updated: currentVersion } = await get(req.params.id);
    if (!Number.isSafeInteger(req.body?.version) || req.body.version !== currentVersion) {
      throw new HttpError(409, "Un altro editor ha modificato l’annuncio. Ricarica la bozza.");
    }
    const draft = announcement(req.body);
    if (draft.article && !(await liveArticles(db)).some(({ slug }) => slug === draft.article)) throw new HttpError(400, "Articolo non online.");
    const update = await db.run("UPDATE announcements SET title=?,body=?,article=?,updated=? WHERE id=? AND status='draft' AND updated=?",
      draft.title, draft.body, draft.article, Date.now(), id, req.body.version);
    if (!update.changes) throw new HttpError(409, "Annuncio già inviato in coda.");
    res.sendStatus(204);
  });
  app.post(route + "/:id/preview", ...mutations, async (req, res) => {
    const row = await get(req.params.id);
    draftRequired(row);
    await consumeLimit(db, "preview-dm:" + req.identity.id, 60000, 4);
    const now = Date.now();
    const previous = await db.get("SELECT generation FROM followers WHERE actor=? AND state<>'revoked'", req.identity.id);
    await db.run("INSERT INTO notice_jobs(id,kind,actor,generation,announcement,created,next,preview_doc) VALUES(?,'preview',?,?,?,?,?,?)",
      randomUUID(), req.identity.id, previous?.generation || "", row.id, now, now, JSON.stringify({ title: row.title, body: row.body, article: row.article }));
    res.sendStatus(202);
  });
  app.get(route + "/:id/prepare", ...guards, enabled, async (req, res) => {
    const row = await get(req.params.id);
    draftRequired(row);
    const recipients = await audience();
    res.json({ count: recipients.length, token: preparation(row, recipients),
      preview: previewFor(config, { id: "anteprima", kind: "preview" }, row) });
  });
  app.post(route + "/:id/send", ...mutations, async (req, res) => {
    const row = await get(req.params.id);
    draftRequired(row);
    const recipients = await audience();
    if (!recipients.length) throw new HttpError(422, "Nessun iscritto confermato.");
    if (req.body?.confirm !== true || req.body.count !== recipients.length || !equal(req.body.token, preparation(row, recipients))) {
      throw new HttpError(409, "Annuncio o destinatari cambiati. Controlla l’anteprima e conferma di nuovo.");
    }
    const now = Date.now();
    const [updated] = await db.batch([
      run(`UPDATE announcements SET status='queued',updated=? WHERE id=? AND status='draft'
        AND title=? AND body=? AND article=? AND updated=?
        AND (SELECT COUNT(*) FROM followers WHERE state='active')=?
        AND NOT EXISTS (SELECT 1 FROM followers WHERE state='active' AND
          NOT EXISTS (SELECT 1 FROM json_each(?) j WHERE json_extract(j.value,'$.actor')=followers.actor AND json_extract(j.value,'$.generation')=followers.generation))`,
        now, row.id, row.title, row.body, row.article, row.updated, recipients.length, JSON.stringify(recipients)),
      run(`INSERT INTO notice_jobs(id,kind,actor,generation,announcement,created,next)
        SELECT lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-'||hex(randomblob(2))||'-'||hex(randomblob(2))||'-'||hex(randomblob(6))),
          'announcement',actor,generation,?,?,? FROM followers WHERE state='active' AND changes()=1`, row.id, now, now),
    ]);
    if (!updated.changes) throw new HttpError(409, "Lo stato è cambiato. Controlla la nuova anteprima.");
    res.status(202).json({ count: recipients.length });
  });
}

export async function makeNoticeWorker(config, db, adapter) {
  if (!config.newsletter) return async () => {};
  await db.run("UPDATE notice_jobs SET state='uncertain', next=? WHERE state='sending'", Date.now());
  return async (now) => {
    const row = await db.get("SELECT * FROM notice_jobs WHERE state IN ('queued','uncertain') AND next<=? ORDER BY next,id LIMIT 1", now);
    if (!row) return;
    const state = row.kind === "test" ? "pending" : "active";
    const eligible = async () => row.kind === "preview" || Boolean(await db.get(`SELECT actor FROM followers WHERE actor=? AND generation=? AND state=?
      AND (expires=0 OR expires>?)`, row.actor, row.generation, state, Date.now()));
    const record = async (nextState, delay = 0, remote = "") => {
      const statements = [run("UPDATE notice_jobs SET state=?,next=?,remote=? WHERE id=?", nextState, now + delay, remote, row.id)];
      if (row.kind === "test" && ["accepted", "blocked", "error"].includes(nextState)) statements.push(run(
        "UPDATE followers SET state=?,updated=? WHERE actor=? AND generation=? AND state='pending'",
        nextState, Date.now(), row.actor, row.generation));
      await db.batch(statements);
    };
    if (!await eligible()) return record("cancelled");
    await db.run("UPDATE notice_jobs SET state='sending',attempts=attempts+1 WHERE id=?", row.id);
    const delay = Math.min(config.tick * 2 ** (row.attempts + 1), 120000);
    try {
      if (row.state === "uncertain" && row.dest) {
        const previous = await adapter.findDM(row.dest, row.id, row.created);
        if (previous) return await record("accepted", 0, previous);
        return await record(row.attempts >= 6 ? "error" : "uncertain", delay);
      }
      const notice = row.kind === "preview" ? JSON.parse(row.preview_doc) : row.announcement && await db.get("SELECT * FROM announcements WHERE id=?", row.announcement);
      const dest = ensureRemoteResult(await adapter.openDM(row.actor));
      await db.run("UPDATE notice_jobs SET dest=? WHERE id=?", dest, row.id);
      if (!await eligible()) return await record("cancelled");
      const remote = ensureRemoteResult(await adapter.sendDM(dest, row.id, contentFor(config, row, notice), `newsletter:${row.kind}`));
      await record("accepted", 0, remote);
    } catch (error) {
      if (error?.service === "Discord") {
        console.warn(JSON.stringify({ event: "discord_notice", destination: "subscriber-dm", reference: row.id,
          http: error.httpStatus || 0, code: error.discordCode, kind: error.kind }));
      }
      if (row.attempts >= 6) return record("error");
      if (row.state === "uncertain" || error.kind === "uncertain") return record("uncertain", delay);
      if (error.kind === "retry") return record("queued", Math.max(delay, error.delay));
      if (error instanceof RemoteError && (/HTTP 40[34]/.test(error.message) || /bloccato/.test(error.message))) return record("blocked");
      return record("error");
    }
  };
}
