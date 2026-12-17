import { randomUUID } from "node:crypto";
import { readFile, writeFile, unlink, mkdir } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import express from "express";
import { HttpError, refPattern } from "./config.mjs";
import { consumeLimit, equal, hash, sign } from "./security.mjs";
import { blankDraft, escape, makeSnapshot, mediaFor, parseDraft, publicationErrors, readTemplates, renderStory, storyMeasures, storySizeCss } from "./content.mjs";
import { approvedAuthors, ownerByline } from "./access.mjs";
import { run } from "./db.mjs";

export const uploadLimit = 6 * 1024 * 1024;
const invalidId = (id) => !refPattern.test(id);
const read = (row) => ({ id: row.id, version: row.version, updated: row.updated, doc: JSON.parse(row.doc) });
const snapshotFile = (config, id) => join(config.data, "snapshots", id + ".zip");
export const webpFile = (config, id) => join(config.data, "media", id + ".webp");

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
  const previous = await db.get("SELECT id,catalog,gallery FROM releases WHERE status='online' ORDER BY created DESC LIMIT 1");
  const articles = previous ? JSON.parse(previous.catalog) : [];
  const existing = articles.find((item) => item.id === draft.id);
  if (existing && existing.doc.slug !== doc.slug) errors.push("Lo slug di un articolo online resta stabile.");
  if (articles.some((item) => item.id !== draft.id && item.doc.slug === doc.slug)) errors.push("Slug già assegnato a un articolo online.");
  const token = sign(config.secret, JSON.stringify([
    identity.csrf, draft.id, draft.version, draft.doc, source.slots.map(({ key }) => key), previous?.id || "",
  ]));
  return { source, doc, errors, articles, gallery: JSON.parse(previous?.gallery || "[]"), token, previous: previous?.id || "", date: existing?.date || Date.now() };
}

function status(row) {
  if (row.release_status === "pending") return "In pubblicazione";
  if (row.release_status === "error" && row.release_version === row.version) return "Errore";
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

async function enqueueSnapshot(config, db, { kind, draft, source, catalog, gallery, previous }) {
  if (await db.get("SELECT id FROM releases WHERE status='pending'")) throw new HttpError(409, "Un deploy è già in corso.");
  const id = randomUUID();
  const { archive, digest } = await makeSnapshot({ source, catalog, gallery, privacy: config.privacy,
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
      SELECT ?,?,?,version,'pending','queued',?,?,?,?,?,? FROM ${table}
      WHERE id=? AND version=? AND COALESCE((
        SELECT id FROM releases WHERE status='online' ORDER BY created DESC LIMIT 1
      ),'')=?`, id, kind, isArticle ? draft.id : null, JSON.stringify(catalog), JSON.stringify(gallery),
      digest, now, now, now, draft.id, draft.version, previous);
  } finally {
    if (!result?.changes) await unlink(path);
  }
  if (!result.changes) throw new HttpError(409, "Lo stato è cambiato mentre generavo lo snapshot. Riprova.");
  return id;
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
  api.get("/drafts", async (_req, res) => {
    const rows = await db.all(`SELECT d.*, r.status AS release_status, r.version AS release_version, r.note, r.id AS release_id,
      EXISTS(SELECT 1 FROM releases public WHERE public.article=d.id AND public.status='online') AS live
      FROM drafts d LEFT JOIN releases r ON r.id=(
        SELECT id FROM releases WHERE article=d.id ORDER BY created DESC LIMIT 1
      ) ORDER BY d.updated DESC`);
    res.json(rows.map((row) => {
      const doc = JSON.parse(row.doc);
      return { id: row.id, title: doc.title, updated: row.updated, status: status(row), note: row.note,
        live: Boolean(row.live), release: row.release_id };
    }));
  });
  api.post("/drafts", async (req, res) => {
    const { id, role } = req.identity;
    const author = role === "owner" ? ownerByline : (await db.get("SELECT byline FROM editor_grants WHERE actor=?", id)).byline;
    res.status(201).json(await newDraft(db, { ...blankDraft(), author }, id));
  });
  api.get("/drafts/:id", async (req, res) => res.json(read(await getDraft(db, req.params.id))));
  api.put("/drafts/:id", async (req, res) => {
    const draft = await getDraft(db, req.params.id);
    const { version } = req.body ?? {};
    if (draft.version !== version) throw new HttpError(409, "Un altro editor ha salvato una revisione. Conserva le tue modifiche o ricarica la bozza.");
    const doc = parseDraft(req.body.doc);
    const previous = JSON.parse(draft.doc).author || "";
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
      run("UPDATE drafts SET version=version+1, doc=?, updated=? WHERE id=? AND version=?", serialized, updated, draft.id, version),
      run("INSERT INTO versions SELECT id,version,doc,?,? FROM drafts WHERE id=? AND changes()=1", req.identity.id, updated, draft.id),
    ]);
    if (!saved.changes) throw new HttpError(409, "Un altro editor ha aggiornato la bozza.");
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
    const media = await mediaFor(db, doc);
    const measures = storyMeasures(doc);
    const sizing = measures.length ? `<link rel="stylesheet" href="/api/studio/preview-measures.css?keys=${measures.join(",")}">` : "";
    const html = `<!doctype html><html lang="it"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
      <title>Anteprima del Diario</title><link rel="stylesheet" href="/studio/css/site.css"><link rel="stylesheet" href="/studio/admin.css">${sizing}
      <main class="studio-preview" aria-label="Anteprima articolo"><article class="story prose">
      <h1>${escape(doc.title || "Senza titolo")}</h1><p class="lead">${escape(doc.summary)}</p>
      ${typeof req.body.author === "string" && req.body.author ? `<p class="story-date">di ${escape(req.body.author.slice(0, 72))}</p>` : ""}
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

  async function galleryState() {
    const draft = await db.get("SELECT * FROM gallery_draft WHERE id=1");
    const previous = await db.get("SELECT id,catalog FROM releases WHERE status='online' ORDER BY created DESC LIMIT 1");
    return { draft, previous };
  }
  const galleryToken = (identity, draft, previous) => sign(config.secret,
    JSON.stringify(["gallery", identity.csrf, draft.version, draft.doc, previous?.id || ""]));
  api.get("/gallery", async (_req, res) => {
    const { draft } = await galleryState();
    const release = await db.get("SELECT status,version,note FROM releases WHERE kind='gallery' ORDER BY created DESC LIMIT 1");
    res.json({ version: draft.version, items: JSON.parse(draft.doc), release });
  });
  api.put("/gallery", async (req, res) => {
    const { version, items } = req.body ?? {};
    if (!Number.isSafeInteger(version) || version < 1) throw new HttpError(400, "Versione Galleria non valida.");
    const gallery = await validateGallery(db, items);
    const saved = await db.run("UPDATE gallery_draft SET doc=?,version=version+1 WHERE id=1 AND version=?", JSON.stringify(gallery), version ?? null);
    if (!saved.changes) throw new HttpError(409, "La bozza Galleria è cambiata. Riaprila prima di salvare.");
    res.json({ items: gallery, version: version + 1 });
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
    const latest = await db.get("SELECT id,digest FROM releases WHERE status='online' ORDER BY created DESC LIMIT 1");
    if (!latest) return null;
    if (cached?.id === latest.id) return cached.archive;
    const archive = await readFile(snapshotFile(config, latest.id));
    if (!equal(hash(archive), latest.digest)) throw new HttpError(500, "Impronta dello snapshot non valida.");
    cached = { id: latest.id, archive };
    return archive;
  };
}
