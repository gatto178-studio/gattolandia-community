import { randomInt, randomUUID } from "node:crypto";
import { readFile, writeFile, unlink, mkdir } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import express from "express";
import { formEnabled, HttpError, publicOrigin, refPattern } from "./config.mjs";
import { consumeLimit, equal, hash, sign } from "./security.mjs";
import { blankDraft, escape, initialRoadmap, roadmapAssets, renderOverview, states, validateRoadmap, legacyPeopleFromTemplate, makeSnapshot, mediaFor, parseDraft, publicationErrors, readTemplates, renderPeoplePreview, renderStory, siteRoot, storyMeasures, storySizeCss } from "./content.mjs";
import { approvedAuthors, ownerByline } from "./access.mjs";
import { run } from "./db.mjs";

export const uploadLimit = 6 * 1024 * 1024;
const invalidId = (id) => !refPattern.test(id);
const personIdPattern = /^[a-z0-9][a-z0-9-]{0,59}$/;
const socialNames = Object.freeze({ discord: "Discord", twitch: "Twitch", github: "GitHub", youtube: "YouTube",
  instagram: "Instagram", tiktok: "TikTok", x: "X", link: "Link" });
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

async function validateRoadmapMedia(db, items) {
  const ids = [...new Set(items.filter((item) => item.cover?.type === "media").map((item) => item.cover.id))];
  for (const id of ids) {
    if (!await db.get("SELECT id FROM media WHERE id=?", id)) {
      throw new HttpError(400, "Una copertina della roadmap non è più disponibile nella libreria.");
    }
  }
}

async function usedMediaIds(db) {
  const used = new Set();
  for (const row of await db.all("SELECT doc FROM drafts UNION ALL SELECT doc FROM versions UNION ALL SELECT doc FROM roadmap_draft")) {
    collectMediaIds(JSON.parse(row.doc), used);
  }
  for (const row of await db.all("SELECT catalog,gallery,people,roadmap FROM releases")) {
    collectMediaIds(JSON.parse(row.catalog || "[]"), used);
    collectMediaIds(JSON.parse(row.gallery || "[]"), used);
    collectMediaIds(JSON.parse(row.people || "[]"), used);
    collectMediaIds(JSON.parse(row.roadmap || "[]"), used);
  }
  return used;
}

