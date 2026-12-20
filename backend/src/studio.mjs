import { randomInt, randomUUID } from "node:crypto";
import { readFile, writeFile, unlink, mkdir } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import express from "express";
import { HttpError, publicOrigin, refPattern } from "./config.mjs";
import { consumeLimit, equal, hash, sign } from "./security.mjs";
import { blankDraft, escape, makeSnapshot, mediaFor, parseDraft, publicationErrors, readTemplates, renderStory, storyMeasures, storySizeCss } from "./content.mjs";
import { approvedAuthors, ownerByline } from "./access.mjs";
import { run } from "./db.mjs";

export const uploadLimit = 6 * 1024 * 1024;
const invalidId = (id) => !refPattern.test(id);
const read = (row) => ({ id: row.id, version: row.version, updated: row.updated, doc: JSON.parse(row.doc) });
const snapshotFile = (config, id) => join(config.data, "snapshots", id + ".zip");
export const webpFile = (config, id) => join(config.data, "media", id + ".webp");
function collectMediaIds(value, output, key = "") {
  if (!value || typeof value !== "object") return;
  if (typeof value.id === "string" && (value.type === "image" || key === "cover" || ["concept", "game"].includes(value.kind))) {
    output.add(value.id);
  }
  for (const [childKey, child] of Object.entries(value)) {
    if (child && typeof child === "object") {
      if (Array.isArray(child)) child.forEach((item) => collectMediaIds(item, output, childKey));
      else collectMediaIds(child, output, childKey);
    }
  }
}