function categoryName(value) {
  if (typeof value !== "string") throw new HttpError(400, "Inserisci un nome di categoria valido.");
  const name = value.normalize("NFC").trim().replace(/\s+/g, " ");
  if (name.length < 1 || name.length > 40 || !/^[\p{L}\p{N}][\p{L}\p{N} '’&-]*$/u.test(name)) {
    throw new HttpError(400, "Il nome deve contenere da 1 a 40 lettere o numeri, con spazi, apostrofi, trattini o &.");
  }
  return name;
}

function plainText(value, max, field, required = false) {
  if (typeof value !== "string") throw new HttpError(400, `${field}: testo non valido.`);
  const result = value.normalize("NFC").replace(/\u0000/g, "").trim();
  if (result.length > max || (required && !result) || /[<>]/.test(result)) {
    throw new HttpError(400, `${field}: usa testo semplice${required ? " obbligatorio" : ""}, senza HTML, fino a ${max} caratteri.`);
  }
  return result;
}

async function validatePeople(db, input) {
  if (!Array.isArray(input) || input.length > 50) throw new HttpError(400, "Sono ammessi al massimo 50 profili.");
  const ids = new Set();
  return Promise.all(input.map(async (value) => {
    if (!value || typeof value !== "object" || typeof value.id !== "string" || !personIdPattern.test(value.id) || ids.has(value.id)) {
      throw new HttpError(400, "ID profilo mancante, duplicato o non valido.");
    }
    ids.add(value.id);
    const name = plainText(value.name, 72, "Nome pubblico");
    const role = plainText(value.role, 80, "Ruolo");
    const description = plainText(value.description, 1400, "Descrizione");
    const age = value.age === null || value.age === "" || value.age === undefined ? null : value.age;
    if (age !== null && (!Number.isInteger(age) || age < 1 || age > 120)) throw new HttpError(400, "L’età è facoltativa; usa un numero intero da 1 a 120, non una data di nascita.");
    if (typeof value.ageVisible !== "boolean" || (value.ageVisible && age === null)) throw new HttpError(400, "L’età può essere mostrata solo se è stata indicata esplicitamente.");
    if (typeof value.retired !== "boolean") throw new HttpError(400, "Stato del profilo non valido.");
    let image = null;
    if (value.image !== null && value.image !== undefined) {
      if (value.image.type === "asset" && value.image.src === "assets/gatto-personale.webp" && value.id === "fondatore-gatto") {
        image = { type: "asset", src: value.image.src, alt: plainText(value.image.alt, 180, "Testo alternativo", true) };
      } else if (value.image.type === "media" && typeof value.image.id === "string" && refPattern.test(value.image.id) &&
          await db.get("SELECT id FROM media WHERE id=?", value.image.id)) {
        image = { type: "media", id: value.image.id, alt: plainText(value.image.alt, 180, "Testo alternativo", true) };
      } else throw new HttpError(400, "Scegli una foto caricata in Studio o conserva l’immagine pubblica approvata del fondatore.");
    }
    if (value.image === null || value.image === undefined) image = null;
    if (!Array.isArray(value.socials) || value.socials.length > 8) throw new HttpError(400, "Sono ammessi al massimo 8 collegamenti social per profilo.");
    const seenIcons = new Set();
    const socials = value.socials.map((item) => {
      if (!item || !Object.hasOwn(socialNames, item.icon) || seenIcons.has(item.icon)) throw new HttpError(400, "Scegli un’icona social predefinita e non duplicata.");
      seenIcons.add(item.icon);
      const label = plainText(item.label ?? "", 48, "Testo del collegamento");
      const rawUrl = plainText(item.url, 2048, "URL", true);
      let url;
      try { url = new URL(rawUrl); } catch { throw new HttpError(400, "Ogni collegamento social deve essere un URL HTTPS valido."); }
      if (url.protocol !== "https:" || !url.hostname || url.username || url.password) throw new HttpError(400, "Ogni collegamento social deve essere un URL HTTPS senza credenziali incorporate.");
      return { icon: item.icon, label, url: url.href };
    });
    return { id: value.id, name, image, role, description, age, ageVisible: value.ageVisible, socials, retired: value.retired };
  }));
}

function peoplePublicationErrors(items) {
  const errors = [];
  for (const [index, person] of items.entries()) {
    if (person.retired) continue;
    const number = index + 1;
    if (!person.name) errors.push(`Profilo ${number}: inserisci il nome pubblico o nickname.`);
    if (!person.image) errors.push(`Profilo ${number}: scegli un’immagine del profilo.`);
    if (!person.role) errors.push(`Profilo ${number}: inserisci il ruolo.`);
    if (!person.description) errors.push(`Profilo ${number}: inserisci una descrizione.`);
  }
  return errors;
}

const publicPerson = ({ id, name, image, role, description, age, ageVisible, socials }) =>
  ({ id, name, image, role, description, age, ageVisible, socials });
const currentPeople = (previous, source) => previous?.people == null
  ? legacyPeopleFromTemplate(source.templates.get("chi-siamo.html")).map(publicPerson)
  : JSON.parse(previous.people);
const peopleToken = (config, identity, draft, previous) => sign(config.secret, JSON.stringify([
  "people", identity.csrf, draft.version, draft.doc, previous?.id || "", previous?.digest || "",
]));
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
  const previous = await db.get("SELECT id,digest,catalog,gallery,people FROM releases WHERE status='online' ORDER BY created DESC,updated DESC,id DESC LIMIT 1");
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
  return { source, doc, errors, articles, gallery: JSON.parse(previous?.gallery || "[]"),
    people: currentPeople(previous, source), token, previous: previous?.id || "", date: existing?.date || Date.now() };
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

async function enqueueSnapshot(config, db, { kind, draft, source, catalog, gallery, people, previous, releaseVersion = draft.version }) {
  if (await db.get("SELECT id FROM releases WHERE status='pending'")) throw new HttpError(409, "Un deploy è già in corso.");
  if (!Array.isArray(people)) throw new Error("Il catalogo Persone corrente è richiesto per ogni snapshot.");
  const id = randomUUID();
  // A negative release version marks a retirement event and carries its single-use nonce without a schema migration.
  // Only an explicit owner release promotes a roadmap draft.
  const baseline = previous && await db.get("SELECT roadmap FROM releases WHERE id=?", previous);
  const roadmap = kind === "roadmap" ? validateRoadmap(JSON.parse(draft.doc))
    : baseline?.roadmap ? JSON.parse(baseline.roadmap) : initialRoadmap;
  const { archive, digest } = await makeSnapshot({ roadmap, source, catalog, gallery, people, categories: await categoryRows(db), privacy: config.privacy,
    local: config.local, getMedia: async (id) => ({
      record: await db.get("SELECT * FROM media WHERE id=?", id), bytes: await readFile(webpFile(config, id)),
    }),
  });
  const path = snapshotFile(config, id);
  await writeFile(path, archive, { flag: "wx", mode: 0o600 });
  const now = Date.now();
  const isArticle = kind === "article";
  const table = isArticle ? "drafts" : kind === "roadmap" ? "roadmap_draft" : kind === "gallery" ? "gallery_draft" : "people_draft";
  let result;
  try {
    result = await db.run(`INSERT OR IGNORE INTO releases
      (id,kind,article,version,status,phase,catalog,gallery,people,roadmap,digest,created,updated,next)
      SELECT ?,?,?,?,'pending','queued',?,?,?,?,?,?,?,? FROM ${table}
      WHERE id=? AND version=? AND COALESCE((
      SELECT id FROM releases WHERE status='online' ORDER BY created DESC,updated DESC,id DESC LIMIT 1
      ),'')=? AND (? >= 0 OR NOT EXISTS (
        SELECT 1 FROM releases WHERE article=? AND version=? AND kind='article'
      ))`, id, kind, isArticle ? draft.id : null, releaseVersion, JSON.stringify(catalog), JSON.stringify(gallery),
      JSON.stringify(people), JSON.stringify(roadmap), digest, now, now, now, draft.id, draft.version, previous, releaseVersion, draft.id, releaseVersion);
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
  const previous = await db.get("SELECT id,digest,catalog,gallery,people FROM releases WHERE status='online' ORDER BY created DESC,updated DESC,id DESC LIMIT 1");
  if (!previous) throw new HttpError(409, "Non c’è un rilascio online da cui ritirare l’articolo.");
  const catalog = JSON.parse(previous.catalog);
  const article = catalog.find((item) => item.id === draft.id);
  if (!article || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(article.doc?.slug || "")) {
    throw new HttpError(409, "L’articolo non è presente nel catalogo online corrente.");
  }
  const source = await readTemplates();
  return { draft, previous, catalog, article, identity, source, people: currentPeople(previous, source) };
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

  await db.run("INSERT OR IGNORE INTO roadmap_draft VALUES(1,1,?,?)", JSON.stringify(initialRoadmap), Date.now());
  const roadmapDraft = () => db.get("SELECT * FROM roadmap_draft WHERE id=1");
  api.get("/roadmap", auth.owner, async (_req, res) => {
    const draft = await roadmapDraft();
    const items = validateRoadmap(JSON.parse(draft.doc));
    await validateRoadmapMedia(db, items);
    res.json({ version: draft.version, items, states });
  });
  api.put("/roadmap", auth.owner, async (req, res) => {
    const items = validateRoadmap(req.body?.items);
    await validateRoadmapMedia(db, items);
    const version = req.body.version;
    if (!Number.isSafeInteger(version)) throw new HttpError(400, "Versione non valida.");
    const result = await db.run("UPDATE roadmap_draft SET doc=?,updated=?,version=version+1 WHERE id=1 AND version=?",
      JSON.stringify(items), Date.now(), version);
    if (!result.changes) throw new HttpError(409, "Bozza modificata in un’altra sessione. Ricarica prima di salvare.");
    res.json({ version: version + 1, items });
  });

  async function roadmapState(req) {
    const draft = await roadmapDraft();
    if (draft.version !== req.body?.version) throw new HttpError(409, "Roadmap cambiata. Ricarica la bozza.");
    await validateRoadmapMedia(db, validateRoadmap(JSON.parse(draft.doc)));
    const previous = await db.get("SELECT id,catalog,gallery,people FROM releases WHERE status='online' ORDER BY created DESC,updated DESC,id DESC LIMIT 1");
    const token = sign(config.secret, JSON.stringify(["roadmap", req.identity.csrf, draft.version, draft.doc, previous?.id]));
    return { draft, previous, token, source: await readTemplates() };
  }
  api.post("/roadmap/preview", auth.owner, async (req, res) => {
    const { draft, source, token } = await roadmapState(req);
    const html = renderOverview(source.templates.get("roadmap.html"), JSON.parse(draft.doc));
    res.json({ token, html: html.slice(html.indexOf("<main"), html.indexOf("</main>") + 7)
      .replace(/assets\/viaggio\/([a-z0-9-]+)\.webp/g, "/studio/roadmap/assets/$1")
      .replace(/assets\/roadmap\/([a-f0-9-]+)\.webp/g, "/api/studio/roadmap/media/$1")
      .replace("<main", '<link rel="stylesheet" href="/studio/css/site.css"><main') });
  });

  api.get("/roadmap/library", auth.owner, async (_req, res) => {
    const media = await db.all("SELECT id,width,height,created FROM media ORDER BY created DESC,id DESC");
    res.json({
      assets: Object.entries(roadmapAssets).map(([id, label]) => ({ type: "asset", id, label })),
      media: media.map(({ id, width, height, created }) => ({ type: "media", id, width, height, created })),
    });
  });
  api.get("/roadmap/assets/:id", auth.owner, async (req, res) => {
    if (!Object.hasOwn(roadmapAssets, req.params.id)) throw new HttpError(404, "Immagine non disponibile.");
    res.type("image/webp").send(await readFile(new URL(`assets/viaggio/${req.params.id}.webp`, siteRoot)));
  });
  api.get("/roadmap/media/:id", auth.owner, async (req, res) => {
    if (invalidId(req.params.id) || !await db.get("SELECT id FROM media WHERE id=?", req.params.id)) {
      throw new HttpError(404, "Immagine non disponibile.");
    }
    res.type("image/webp").send(await readFile(webpFile(config, req.params.id)));
  });
  let roadmapUploads = 0;
  api.post("/roadmap/media", auth.owner, express.raw({ type: "application/octet-stream", limit: uploadLimit }), async (req, res) => {
    await consumeLimit(db, "roadmap-upload:" + req.identity.id, 60000, 12);
    if (roadmapUploads >= 2) throw new HttpError(429, "Caricamenti in corso. Riprova tra poco.");
    roadmapUploads++;
    try { res.status(201).json(await upload(config, db, req.body, req.identity.id)); }
    finally { roadmapUploads--; }
  });

  api.get("/applications", auth.owner, async (_req, res) => {
    const row = await db.get("SELECT enabled,message,version,updated,updated_by FROM application_control WHERE id=1");
    const configured = formEnabled(config, "application");
    res.json({ enabled: row.enabled === 1, effective: configured && row.enabled === 1,
      configured, message: row.message, version: row.version, updated: row.updated, updatedBy: row.updated_by });
  });
  api.put("/applications", auth.owner, async (req, res) => {
    if (!Number.isSafeInteger(req.body?.version) || req.body.version < 1 || typeof req.body.enabled !== "boolean") {
      throw new HttpError(400, "Stato o versione delle candidature non validi.");
    }
    const message = plainText(req.body.message, 180, "Messaggio pubblico", true);
    if (req.body.enabled && !formEnabled(config, "application")) {
      throw new HttpError(409, "Le candidature non possono essere aperte finché l’integrazione non è configurata.");
    }
    const now = Date.now();
    const results = await db.batch([
      run("UPDATE application_control SET enabled=?,message=?,version=version+1,updated=?,updated_by=? WHERE id=1 AND version=?",
        Number(req.body.enabled), message, now, req.identity.id, req.body.version),
      run("INSERT INTO application_audit(enabled,message,changed,changed_by) SELECT enabled,message,updated,updated_by FROM application_control WHERE changes()=1 AND id=1 AND version=? AND updated_by=? AND updated=?",
        req.body.version + 1, req.identity.id, now),
    ]);
    if (!results[0].changes) throw new HttpError(409, "Le impostazioni delle candidature sono cambiate. Ricarica prima di salvare.");
    const row = await db.get("SELECT enabled,message,version,updated,updated_by FROM application_control WHERE id=1");
    res.json({ enabled: row.enabled === 1, effective: formEnabled(config, "application") && row.enabled === 1,
      configured: formEnabled(config, "application"), message: row.message, version: row.version,
      updated: row.updated, updatedBy: row.updated_by });
  });
  api.post("/roadmap/publish", auth.owner, async (req, res) => {
    checkPublishing(config);
    const { draft, previous, token, source } = await roadmapState(req);
    if (req.body.confirm !== true || !equal(req.body.token || "", token)) {
      throw new HttpError(409, "Controlla di nuovo l’anteprima e conferma la pubblicazione.");
    }
    const id = await enqueueSnapshot(config, db, { kind: "roadmap", draft, source,
      catalog: JSON.parse(previous?.catalog || "[]"), gallery: JSON.parse(previous?.gallery || "[]"),
      people: currentPeople(previous, source), previous: previous?.id || "" });
    res.status(202).json({ id, status: "In pubblicazione", simulated: config.local });
  });

  const peopleTemplate = (await readTemplates()).templates.get("chi-siamo.html");
  await db.run("INSERT OR IGNORE INTO people_draft VALUES(1,1,?,?)",
    JSON.stringify(legacyPeopleFromTemplate(peopleTemplate)), Date.now());

  async function peopleState() {
    const draft = await db.get("SELECT * FROM people_draft WHERE id=1");
    const previous = await db.get("SELECT id,digest,catalog,gallery,people FROM releases WHERE status='online' ORDER BY created DESC,updated DESC,id DESC LIMIT 1");
    const source = await readTemplates();
    return { draft, previous, source, liveItems: currentPeople(previous, source) };
  }

  async function peopleView() {
    const { draft, previous, liveItems } = await peopleState();
    const latest = await db.get("SELECT status,version,note FROM releases WHERE kind='people' ORDER BY created DESC,updated DESC,id DESC LIMIT 1");
    const liveById = new Map(liveItems.map((item) => [item.id, item]));
    const items = JSON.parse(draft.doc).map((person) => {
      const online = liveById.get(person.id);
      const status = online
        ? (person.retired ? "Online · ritiro in bozza" : JSON.stringify(publicPerson(person)) === JSON.stringify(publicPerson(online)) ? "Online" : "Online · modifiche in bozza")
        : (person.retired ? "Ritirato" : "Bozza");
      return { ...person, status, online: Boolean(online) };
    });
    for (const person of liveItems) {
      if (!items.some((item) => item.id === person.id)) items.push({ ...person, retired: false, status: "Online", online: true });
    }
    return { version: draft.version, updated: draft.updated, items, liveItems, latest, release: previous?.id || "" };
  }

  api.get("/people", auth.owner, async (_req, res) => res.json(await peopleView()));
  api.put("/people", auth.owner, async (req, res) => {
    const { version, items: input } = req.body ?? {};
    if (!Number.isSafeInteger(version) || version < 1) throw new HttpError(400, "Versione Persone non valida.");
    const draft = await db.get("SELECT * FROM people_draft WHERE id=1");
    if (version !== draft.version) throw new HttpError(409, "Le persone sono cambiate. Ricarica la sezione prima di salvare.");
    const items = await validatePeople(db, input);
    const existingIds = new Set(JSON.parse(draft.doc).map(({ id }) => id));
    if ([...existingIds].some((id) => !items.some((person) => person.id === id))) {
      throw new HttpError(409, "I profili esistenti non si eliminano dalla bozza. Usa Ritira dal sito per quelli online.");
    }
    const doc = JSON.stringify(items);
    if (doc !== draft.doc) {
      const saved = await db.run("UPDATE people_draft SET doc=?,version=version+1,updated=? WHERE id=1 AND version=?", doc, Date.now(), version);
      if (!saved.changes) throw new HttpError(409, "Le persone sono cambiate durante il salvataggio. Ricarica la sezione.");
    }
    res.json(await peopleView());
  });

  let peopleUploads = 0;
  api.post("/people/media", auth.owner, express.raw({ type: "application/octet-stream", limit: uploadLimit }), async (req, res) => {
    await consumeLimit(db, "people-upload:" + req.identity.id, 60000, 12);
    if (peopleUploads >= 2) throw new HttpError(429, "Caricamenti in corso. Riprova tra poco.");
    peopleUploads++;
    try { res.status(201).json(await upload(config, db, req.body, req.identity.id)); }
    finally { peopleUploads--; }
  });
  api.get("/people/media/:id", auth.owner, async (req, res) => {
    if (invalidId(req.params.id) || !await db.get("SELECT id FROM media WHERE id=?", req.params.id)) throw new HttpError(404, "Immagine non trovata.");
    res.type("image/webp").send(await readFile(webpFile(config, req.params.id)));
  });
  api.get("/people/preview-asset", auth.owner, async (req, res) => {
    const path = req.query.path;
    if (!["assets/icons.svg", "assets/gatto-personale.webp", "assets/studio.webp", "assets/viaggio/prato.webp", "assets/viaggio/tramonto.webp"].includes(path)) throw new HttpError(404, "File non disponibile nell’anteprima.");
    res.type(path.endsWith(".svg") ? "image/svg+xml" : "image/webp").send(await readFile(new URL(path, siteRoot)));
  });

  api.post("/people/prepare", auth.owner, async (req, res) => {
    const { draft, previous } = await peopleState();
    const items = await validatePeople(db, JSON.parse(draft.doc));
    res.json({ version: draft.version, release: previous?.id || "", token: peopleToken(config, req.identity, draft, previous),
      errors: peoplePublicationErrors(items), items });
  });
  api.post("/people/preview", auth.owner, async (req, res) => {
    const { draft, previous, source } = await peopleState();
    if (req.body?.version !== draft.version || !equal(req.body?.token || "", peopleToken(config, req.identity, draft, previous))) {
      throw new HttpError(409, "Persone o catalogo online cambiati. Genera di nuovo l’anteprima.");
    }
    const items = await validatePeople(db, JSON.parse(draft.doc));
    res.json({ html: renderPeoplePreview(source.templates.get("chi-siamo.html"), items.filter((person) => !person.retired)) });
  });
  api.post("/people/publish", auth.owner, async (req, res) => {
    checkPublishing(config);
    if (req.body?.confirm !== true) throw new HttpError(400, "Conferma esplicitamente la pubblicazione delle Persone.");
    const { draft, previous, source } = await peopleState();
    if (req.body?.version !== draft.version || !equal(req.body?.token || "", peopleToken(config, req.identity, draft, previous)) ||
        req.body?.release !== (previous?.id || "")) throw new HttpError(409, "Persone o catalogo online cambiati. Genera un’altra anteprima.");
    const items = await validatePeople(db, JSON.parse(draft.doc));
    const errors = peoplePublicationErrors(items);
    if (errors.length) throw new HttpError(422, errors.join(" "));
    const id = await enqueueSnapshot(config, db, { kind: "people", draft, source,
      catalog: JSON.parse(previous?.catalog || "[]"), gallery: JSON.parse(previous?.gallery || "[]"),
      people: items.filter((person) => !person.retired).map(publicPerson), previous: previous?.id || "" });
    res.status(202).json({ id, status: "In pubblicazione", simulated: config.local });
  });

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
      gallery: prepared.gallery, people: prepared.people, source: prepared.source, previous: prepared.previous });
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
    const catalog = state.catalog.filter((item) => item.id !== state.draft.id);
    const id = await enqueueSnapshot(config, db, { kind: "article", draft: state.draft, source: state.source, catalog,
      gallery: JSON.parse(state.previous.gallery || "[]"), people: state.people, previous: state.previous.id, releaseVersion: -nonce });
    res.status(202).json({ id, status: "In pubblicazione", simulated: config.local });
  });

  async function galleryState() {
    const draft = await db.get("SELECT * FROM gallery_draft WHERE id=1");
    const previous = await db.get("SELECT id,catalog,gallery,people FROM releases WHERE status='online' ORDER BY created DESC,updated DESC,id DESC LIMIT 1");
    const source = await readTemplates();
    return { draft, previous, source, people: currentPeople(previous, source) };
  }
  async function galleryView() {
    const { draft, previous } = await galleryState();
    const release = await db.get("SELECT status,version,note FROM releases WHERE kind='gallery' ORDER BY created DESC LIMIT 1");
    const items = JSON.parse(draft.doc);
    const liveItems = JSON.parse(previous?.gallery || "[]");
    const used = await usedMediaIds(db);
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
    const used = await usedMediaIds(db);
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
    const { draft, previous, source, people } = await galleryState();
    if (req.body.version !== draft.version || !equal(req.body.token, galleryToken(req.identity, draft, previous))) {
      throw new HttpError(409, "Bozza o versione online cambiata. Genera un’altra anteprima.");
    }
    const gallery = await validateGallery(db, JSON.parse(draft.doc));
    const id = await enqueueSnapshot(config, db, { kind: "gallery", draft, gallery, source, people,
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