function categoryName(value) {
  if (typeof value !== "string") throw new HttpError(400, "Inserisci un nome di categoria valido.");
  const name = value.normalize("NFC").trim().replace(/\s+/g, " ");
  if (name.length < 1 || name.length > 40 || !/^[\p{L}\p{N}][\p{L}\p{N} '’&-]*$/u.test(name)) {
    throw new HttpError(400, "Il nome deve contenere da 1 a 40 lettere o numeri, con spazi, apostrofi, trattini o &.");
  }
  return name;
}
const categoryKey = (name) => name.toLocaleLowerCase("it-IT");
const categoryRows = (db) => db.all("SELECT id,name,archived,version,created,updated FROM diary_categories ORDER BY created,id");

async function getDraft(db, id) {
  const draft = !invalidId(id) && await db.get("SELECT * FROM drafts WHERE id=?", id);
  if (!draft) throw new HttpError(404, "Bozza non trovata.");
  return draft;
}

async function newDraft(db, doc, actor) {
  const id = randomUUID();
  const serialized = JSON.stringify(doc);
  const updated = Date.now();
  await db.batch([
    run("INSERT INTO drafts VALUES(?,1,?,?)", id, serialized, updated),
    run("INSERT INTO versions VALUES(?,1,?,?,?)", id, serialized, actor, updated),
  ]);
  return { id, version: 1, updated, doc };
}

async function upload(config, db, raw, actor) {
  if (!Buffer.isBuffer(raw) || !raw.length) throw new HttpError(400, "Seleziona un’immagine da caricare.");
  const decoder = sharp(raw, { limitInputPixels: 16_000_000, failOn: "warning", sequentialRead: true });
  let result;
  try {
    const meta = await decoder.metadata();
    if (!["jpeg", "png", "webp"].includes(meta.format) || meta.pages > 1 || meta.width > 5000 || meta.height > 5000) {
      throw new Error();
    }
    result = await decoder.rotate().resize({ width: 1680, height: 1680, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82 }).toBuffer({ resolveWithObject: true });
  } catch {
    throw new HttpError(400, "Immagine non valida. Sono ammessi JPEG, PNG e WebP statici fino a 5000 px per lato e 16 megapixel.");
  }
  const id = randomUUID();
  const original = join(config.data, "media", id + ".original");
  const optimized = webpFile(config, id);
  try {
    await writeFile(original, raw, { flag: "wx", mode: 0o600 });
    await writeFile(optimized, result.data, { flag: "wx", mode: 0o600 });
    await db.run("INSERT INTO media VALUES(?,?,?,?,?)", id, result.info.width, result.info.height, actor, Date.now());
  } catch (error) {
    await Promise.allSettled([unlink(original), unlink(optimized)]);
    throw error;
  }
  return { id, width: result.info.width, height: result.info.height };
}

async function preparation(db, config, identity, draft) {
  const source = await readTemplates();
  const doc = JSON.parse(draft.doc);
  const errors = publicationErrors(doc, source.slots);
  const previous = await db.get("SELECT id,catalog,gallery FROM releases WHERE status='online' ORDER BY created DESC,updated DESC,id DESC LIMIT 1");
  const articles = previous ? JSON.parse(previous.catalog) : [];
  const category = doc.categoryId ? await db.get("SELECT id,name,archived,version FROM diary_categories WHERE id=?", doc.categoryId) : null;
  if (doc.categoryId && !category) errors.push("La categoria selezionata non esiste più.");
  const existing = articles.find((item) => item.id === draft.id);
  if (existing && existing.doc.slug !== doc.slug) errors.push("Lo slug di un articolo online resta stabile.");
  if (articles.some((item) => item.id !== draft.id && item.doc.slug === doc.slug)) errors.push("Slug già assegnato a un articolo online.");
  const token = sign(config.secret, JSON.stringify([
    identity.csrf, draft.id, draft.version, draft.doc, source.slots.map(({ key }) => key), previous?.id || "",
    category ? [category.id, category.name, category.archived, category.version] : null,
  ]));
  return { source, doc, errors, articles, gallery: JSON.parse(previous?.gallery || "[]"), token, previous: previous?.id || "", date: existing?.date || Date.now() };
}

function status(row) {
  if (row.release_status === "pending") return "In pubblicazione";
  if (row.release_status === "error" && (row.release_version === row.version || row.release_version < 0)) return "Errore";
  if (row.retired) return "Ritirato dal sito";
  if (row.release_status === "online" && row.release_version === row.version) return "Online";
  return "Bozza";
}

function checkPublishing(config) {
  if (!config.publish || !config.pagesReady) throw new HttpError(503, config.publicationError || "Pubblicazione non configurata.");
}

async function validateGallery(db, items) {
  if (!Array.isArray(items) || items.length > 30) throw new HttpError(400, "Sono ammesse al massimo 30 immagini.");
  const found = new Set();
  const result = [];
  for (const item of items) {
    if (!item || typeof item.id !== "string" || invalidId(item.id) || found.has(item.id) ||
        !["concept", "game"].includes(item.kind) || typeof item.alt !== "string" ||
        !item.alt.trim() || item.alt.length > 180 || typeof item.caption !== "string" ||
        item.caption.length > 300 || (item.estuary !== false && !(item.estuary === true && item.kind === "game")) ||
        !await db.get("SELECT id FROM media WHERE id=?", item.id)) {
      throw new HttpError(400, "Immagine, tipo o descrizione della Galleria non valida.");
    }
    found.add(item.id);
    result.push({ id: item.id, kind: item.kind, alt: item.alt.trim(), caption: item.caption.trim(), estuary: item.estuary });
  }
  return result;
}

async function enqueueSnapshot(config, db, { kind, draft, source, catalog, gallery, previous, releaseVersion = draft.version }) {
  if (await db.get("SELECT id FROM releases WHERE status='pending'")) throw new HttpError(409, "Un deploy è già in corso.");
  const id = randomUUID();
  // A negative release version marks a retirement event and carries its single-use nonce without a schema migration.
  const { archive, digest } = await makeSnapshot({ source, catalog, gallery, categories: await categoryRows(db), privacy: config.privacy,
    local: config.local, getMedia: async (id) => ({
      record: await db.get("SELECT * FROM media WHERE id=?", id), bytes: await readFile(webpFile(config, id)),
    }),
  });
  const path = snapshotFile(config, id);
  await writeFile(path, archive, { flag: "wx", mode: 0o600 });
  const now = Date.now();
  const isArticle = kind === "article";
  const table = isArticle ? "drafts" : "gallery_draft";
  let result;
  try {
    result = await db.run(`INSERT OR IGNORE INTO releases
      (id,kind,article,version,status,phase,catalog,gallery,digest,created,updated,next)
      SELECT ?,?,?,?,'pending','queued',?,?,?,?,?,? FROM ${table}
      WHERE id=? AND version=? AND COALESCE((
      SELECT id FROM releases WHERE status='online' ORDER BY created DESC,updated DESC,id DESC LIMIT 1
      ),'')=? AND (? >= 0 OR NOT EXISTS (
        SELECT 1 FROM releases WHERE article=? AND version=? AND kind='article'
      ))`, id, kind, isArticle ? draft.id : null, releaseVersion, JSON.stringify(catalog), JSON.stringify(gallery),
      digest, now, now, now, draft.id, draft.version, previous, releaseVersion, draft.id, releaseVersion);
  } finally {
    if (!result?.changes) await unlink(path);
  }
  if (!result.changes) throw new HttpError(409, "Lo stato è cambiato mentre generavo lo snapshot. Riprova.");
  return id;
}

async function retirementState(config, db, identity, draftId) {
  checkPublishing(config);
  if (await db.get("SELECT id FROM releases WHERE status='pending'")) {
    throw new HttpError(409, "Un deploy è già in corso. Attendi il suo esito prima di ritirare l’articolo.");
  }
  const draft = await getDraft(db, draftId);
  const previous = await db.get("SELECT id,digest,catalog,gallery FROM releases WHERE status='online' ORDER BY created DESC,updated DESC,id DESC LIMIT 1");
  if (!previous) throw new HttpError(409, "Non c’è un rilascio online da cui ritirare l’articolo.");
  const catalog = JSON.parse(previous.catalog);
  const article = catalog.find((item) => item.id === draft.id);
  if (!article || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(article.doc?.slug || "")) {
    throw new HttpError(409, "L’articolo non è presente nel catalogo online corrente.");
  }
  return { draft, previous, catalog, article, identity };
}

function retirementToken(config, state, nonce) {
  return sign(config.secret, JSON.stringify([
    "retire", state.identity.csrf, state.draft.id, state.previous.id, state.previous.digest,
    JSON.stringify(state.article), nonce,
  ]));
}

export async function mountStudio(app, config, db, auth) {
  await mkdir(join(config.data, "snapshots"), { recursive: true, mode: 0o700 });
  await mkdir(join(config.data, "media"), { recursive: true, mode: 0o700 });
  const api = express.Router();
  app.use("/api/studio", auth.session, api);
  const checkChanges = (req, res, next) => {
    if (req.method === "GET") return next();
    auth.csrf(req, res, next);
  };
  api.use(checkChanges);

  api.get("/session", async (req, res) => {
    res.json({
      role: req.identity.role, csrf: req.identity.csrf, local: config.local, publishing: config.publish && config.pagesReady,
      slots: (await readTemplates()).slots,
      authors: req.identity.role === "owner" ? await approvedAuthors(db) : [],
    });
  });
  api.get("/categories", async (_req, res) => res.json(await categoryRows(db)));
  api.post("/categories", auth.owner, async (req, res) => {
    const name = categoryName(req.body?.name);
    const now = Date.now();
    try {
      await db.run("INSERT INTO diary_categories(id,name,name_key,archived,version,created,updated) VALUES(?,?,?,0,1,?,?)",
        randomUUID(), name, categoryKey(name), now, now);
    } catch (error) {
      if (/UNIQUE constraint failed: diary_categories\.name_key/.test(error.message)) throw new HttpError(409, "Esiste già una categoria con questo nome.");
      throw error;
    }
    res.status(201).json(await categoryRows(db));
  });
  api.put("/categories/:id", auth.owner, async (req, res) => {
    const id = req.params.id;
    const current = await db.get("SELECT id,name,name_key,archived,version FROM diary_categories WHERE id=?", id);
    if (!current) throw new HttpError(404, "Categoria non trovata.");
    const { version } = req.body ?? {};
    if (version !== current.version) throw new HttpError(409, "La categoria è cambiata. Ricarica l’elenco.");
    if (req.body.name === undefined && req.body.archived === undefined) throw new HttpError(400, "Indica il nuovo nome o lo stato della categoria.");
    const name = req.body.name === undefined ? current.name : categoryName(req.body.name);
    const archived = req.body.archived === undefined ? current.archived : req.body.archived;
    if (archived !== 0 && archived !== 1 && archived !== true && archived !== false) throw new HttpError(400, "Stato della categoria non valido.");
    const archivedValue = Number(Boolean(archived));
    try {
      const saved = await db.run(`UPDATE diary_categories SET name=?,name_key=?,archived=?,version=version+1,updated=?
        WHERE id=? AND version=?`, name, categoryKey(name), archivedValue, Date.now(), id, version);
      if (!saved.changes) throw new HttpError(409, "La categoria è cambiata. Ricarica l’elenco.");
    } catch (error) {
      if (/UNIQUE constraint failed: diary_categories\.name_key/.test(error.message)) throw new HttpError(409, "Esiste già una categoria con questo nome.");
      throw error;
    }
    res.json(await categoryRows(db));
  });
  api.get("/drafts", async (_req, res) => {
    const current = await db.get("SELECT catalog FROM releases WHERE status='online' ORDER BY created DESC,updated DESC,id DESC LIMIT 1");
    const live = new Set(JSON.parse(current?.catalog || "[]").map((item) => item.id));
    const rows = await db.all(`SELECT d.*, r.status AS release_status, r.version AS release_version, r.note, r.id AS release_id,
      EXISTS(SELECT 1 FROM releases history WHERE history.article=d.id) AS has_release
      FROM drafts d LEFT JOIN releases r ON r.id=(
        SELECT id FROM releases WHERE article=d.id ORDER BY created DESC,updated DESC,id DESC LIMIT 1
      ) ORDER BY d.updated DESC`);
    res.json(rows.map((row) => {
      const doc = JSON.parse(row.doc);
      const liveNow = live.has(row.id);
      const retired = !liveNow && row.release_status === "online" && row.release_version < 0;
      return { id: row.id, version: row.version, title: doc.title, updated: row.updated,
        status: status({ ...row, live: liveNow, retired }), note: row.note, trashable: !liveNow && !row.has_release,
        live: liveNow, release: row.release_id };
    }));
  });
  api.post("/drafts", async (req, res) => {
    const { id, role } = req.identity;
    const author = role === "owner" ? ownerByline : (await db.get("SELECT byline FROM editor_grants WHERE actor=?", id)).byline;
    res.status(201).json(await newDraft(db, { ...blankDraft(), author }, id));
  });
  api.post("/drafts/:id/trash", auth.owner, async (req, res) => {
    const draft = await getDraft(db, req.params.id);
    if (req.body?.confirm !== true || req.body.version !== draft.version) {
      throw new HttpError(409, "La bozza è cambiata. Riaprila prima di cestinarla.");
    }
    if (await db.get("SELECT id FROM releases WHERE status='pending' LIMIT 1")) {
      throw new HttpError(409, "È in corso una pubblicazione. Attendi che termini prima di cestinare.");
    }
    const latest = await db.get("SELECT catalog FROM releases WHERE status='online' ORDER BY created DESC,updated DESC,id DESC LIMIT 1");
    if ((JSON.parse(latest?.catalog || "[]")).some((item) => item.id === draft.id)) {
      throw new HttpError(409, "L’articolo è online. Usa «Ritira dal sito».");
    }
    if (await db.get("SELECT id FROM releases WHERE article=? LIMIT 1", draft.id)) {
      throw new HttpError(409, "Questa bozza ha una pubblicazione in corso o un tentativo registrato; non è eliminabile dal cestino.");
    }
    const [, removed] = await db.batch([
      run("DELETE FROM versions WHERE id=?", draft.id),
      run("DELETE FROM drafts WHERE id=? AND version=?", draft.id, draft.version),
    ]);
    if (!removed.changes) throw new HttpError(409, "La bozza è cambiata. Ricarica l’elenco.");
    res.sendStatus(204);
  });
  api.get("/drafts/:id", async (req, res) => res.json(read(await getDraft(db, req.params.id))));
  api.put("/drafts/:id", async (req, res) => {
    const draft = await getDraft(db, req.params.id);
    const { version } = req.body ?? {};
    if (draft.version !== version) throw new HttpError(409, "Un altro editor ha salvato una revisione. Conserva le tue modifiche o ricarica la bozza.");
    const doc = parseDraft(req.body.doc);
    const previousDoc = JSON.parse(draft.doc);
    const previous = previousDoc.author || "";
    if (doc.categoryId && doc.categoryId !== (previousDoc.categoryId || null)) {
      const category = await db.get("SELECT archived FROM diary_categories WHERE id=?", doc.categoryId);
      if (!category || category.archived) throw new HttpError(409, "Scegli una categoria attiva. Le categorie archiviate restano sugli articoli già assegnati.");
    }
    const proposed = req.body.doc.author ?? previous;
    if (proposed !== previous &&
        (req.identity.role !== "owner" || !(await approvedAuthors(db)).includes(proposed))) {
      throw new HttpError(403, "Autore pubblico non approvato.");
    }
    doc.author = proposed;
    await mediaFor(db, doc);
    const serialized = JSON.stringify(doc);
    if (serialized === draft.doc) return res.json(read(draft));
    const updated = Date.now();
    const [saved] = await db.batch([
      run(`UPDATE drafts SET version=version+1, doc=?, updated=? WHERE id=? AND version=? AND
        (? IS NULL OR EXISTS (SELECT 1 FROM diary_categories c WHERE c.id=? AND
          (c.archived=0 OR c.id=json_extract(drafts.doc,'$.categoryId'))))`,
      serialized, updated, draft.id, version, doc.categoryId, doc.categoryId),
      run("INSERT INTO versions SELECT id,version,doc,?,? FROM drafts WHERE id=? AND changes()=1", req.identity.id, updated, draft.id),
    ]);
    if (!saved.changes) {
      const current = await getDraft(db, draft.id);
      if (current.version !== version) throw new HttpError(409, "Un altro editor ha aggiornato la bozza.");
      throw new HttpError(409, "La categoria non è più attiva. Ricarica le categorie e scegli una categoria attiva.");
    }
    res.json({ id: draft.id, version: version + 1, updated, doc });
  });
  api.get("/drafts/:id/versions", async (req, res) => {
    const draft = await getDraft(db, req.params.id);
    res.json(await db.all("SELECT version,created FROM versions WHERE id=? ORDER BY version DESC", draft.id));
  });
  api.post("/drafts/:id/versions/:version/restore", async (req, res) => {
    const draft = await getDraft(db, req.params.id);
    const row = await db.get("SELECT doc FROM versions WHERE id=? AND version=?", draft.id, req.params.version);
    if (!row) throw new HttpError(404, "Revisione non trovata.");
    const doc = JSON.parse(row.doc);
    doc.slug = "";
    res.status(201).json(await newDraft(db, doc, req.identity.id));
  });
  api.get("/preview-measures.css", (req, res) => {
    const value = req.query.keys;
    if (typeof value !== "string" || value.length > 300) throw new HttpError(400, "Misure non valide.");
    res.type("css").send(storySizeCss(value.split(",")));
  });
  api.post("/preview", async (req, res) => {
    const doc = parseDraft(req.body);
    const category = doc.categoryId ? await db.get("SELECT name FROM diary_categories WHERE id=?", doc.categoryId) : null;
    if (doc.categoryId && !category) throw new HttpError(409, "La categoria selezionata non esiste più. Ricarica l’elenco.");
    const media = await mediaFor(db, doc);
    const measures = storyMeasures(doc);
    const sizing = measures.length ? `<link rel="stylesheet" href="/api/studio/preview-measures.css?keys=${measures.join(",")}">` : "";
    const html = `<!doctype html><html lang="it"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
      <title>Anteprima del Diario</title><link rel="stylesheet" href="/studio/css/site.css"><link rel="stylesheet" href="/studio/admin.css">${sizing}
      <main class="studio-preview" aria-label="Anteprima articolo"><article class="story prose">
      <h1>${escape(doc.title || "Senza titolo")}</h1><p class="lead">${escape(doc.summary)}</p>
      ${typeof req.body.author === "string" && req.body.author ? `<p class="story-date">di ${escape(req.body.author.slice(0, 72))}</p>` : ""}
      ${category ? `<p class="diary-category">${escape(category.name)}</p>` : ""}
      ${renderStory(doc, (id) => `/api/studio/media/${id}`, media)}</article></main></html>`;
    res.json({ html });
  });

  let uploads = 0;
  api.post("/media", express.raw({ type: "application/octet-stream", limit: uploadLimit }), async (req, res) => {
    await consumeLimit(db, "upload:" + req.identity.id, 60000, 12);
    if (uploads >= 2) throw new HttpError(429, "Caricamenti in corso. Riprova tra poco.");
    uploads++;
    try { res.status(201).json(await upload(config, db, req.body, req.identity.id)); }
    finally { uploads--; }
  });
  api.get("/media/:id", async (req, res) => {
    const { id } = req.params;
    if (invalidId(id) || !await db.get("SELECT id FROM media WHERE id=?", id)) throw new HttpError(404, "Immagine non trovata.");
    res.type("image/webp").send(await readFile(webpFile(config, id)));
  });

  api.post("/drafts/:id/prepare", auth.owner, async (req, res) => {
    if (!config.publish || !config.pagesReady) throw new HttpError(503, config.publicationError || "Pubblicazione non configurata.");
    const draft = await getDraft(db, req.params.id);
    const { token, errors, source } = await preparation(db, config, req.identity, draft);
    res.json({ version: draft.version, token, errors, slots: source.slots });
  });

  api.post("/drafts/:id/publish", auth.owner, async (req, res) => {
    if (!config.publish || !config.pagesReady) throw new HttpError(503, config.publicationError || "Pubblicazione non configurata.");
    if (req.body?.confirm !== true) throw new HttpError(400, "Conferma esplicitamente la pubblicazione.");
    const draft = await getDraft(db, req.params.id);
    const prepared = await preparation(db, config, req.identity, draft);
    if (!equal(prepared.token, req.body.token) || draft.version !== req.body.version) {
      throw new HttpError(409, "Bozza, destinazioni o Diario cambiati. Genera un’altra anteprima.");
    }
    if (prepared.errors.length) throw new HttpError(422, prepared.errors.join(" "));
    if (await db.get("SELECT id FROM releases WHERE status='pending'")) throw new HttpError(409, "Un deploy è già in corso.");
    const catalog = [
      { id: draft.id, version: draft.version, doc: prepared.doc, date: prepared.date, testOnly: config.local },
      ...prepared.articles.filter((item) => item.id !== draft.id),
    ];
    const id = await enqueueSnapshot(config, db, { kind: "article", draft, catalog,
      gallery: prepared.gallery, source: prepared.source, previous: prepared.previous });
    res.status(202).json({ id, status: "In pubblicazione", simulated: config.local });
  });

  api.post("/drafts/:id/retire/prepare", auth.owner, async (req, res) => {
    const state = await retirementState(config, db, req.identity, req.params.id);
    const nonce = randomInt(1, 2 ** 48);
    res.json({ title: state.article.doc.title, url: `${publicOrigin}/diario/${state.article.doc.slug}.html`,
      token: retirementToken(config, state, nonce), release: state.previous.id, nonce });
  });

  api.post("/drafts/:id/retire", auth.owner, async (req, res) => {
    if (req.body?.confirm !== true) throw new HttpError(400, "Conferma esplicitamente il ritiro.");
    const state = await retirementState(config, db, req.identity, req.params.id);
    const nonce = req.body?.nonce;
    if (!Number.isSafeInteger(nonce) || nonce < 1 || typeof req.body.token !== "string" ||
        !equal(retirementToken(config, state, nonce), req.body.token) || req.body.release !== state.previous.id) {
      throw new HttpError(409, "Il catalogo online è cambiato. Riapri la conferma prima di ritirare.");
    }
    if (await db.get("SELECT id FROM releases WHERE article=? AND version=? AND kind='article'", state.draft.id, -nonce)) {
      throw new HttpError(409, "Questa conferma è già stata usata. Genera una nuova anteprima.");
    }
    const source = await readTemplates();
    const catalog = state.catalog.filter((item) => item.id !== state.draft.id);
    const id = await enqueueSnapshot(config, db, { kind: "article", draft: state.draft, source, catalog,
      gallery: JSON.parse(state.previous.gallery || "[]"), previous: state.previous.id, releaseVersion: -nonce });
    res.status(202).json({ id, status: "In pubblicazione", simulated: config.local });
  });

  async function galleryState() {
    const draft = await db.get("SELECT * FROM gallery_draft WHERE id=1");
    const previous = await db.get("SELECT id,catalog,gallery FROM releases WHERE status='online' ORDER BY created DESC,updated DESC,id DESC LIMIT 1");
    return { draft, previous };
  }
  async function galleryView() {
    const { draft, previous } = await galleryState();
    const release = await db.get("SELECT status,version,note FROM releases WHERE kind='gallery' ORDER BY created DESC LIMIT 1");
    const items = JSON.parse(draft.doc);
    const liveItems = JSON.parse(previous?.gallery || "[]");
    const used = new Set();
    for (const row of await db.all("SELECT doc FROM drafts UNION ALL SELECT doc FROM versions")) collectMediaIds(JSON.parse(row.doc), used);
    for (const row of await db.all("SELECT catalog,gallery FROM releases")) {
      collectMediaIds(JSON.parse(row.catalog || "[]"), used); collectMediaIds(JSON.parse(row.gallery || "[]"), used);
    }
    return { version: draft.version, items, liveItems, used: [...used], release };
  }
  const galleryToken = (identity, draft, previous) => sign(config.secret,
    JSON.stringify(["gallery", identity.csrf, draft.version, draft.doc, previous?.id || ""]));
  api.get("/gallery", async (_req, res) => {
    res.json(await galleryView());
  });
  api.put("/gallery", async (req, res) => {
    const { version, items } = req.body ?? {};
    if (!Number.isSafeInteger(version) || version < 1) throw new HttpError(400, "Versione Galleria non valida.");
    const gallery = await validateGallery(db, items);
    const saved = await db.run("UPDATE gallery_draft SET doc=?,version=version+1 WHERE id=1 AND version=?", JSON.stringify(gallery), version ?? null);
    if (!saved.changes) throw new HttpError(409, "La bozza Galleria è cambiata. Riaprila prima di salvare.");
    res.json(await galleryView());
  });
  api.post("/gallery/:id/trash", auth.owner, async (req, res) => {
    const { id } = req.params;
    if (invalidId(id) || req.body?.confirm !== true) throw new HttpError(400, "Elemento Galleria non valido.");
    const { draft, previous } = await galleryState();
    if (req.body.version !== draft.version) throw new HttpError(409, "La bozza Galleria è cambiata. Riaprila prima di rimuovere l’elemento.");
    const items = JSON.parse(draft.doc);
    if (!items.some((item) => item.id === id)) throw new HttpError(404, "L’elemento non è più nella bozza Galleria.");
    if (JSON.parse(previous?.gallery || "[]").some((item) => item.id === id)) throw new HttpError(409, "L’immagine è online. Rimuovila dalla bozza e pubblica una nuova Galleria.");
    const used = new Set();
    for (const row of await db.all("SELECT doc FROM drafts UNION ALL SELECT doc FROM versions")) collectMediaIds(JSON.parse(row.doc), used);
    for (const row of await db.all("SELECT catalog,gallery FROM releases")) {
      collectMediaIds(JSON.parse(row.catalog || "[]"), used); collectMediaIds(JSON.parse(row.gallery || "[]"), used);
    }
    if (used.has(id)) throw new HttpError(409, "L’immagine è usata da un articolo, una revisione o uno snapshot e non può essere cestinata.");
    const saved = await db.run("UPDATE gallery_draft SET doc=?,version=version+1 WHERE id=1 AND version=?",
      JSON.stringify(items.filter((item) => item.id !== id)), draft.version);
    if (!saved.changes) throw new HttpError(409, "La bozza Galleria è cambiata. Ricaricala.");
    res.sendStatus(204);
  });
  api.post("/gallery/prepare", auth.owner, async (req, res) => {
    checkPublishing(config);
    const { draft, previous } = await galleryState();
    const items = await validateGallery(db, JSON.parse(draft.doc));
    res.json({ items, version: draft.version, token: galleryToken(req.identity, draft, previous) });
  });
  api.post("/gallery/publish", auth.owner, async (req, res) => {
    checkPublishing(config);
    if (req.body?.confirm !== true) throw new HttpError(400, "Conferma esplicitamente la pubblicazione.");
    const { draft, previous } = await galleryState();
    if (req.body.version !== draft.version || !equal(req.body.token, galleryToken(req.identity, draft, previous))) {
      throw new HttpError(409, "Bozza o versione online cambiata. Genera un’altra anteprima.");
    }
    const gallery = await validateGallery(db, JSON.parse(draft.doc));
    const id = await enqueueSnapshot(config, db, { kind: "gallery", draft, gallery, source: await readTemplates(),
      catalog: JSON.parse(previous?.catalog || "[]"), previous: previous?.id || "" });
    res.status(202).json({ id, status: "In pubblicazione", simulated: config.local });
  });

  let cached;
  return async () => {
    const latest = await db.get("SELECT id,digest FROM releases WHERE status='online' ORDER BY created DESC,updated DESC,id DESC LIMIT 1");
    if (!latest) return null;
    if (cached?.id === latest.id) return cached.archive;
    const archive = await readFile(snapshotFile(config, latest.id));
    if (!equal(hash(archive), latest.digest)) throw new HttpError(500, "Impronta dello snapshot non valida.");
    cached = { id: latest.id, archive };
    return archive;
  };
}
