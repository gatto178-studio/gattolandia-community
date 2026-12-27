import { DatabaseSync } from "node:sqlite";
import { readFile } from "node:fs/promises";
import { openDatabase } from "../src/db.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { unzipSync, zipSync } from "fflate";
import sharp from "sharp";
import { configuration, localConfig, localActors, publicOrigin } from "../src/config.mjs";
import { createService } from "../src/server.mjs";
import { makeSnapshot, publicFiles, readTemplates, renderPeoplePreview } from "../src/content.mjs";
import { RemoteError, issueFor, messageFor, networkAdapter, publicBugIssue } from "../src/integrations.mjs";
import { contentFor } from "../src/newsletter.mjs";
import { responseData } from "../admin/response.mjs";
import { createGatewayPresence } from "../src/gateway.mjs";
import { announcementOutcome } from "../admin/owner.js";

const work = resolve(process.env.GATTO_TEST_WORK || "data/community-verifications");
await mkdir(work, { recursive: true });

test("Diario e Aggiornamenti usano il catalogo pubblicato ordinato, senza duplicare il primo", async () => {
  const source = await readTemplates();
  const imageBytes = await sharp({ create: { width: 640, height: 360, channels: 3, background: "#456" } }).webp().toBuffer();
  const mediaRecords = new Map();
  const makeArticle = ({ title, slug, date, cover = true, slots = [] }) => {
    const image = cover ? { id: randomUUID(), alt: `${title}: concept illustrativo`, caption: "Concept", width: "full", align: "center" } : null;
    if (image) mediaRecords.set(image.id, { record: { width: 640, height: 360 }, bytes: imageBytes });
    return { testOnly: false, date, doc: { title, slug, summary: `Sintesi di ${title}.`, author: "Autore approvato", cover: image,
      slots, sections: [{ type: "markdown", body: "Testo di prova pubblicato." }] } };
  };
  const render = async (catalog) => {
    const result = await makeSnapshot({ source, catalog, getMedia: async (id) => mediaRecords.get(id), local: false });
    return Object.fromEntries(Object.entries(result.members).map(([path, bytes]) => [path, Buffer.from(bytes).toString("utf8")]));
  };
  const followBlock = "<h3 id=\"updates-diary-title\">Cronaca dei lavori</h3>";

  const empty = await render([]);
  assert.match(empty["diario.html"], /Non ci sono ancora articoli pubblicati/);
  assert.doesNotMatch(empty["diario.html"], /diary-feature|diary-archive/);
  assert.match(empty["segui.html"], /data-latest-update[\s\S]*Qualificazione/);
  assert.match(empty["segui.html"], new RegExp(followBlock.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.ok(empty["assets/css/site.css"]);

  const singleArticle = makeArticle({ title: "Una sola pubblicazione", slug: "una-sola-pubblicazione", date: 200 });
  const single = await render([singleArticle]);
  assert.equal((single["diario.html"].match(/<h2>Una sola pubblicazione<\/h2>/g) || []).length, 1);
  assert.doesNotMatch(single["diario.html"], /<section class=\"diary-archive\"/);
  assert.match(single["diario.html"], /assets\/diario\/[a-f0-9-]+\.webp/);
  assert.match(single["segui.html"], /class=\"latest-update-card\"[\s\S]*Una sola pubblicazione[\s\S]*Leggi l’articolo/);
  const singleImage = /<img src=\"(assets\/diario\/[^\"]+)\"/.exec(single["segui.html"]);
  assert.ok(singleImage && single[singleImage[1]], "la copertina featured è presente nell’archivio esportato");

  const slot = source.slots.find((item) => item.page === "index.html");
  const older = makeArticle({ title: "Articolo precedente", slug: "articolo-precedente", date: 100, slots: [slot.key] });
  const latest = makeArticle({ title: "Pubblicazione più recente", slug: "pubblicazione-recente", date: 300, cover: false });
  const multiple = await render([older, latest]);
  const diary = multiple["diario.html"];
  const updates = multiple["segui.html"];
  assert.match(diary, /<h2>Pubblicazione più recente<\/h2>/);
  assert.match(diary, /<h2 id=\"archivio\">Archivio<\/h2>/);
  assert.equal((diary.match(/<h2>Pubblicazione più recente<\/h2>/g) || []).length, 1);
  assert.match(diary, /<h3><a href="diario\/articolo-precedente\.html">Articolo precedente<\/a><\/h3>/);
  assert.doesNotMatch(diary.slice(diary.indexOf("<article class=\"diary-feature\">"), diary.indexOf("<section class=\"diary-archive\"")), /<img/,
    "l’articolo più recente può non avere copertina senza generare un’immagine rotta");
  assert.match(updates, /<h3>Pubblicazione più recente<\/h3>/);
  assert.doesNotMatch(updates, /update-cover/);
  assert.doesNotMatch(updates, /Articolo precedente/,
    "lo slot Home dell’articolo vecchio non influenza l’ordinamento di Ultimo aggiornamento");
  assert.match(diary, /diario\/articolo-precedente\.html/);
  assert.ok(multiple["diario/articolo-precedente.html"]);
  assert.ok(multiple["diario/pubblicazione-recente.html"]);
  for (const match of diary.matchAll(/href=\"(diario\/[^\"]+\.html)\"/g)) assert.ok(multiple[match[1]], `href esportato valido: ${match[1]}`);
  const oldCover = /<img src=\"(assets\/diario\/[^\"]+)\"/.exec(diary.slice(diary.indexOf("<section class=\"diary-archive\"")));
  assert.ok(oldCover && multiple[oldCover[1]], "la miniatura dell’articolo precedente usa il media del catalogo");
  assert.match(multiple["diario/pubblicazione-recente.html"], /href=\"\.\.\/diario\.html\"/,
    "il percorso del footer resta relativo nella pagina annidata dell’articolo");
  for (const page of ["index.html", "mondo.html", "roadmap.html", "diario.html", "galleria.html", "chi-siamo.html", "collabora.html", "privacy.html", "segui.html"]) {
    assert.match(multiple[page], /href=\"diario\.html\"(?: aria-current=\"page\")?>Diario<\/a>/, `${page} ha il link Diario stabile nel footer`);
    assert.doesNotMatch(multiple[page], /senza tracciamento/);
  }
});

test("Home, Mondo, Roadmap e Collabora distinguono prove, Diario, avvisi e candidatura", async () => {
  const source = await readTemplates();
  const screenshotBytes = await sharp({ create: { width: 1680, height: 945, channels: 3, background: "#456" } }).webp().toBuffer();
  const mediaRecords = new Map();
  const makeArticle = ({ title, slug, date, image = true, slots = [] }) => {
    const proof = image ? {
      id: randomUUID(), alt: "Screenshot della foce orientale nel mondo di test", caption: "Foce orientale",
      width: "full", align: "center",
    } : null;
    if (proof) mediaRecords.set(proof.id, { record: { width: 1680, height: 945 }, bytes: screenshotBytes });
    return {
      testOnly: false,
      date,
      doc: {
        title, slug, summary: `Sintesi di ${title}.`, author: "Autore approvato", cover: null, slots,
        sections: [
          { type: "markdown", body: "La foce è stata provata in Minecraft." },
          ...(proof ? [{ type: "image", ...proof }] : []),
        ],
      },
    };
  };
  const render = async (catalog, gallery = []) => makeSnapshot({
    source,
    catalog,
    gallery,
    getMedia: async (id) => mediaRecords.get(id),
    local: false,
  });
  const html = (snapshot, path) => Buffer.from(snapshot.members[path]).toString("utf8");
  const targetSlug = "prima-prova-foce-orientale";
  const slot = source.slots.find((item) => item.page === "index.html" && item.id === "home-ultimo");

  const empty = await render([]);
  assert.doesNotMatch(html(empty, "index.html"), /data-home-game-proof|data-focus-article/,
    "senza l’articolo pubblicato non restano CTA o media della prova vuoti");
  assert.match(html(empty, "mondo.html"), /mondo-023\.webp/);
  assert.doesNotMatch(html(empty, "mondo.html"), /estuary-game-figure|estuary-article-link/);

  const proof = makeArticle({ title: "La prima prova in gioco", slug: targetSlug, date: 300, slots: [slot.key] });
  const one = await render([proof]);
  const home = html(one, "index.html");
  const roadmap = html(one, "roadmap.html");
  const mondo = html(one, "mondo.html");
  const proofImage = proof.doc.sections.find((section) => section.type === "image");
  const proofPath = `assets/diario/${proofImage.id}.webp`;
  assert.ok(one.members[proofPath], "lo screenshot del catalogo viene incluso nello snapshot");
  assert.doesNotMatch(home + roadmap, /prima-prova-foce-orientale|data-home-game-proof|data-focus-article/);
  assert.match(html(one, "diario.html"), /prima-prova-foce-orientale/);
  assert.equal((roadmap.match(/<details class="phase /g) || []).length, 9);
  assert.match(home, /Qualificazione/);
  assert.doesNotMatch(roadmap, /datetime="2026-12-15"/,
    "il testo aggiornato non eredita una data non verificata");
  assert.match(mondo, /Concept · Dalla costa alla foce orientale/);
  assert.match(mondo, new RegExp(`href="diario/${targetSlug}\\.html"`),
    "senza immagine Galleria marcata per la foce, resta il collegamento al Diario");
  assert.match(mondo, /estuary-article-link/);
  assert.ok(new URL(`diario/${targetSlug}.html`, "https://gattolandia.gattogamer178.it/gattolandia-community/").pathname
    .startsWith("/gattolandia-community/diario/"), "il permalink relativo funziona sotto il prefisso Pages");
  const collabora = html(one, "collabora.html");
  assert.match(collabora, /href="#candidature-titolo">Candidati al team/);
  assert.match(collabora, /href="#suggerimenti">Proponi un suggerimento/);
  assert.match(collabora, /href="#bug-vetrina">Segnala un bug del sito/);
  assert.match(collabora, /non è una candidatura per sviluppare la vetrina del sito/);

  const olderSlot = makeArticle({ title: "Evidenza scelta in Studio", slug: "evidenza-studio", date: 100, image: false, slots: [slot.key] });
  const newer = makeArticle({ title: "La prima prova in gioco", slug: targetSlug, date: 300 });
  const distinct = await render([olderSlot, newer]);
  const distinctHome = html(distinct, "index.html");
  assert.match(distinctHome, /Evidenza scelta in Studio/);
  assert.doesNotMatch(distinctHome, /prima-prova-foce-orientale|data-home-latest/);
  assert.match(html(distinct, "segui.html"), /<h3>La prima prova in gioco<\/h3>/,
    "Aggiornamenti segue l’ordine del catalogo e ignora la selezione dello slot Home");

  const noArticleImage = makeArticle({ title: "La prima prova in gioco", slug: targetSlug, date: 300, image: false });
  const textOnly = await render([noArticleImage]);
  const textOnlyHome = html(textOnly, "index.html");
  assert.doesNotMatch(textOnlyHome, /prima-prova-foce-orientale/);
  assert.doesNotMatch(textOnlyHome, /home-game-proof-figure|data-home-game-proof-media/,
    "senza immagine approvata resta solo il link testuale, senza riquadro vuoto");

  const relatedGameId = randomUUID();
  const unrelatedGameId = randomUUID();
  mediaRecords.set(relatedGameId, { record: { width: 1680, height: 945 }, bytes: screenshotBytes });
  mediaRecords.set(unrelatedGameId, { record: { width: 1680, height: 945 }, bytes: screenshotBytes });
  const withGame = await render([proof], [
    { id: unrelatedGameId, kind: "game", estuary: false, alt: "Immagine di un’altra zona", caption: "Altra zona" },
    { id: relatedGameId, kind: "game", estuary: true, alt: "Foce orientale nel mondo di test", caption: "Prova approvata" },
  ]);
  const worldWithGame = html(withGame, "mondo.html");
  const gamePath = `assets/galleria/${relatedGameId}.webp`;
  assert.ok(withGame.members[gamePath], "lo screenshot Galleria marcato per la foce viene esportato");
  assert.match(worldWithGame, /Concept · Dalla costa alla foce orientale/);
  assert.match(worldWithGame, /Prova in gioco · mondo di test · Prova approvata/);
  assert.match(worldWithGame, new RegExp(`href="${gamePath}"[\\s\\S]*src="${gamePath}"`),
    "la prova in gioco resta apribile al file pubblico esportato");
  assert.doesNotMatch(worldWithGame, new RegExp(unrelatedGameId),
    "il Mondo non riusa screenshot di gioco non marcati per la foce");
});

test("Le copertine del Diario hanno un riquadro largo e l'Archivio resta compatto", async () => {
  const source = await readTemplates();
  const portraitBytes = await sharp({ create: { width: 600, height: 900, channels: 3, background: "#456" } }).webp().toBuffer();
  const landscapeBytes = await sharp({ create: { width: 1600, height: 900, channels: 3, background: "#234" } }).webp().toBuffer();
  const mediaRecords = new Map();
  const makeArticle = ({ title, slug, date, orientation = "landscape" }) => {
    const dimensions = orientation === "portrait" ? { width: 600, height: 900 } : { width: 1600, height: 900 };
    const bytes = orientation === "portrait" ? portraitBytes : landscapeBytes;
    const cover = orientation === "none" ? null : { id: randomUUID(), alt: `${title}: media di prova`, caption: "Media di prova", width: "full", align: "center" };
    if (cover) mediaRecords.set(cover.id, { record: dimensions, bytes });
    return { testOnly: false, date, doc: { title, slug, summary: `Sintesi di ${title}.`, author: "Autore approvato", cover,
      slots: [], sections: [{ type: "markdown", body: "Contenuto di prova." }] } };
  };
  const result = await makeSnapshot({
    source,
    catalog: [
      makeArticle({ title: "Copertina verticale", slug: "copertina-verticale", date: 100, orientation: "portrait" }),
      makeArticle({ title: "Senza copertina", slug: "senza-copertina", date: 200, orientation: "none" }),
      makeArticle({ title: "Copertina orizzontale", slug: "copertina-orizzontale", date: 300, orientation: "landscape" }),
    ],
    getMedia: async (id) => mediaRecords.get(id),
    local: false,
  });
  const html = Buffer.from(result.members["diario.html"]).toString("utf8");
  const updates = Buffer.from(result.members["segui.html"]).toString("utf8");
  const css = Buffer.from(result.members["assets/css/site.css"]).toString("utf8");

  assert.match(html, /class="diary-feature-media"[\s\S]*width="1600" height="900"/);
  assert.match(html, /class="diary-card has-cover"[\s\S]*width="600" height="900"/);
  assert.match(html, /<article class="diary-card">\s*<div class="diary-card-copy">[\s\S]*Senza copertina/,
    "l'articolo senza copertina occupa la colonna testuale senza uno slot immagine vuoto");
  assert.match(updates, /class="update-cover"[\s\S]*width="1600" height="900"/);
  assert.match(css, /\.diary-feature-media > \.diary-cover \{[^}]*aspect-ratio: 16 \/ 9;/);
  assert.match(css, /\.diary-feature-media > \.diary-cover img \{[^}]*height: 100%;[^}]*object-fit: contain;/);
  assert.match(css, /\.diary-card\.has-cover \{ grid-template-columns: minmax\(0, 12rem\) minmax\(0, 1fr\); \}/);
  assert.match(css, /\.update-cover \.diary-cover img \{ width: 100%; aspect-ratio: 16 \/ 9; object-fit: cover;/,
    "la copertina larga di Aggiornamenti conserva il comportamento esistente");
});

async function eventually(poll, label) {
  for (let i = 0; i < 160; i++) {
    const result = await poll();
    if (result) return result;
    await pause(40);
  }
  throw new Error("Timeout: " + label);
}
async function start(config, hooks) {
  const service = await createService(config, hooks);
  const server = await new Promise((resolve) => {
    const instance = service.app.listen(0, "127.0.0.1", () => resolve(instance));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  config.api = base;
  config.origins = [base];
  return { ...service, base, configuredOrigins: config.origins, async stop() {
    await new Promise((resolve) => server.close(resolve));
    await service.close();
  } };
}

function api(service, credentials) {
  return async (path, { method = "GET", data, headers = {}, body } = {}) => {
    const response = await fetch(service.base + path, { method, redirect: "manual", headers: {
      Origin: service.base, ...(credentials ? { Cookie: credentials.cookie, "X-CSRF-Token": credentials.csrf } : {}),
      ...(data ? { "Content-Type": "application/json" } : {}), ...headers,
    }, body: body || (data ? JSON.stringify(data) : undefined) });
    const parsed = response.headers.get("content-type")?.includes("json") ? await response.json() : Buffer.from(await response.arrayBuffer());
    return { status: response.status, headers: response.headers, value: parsed };
  };
}

async function login(service, role) {
  const response = await api(service)("/auth/local", { method: "POST", data: { actor: role } });
  assert.equal(response.status, 204, JSON.stringify(response.value));
  const cookie = response.headers.getSetCookie()[0].split(";")[0];
  const session = await api(service, { cookie })("/api/studio/session");
  assert.equal(session.status, 200);
  return { cookie, ...session.value };
}

test("config storage Pages incompleta lascia avviare API e blocca solo la pubblicazione", async () => {
  const data = await mkdtemp(join(work, "pages-config-"));
  const configPath = join(data, "config.yml");
  await writeFile(configPath, `discord:\n  owner: "855094337985314817"\n  editors: []\ngithub:\n  pagesRepo: "gatto178-studio/gattolandia-community"\n  pagesRef: main\nintegrations:\n  oauth: true\n  pages: true\n  forms: false\n  applications: false\n  suggestions: false\n  bugReports: false\n  newsletter: false\n  gatewayPresence: false\n`);
  const keys = ["GATTO_CONFIG", "GATTO_DATA", "GATTO_SECRET", "DISCORD_CLIENT_ID", "DISCORD_CLIENT_SECRET", "GITHUB_PAGES_TOKEN"];
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  process.env.GATTO_CONFIG = configPath;
  process.env.GATTO_DATA = data;
  process.env.GATTO_SECRET = "a".repeat(64);
  process.env.DISCORD_CLIENT_ID = "123456789012345678";
  process.env.DISCORD_CLIENT_SECRET = "fixture-oauth-secret";
  process.env.GITHUB_PAGES_TOKEN = "fixture-actions-token";
  let service;
  try {
    const config = await configuration(false);
    assert.equal(config.publish, true);
    assert.equal(config.pagesReady, false);
    assert.match(config.publicationError, /storage privato Pages/);
    service = await start(config);
    assert.equal((await api(service)("/healthz")).status, 200);
    assert.equal((await api(service)("/api/studio/session")).status, 401);
  } finally {
    if (service) await service.stop();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

test("migrazione v3 mantiene rilasci e riferimenti", async () => {
  const dir = await mkdtemp(join(work, "gallery-v3-"));
  const file = join(dir, "migration.sqlite");
  const legacy = new DatabaseSync(file);
  for (const migration of ["001-initial", "002-community", "003-pages-storage"]) {
    legacy.exec(await readFile(new URL(`../src/${migration}.sql`, import.meta.url), "utf8"));
  }
  legacy.exec(`INSERT INTO drafts VALUES('article',7,'{}',1);
    INSERT INTO releases(id,article,version,status,phase,catalog,digest,created,updated,next,workflow_run_id)
    VALUES('existing','article',7,'online','done','[]','fixture',1,1,1,123)`);
  legacy.close();
  const db = await openDatabase(file, true);
  try {
    assert.equal((await db.get("PRAGMA user_version")).user_version, 8);
    assert.deepEqual(await db.get("SELECT article,kind,version,gallery,workflow_run_id FROM releases WHERE id='existing'"),
      { article: "article", kind: "article", version: 7, gallery: "[]", workflow_run_id: 123 });
    assert.deepEqual(await db.all("PRAGMA foreign_key_check"), []);
  } finally { await db.close(); }
});

test("migrazione v4 aggiunge categorie senza alterare bozze, revisioni o release", async () => {
  const dir = await mkdtemp(join(work, "diary-categories-v4-"));
  const file = join(dir, "migration.sqlite");
  const legacy = new DatabaseSync(file);
  for (const migration of ["001-initial", "002-community", "003-pages-storage", "004-gallery"]) {
    legacy.exec(await readFile(new URL(`../src/${migration}.sql`, import.meta.url), "utf8"));
  }
  legacy.exec(`INSERT INTO drafts VALUES('kept',3,'{"title":"Bozza conservata"}',123);
    INSERT INTO versions VALUES('kept',3,'{"title":"Bozza conservata"}','editor-fixture',123);
    INSERT INTO releases(id,article,version,status,phase,catalog,digest,created,updated,next,kind,gallery)
      VALUES('release-kept','kept',3,'online','done','[{"id":"kept"}]','digest-fixture',1,2,2,'article','[]');`);
  legacy.close();
  const db = await openDatabase(file, true);
  try {
    assert.equal((await db.get("PRAGMA user_version")).user_version, 8);
    assert.deepEqual(await db.get("SELECT version,doc,updated FROM drafts WHERE id='kept'"),
      { version: 3, doc: '{"title":"Bozza conservata"}', updated: 123 });
    assert.equal((await db.all("SELECT version FROM versions WHERE id='kept'")).length, 1);
    assert.equal((await db.get("SELECT catalog FROM releases WHERE id='release-kept'")).catalog, '[{"id":"kept"}]');
    assert.deepEqual((await db.all("SELECT id,name,archived,version FROM diary_categories ORDER BY id")).map(({ id, name, archived, version }) => ({ id, name, archived, version })), [
      { id: "annunci", name: "Annunci", archived: 0, version: 1 },
      { id: "mondo", name: "Mondo", archived: 0, version: 1 },
      { id: "sviluppo", name: "Sviluppo", archived: 0, version: 1 },
      { id: "test", name: "Test", archived: 0, version: 1 },
    ]);
    assert.deepEqual(await db.all("PRAGMA foreign_key_check"), []);
  } finally { await db.close(); }
});

test("migrazione schema 5 conserva release e inizializza il fondatore nello Studio Persone", async () => {
  const data = await mkdtemp(join(work, "people-v5-"));
  const file = join(data, "community.sqlite");
  const legacy = new DatabaseSync(file);
  for (const migration of ["001-initial", "002-community", "003-pages-storage", "004-gallery", "005-diario-categories"]) {
    legacy.exec(await readFile(new URL(`../src/${migration}.sql`, import.meta.url), "utf8"));
  }
  legacy.exec(`INSERT INTO drafts VALUES('kept',2,'{"title":"Articolo conservato"}',10);
    INSERT INTO versions VALUES('kept',2,'{"title":"Articolo conservato"}','editor-fixture',10);
    INSERT INTO releases(id,article,version,status,phase,catalog,digest,created,updated,next,kind,gallery)
      VALUES('legacy-online','kept',2,'online','done','[]','legacy-digest',1,2,2,'article','[]');`);
  legacy.close();
  const service = await start(localConfig({ data, tick: 10000 }));
  try {
    assert.equal((await service.db.get("PRAGMA user_version")).user_version, 8);
    assert.deepEqual(await service.db.get("SELECT article,kind,version,gallery,people FROM releases WHERE id='legacy-online'"),
      { article: "kept", kind: "article", version: 2, gallery: "[]", people: null });
    assert.equal((await service.db.get("SELECT COUNT(*) AS n FROM versions WHERE id='kept'")).n, 1);
    const owner = api(service, await login(service, "owner"));
    const editor = api(service, await login(service, "editor"));
    const people = await owner("/api/studio/people");
    assert.equal(people.status, 200);
    assert.equal(people.value.items[0].id, "fondatore-gatto");
    assert.equal(people.value.items[0].name, "Gatto_Gamer178");
    assert.equal(people.value.items[0].age, 21);
    assert.equal(people.value.items[0].ageVisible, true);
    assert.deepEqual(people.value.items[0].socials.map(({ icon, url }) => ({ icon, url })), [
      { icon: "twitch", url: "https://www.twitch.tv/gatto_gamer178" },
      { icon: "discord", url: "https://discord.com/users/855094337985314817" },
    ]);
    assert.equal(people.value.items[0].status, "Online", "il profilo statico legacy non scompare prima del primo rilascio Persone");
  } finally { await service.stop(); }
});

test("Studio Persone è owner-only, pubblica con conferma e sopravvive ai rilasci successivi", async () => {
  let failNextPeople = false;
  const data = await mkdtemp(join(work, "people-studio-"));
  const service = await start(localConfig({ data, tick: 35 }), {
    release(release) {
      // The queue adapter receives the release id/digest but not its kind.
      // This flag is set immediately before the single People release below.
      if (failNextPeople) {
        failNextPeople = false;
        return { status: "error", diagnostics: [{ stage: "deploy", phase: "pages", http: 500 }],
          runUrl: "https://github.com/gatto178-studio/gattolandia-community/actions/runs/188" };
      }
      return "online";
    },
  });
  try {
    const ownerSession = await login(service, "owner");
    const owner = api(service, ownerSession);
    const editor = api(service, await login(service, "editor"));
    assert.equal((await editor("/api/studio/people")).status, 403, "anche la lettura del catalogo richiede owner");
    assert.equal((await editor("/api/studio/people/preview-asset?path=assets/studio.webp")).status, 403);
    assert.equal((await editor("/studio/people.js")).status, 403);
    assert.equal((await editor("/api/studio/people/prepare", { method: "POST" })).status, 403);
    assert.equal((await editor("/api/studio/people/preview", { method: "POST", data: {} })).status, 403);
    assert.equal((await editor("/api/studio/people/publish", { method: "POST", data: { confirm: true } })).status, 403);
    const deniedUpload = await editor("/api/studio/people/media", { method: "POST", body: Buffer.from("private"),
      headers: { "Content-Type": "application/octet-stream" } });
    assert.equal(deniedUpload.status, 403);
    assert.equal((await api(service)("/api/studio/people/media/not-a-media-id")).status, 401);
    const initial = await owner("/api/studio/people");
    const founder = initial.value.items[0];
    assert.equal(founder.id, "fondatore-gatto");
    assert.equal((await owner("/api/studio/people", { method: "PUT", data: { version: initial.value.version, items: initial.value.items },
      headers: { "X-CSRF-Token": "token-fixture-non-valido" } })).status, 403, "CSRF rifiutato sulla mutazione");

    const png = await sharp({ create: { width: 96, height: 96, channels: 3, background: "#314d48" } }).png()
      .withMetadata({ exif: { IFD0: { Artist: "FIXTURE LOCALE" } } }).toBuffer();
    const uploaded = await owner("/api/studio/people/media", { method: "POST", body: png,
      headers: { "Content-Type": "application/octet-stream" } });
    assert.equal(uploaded.status, 201);
    assert.equal((await owner("/api/studio/people/media", { method:"POST", body:Buffer.from("file non immagine"),
      headers:{ "Content-Type":"application/octet-stream" } })).status, 400);
    const privateMedia = await owner(`/api/studio/people/media/${uploaded.value.id}`);
    assert.equal((await sharp(privateMedia.value).metadata()).format, "webp");
    assert.equal((await sharp(privateMedia.value).metadata()).exif, undefined);

    const profile = { id: randomUUID(), name: "Persona di prova con un nominativo particolarmente lungo", image: { type: "media", id: uploaded.value.id, alt: "Ritratto di prova" },
      role: "Costruzione", description: "Profilo temporaneo usato esclusivamente nei test locali.", age: 17, ageVisible: false,
      socials: [
        { icon: "discord", label: "", url: "https://discord.com/users/123456789012345678" },
        { icon: "github", label: "", url: "https://github.com/example" },
        { icon: "x", label: "", url: "https://x.com/example" },
        { icon: "twitch", label: "Canale Twitch", url: "https://twitch.tv/example" },
        { icon: "instagram", label: "", url: "https://instagram.com/example" },
        { icon: "youtube", label: "Canale YouTube", url: "https://youtube.com/@example" },
        { icon: "tiktok", label: "", url: "https://tiktok.com/@example" },
        { icon: "link", label: "", url: "https://example.com" },
      ], retired: false };
    for (const bad of [
      { ...profile, socials: [{ icon: "discord", label: "", url: "http://discord.com/example" }] },
      { ...profile, socials: [{ icon: "unknown", label: "", url: "https://example.test/" }] },
      { ...profile, name: "<script>test</script>" },
    ]) {
      assert.equal((await owner("/api/studio/people", { method: "PUT", data: { version: initial.value.version, items: [founder, bad] } })).status, 400);
    }
    const saved = await owner("/api/studio/people", { method: "PUT", data: { version: initial.value.version, items: [profile, founder] } });
    assert.equal(saved.status, 200);
    assert.equal(saved.value.items[0].name, profile.name, "il riordino conserva l’ordine scelto");
    assert.equal(saved.value.items[0].status, "Bozza");
    assert.equal((await owner("/api/studio/people", { method: "PUT", data: { version: initial.value.version, items: initial.value.items } })).status, 409,
      "una versione obsoleta non sovrascrive il catalogo");
    assert.equal((await owner("/api/studio/people", { method: "PUT", data: { version: initial.value.version, items: [founder] } })).status, 409,
      "un profilo non si elimina dalla bozza rimuovendolo dall’array");
    const releaseCount = (await service.db.get("SELECT COUNT(*) AS n FROM releases")).n;
    const preview = await owner("/api/studio/people/prepare", { method: "POST" });
    assert.deepEqual(preview.value.errors, []);
    const previewHtml = await owner("/api/studio/people/preview", { method: "POST", data: { version: preview.value.version, token: preview.value.token } });
    assert.match(previewHtml.value.html, new RegExp(profile.name));
    assert.doesNotMatch(previewHtml.value.html, /Persona di prova con un nominativo particolarmente lungo, 17 anni/, "l’età non visibile non esce nemmeno nell’anteprima");
    assert.match(previewHtml.value.html, /aria-label="GitHub"/);
    assert.match(previewHtml.value.html, /target="_blank" rel="noopener noreferrer"/);
    for (const id of ["discord", "github", "x", "twitch", "instagram", "youtube", "tiktok", "link"]) {
      assert.match(previewHtml.value.html, new RegExp(`#social-${id}`), `l’anteprima include il simbolo ${id}`);
    }
    assert.doesNotMatch(previewHtml.value.html, /<span>(?:Discord|GitHub|X|Twitch|Instagram|YouTube|TikTok|Sito web)<\/span>/,
      "il nome del servizio non diventa testo visibile se non è stato inserito dall’owner");
    assert.equal((await service.db.get("SELECT COUNT(*) AS n FROM releases")).n, releaseCount, "prepara e anteprima non accodano release");
    assert.equal((await owner("/api/studio/people/publish", { method: "POST", data: {
      confirm: false, version: preview.value.version, release: preview.value.release, token: preview.value.token,
    } })).status, 400);
    const published = await owner("/api/studio/people/publish", { method: "POST", data: {
      confirm: true, version: preview.value.version, release: preview.value.release, token: preview.value.token,
    } });
    assert.equal(published.status, 202);
    await eventually(async () => (await service.db.get("SELECT status FROM releases WHERE id=?", published.value.id))?.status === "online", "pubblicazione Persone");
    const peopleRelease = await service.db.get("SELECT catalog,gallery,people,kind FROM releases WHERE id=?", published.value.id);
    assert.deepEqual({ kind: peopleRelease.kind, catalog: peopleRelease.catalog, gallery: peopleRelease.gallery },
      { kind: "people", catalog: "[]", gallery: "[]" });
    const publicFiles = unzipSync((await api(service)("/local/export.zip")).value);
    const roster = Buffer.from(publicFiles["chi-siamo.html"]).toString("utf8");
    assert.ok(roster.indexOf(profile.name) < roster.indexOf("Gatto_Gamer178"), "l’ordine dei profili è rispettato nel sito esportato");
    assert.doesNotMatch(roster, /Persona di prova con un nominativo particolarmente lungo, 17 anni/);
    assert.match(roster, /https:\/\/github\.com\/example/);
    assert.match(roster, /<a href="https:\/\/github\.com\/example" target="_blank" rel="noopener noreferrer" aria-label="GitHub">/);
    for (const id of ["discord", "github", "x", "twitch", "instagram", "youtube", "tiktok", "link"]) {
      assert.match(roster, new RegExp(`assets/icons\\.svg\\?v=people-social-3#social-${id}`), `il rilascio dello Studio usa l’icona cache-versioned ${id}`);
    }
    assert.match(roster, /<span>Canale Twitch<\/span>/);
    assert.match(roster, /<span>Canale YouTube<\/span>/);
    assert.doesNotMatch(roster, /<span>(?:Discord|GitHub|X|Twitch|Instagram|YouTube|TikTok|Sito web)<\/span>/);
    assert.match(roster, /assets\/css\/site\.css\?v=people-social-3/);
    assert.ok(publicFiles[`assets/persone/${uploaded.value.id}.webp`]);
    assert.equal(Object.keys(publicFiles).some((path) => path.endsWith(".original") || /community\.sqlite|config\.yml/.test(path)), false);

    const exactPeople = peopleRelease.people;
    let gallery = (await owner("/api/studio/gallery")).value;
    let galleryPreview = (await owner("/api/studio/gallery/prepare", { method: "POST" })).value;
    let galleryPublished = await owner("/api/studio/gallery/publish", { method: "POST", data: { ...galleryPreview, confirm: true } });
    await eventually(async () => (await service.db.get("SELECT status FROM releases WHERE id=?", galleryPublished.value.id))?.status === "online", "rilascio Galleria conserva Persone");
    assert.equal((await service.db.get("SELECT people FROM releases WHERE id=?", galleryPublished.value.id)).people, exactPeople);
    assert.ok(gallery.version);

    const created = await owner("/api/studio/drafts", { method: "POST" });
    const article = created.value;
    const articleDoc = { ...article.doc, title: "Articolo di prova locale", slug: "articolo-persone-fixture", summary: "Solo fixture locale.",
      categoryId: null, cover: { id: uploaded.value.id, alt: "Copertina temporanea locale", caption: "", width: "full", align: "center", inGallery: false },
      slots: [], sections: [{ type: "markdown", body: "Contenuto temporaneo locale." }] };
    const articleSaved = await owner(`/api/studio/drafts/${article.id}`, { method: "PUT", data: { version: article.version, doc: articleDoc } });
    const articlePreparation = await owner(`/api/studio/drafts/${article.id}/prepare`, { method: "POST" });
    assert.deepEqual(articlePreparation.value.errors, []);
    const articlePublished = await owner(`/api/studio/drafts/${article.id}/publish`, { method: "POST", data: {
      version: articlePreparation.value.version, token: articlePreparation.value.token, confirm: true,
    } });
    assert.equal(articlePublished.status, 202);
    await eventually(async () => (await service.db.get("SELECT status FROM releases WHERE id=?", articlePublished.value.id))?.status === "online", "rilascio Diario conserva Persone");
    assert.equal((await service.db.get("SELECT people FROM releases WHERE id=?", articlePublished.value.id)).people, exactPeople);
    assert.equal(articleSaved.status, 200);

    const beforeRetire = await owner("/api/studio/people");
    const retiredItems = beforeRetire.value.items.map((person) => ({ ...person, retired: person.id === "fondatore-gatto" }));
    const retiredSave = await owner("/api/studio/people", { method: "PUT", data: { version: beforeRetire.value.version, items: retiredItems } });
    const retirement = await owner("/api/studio/people/prepare", { method: "POST" });
    const retiredRelease = await owner("/api/studio/people/publish", { method: "POST", data: {
      confirm: true, version: retirement.value.version, release: retirement.value.release, token: retirement.value.token,
    } });
    assert.equal(retiredRelease.status, 202);
    await eventually(async () => (await service.db.get("SELECT status FROM releases WHERE id=?", retiredRelease.value.id))?.status === "online", "ritiro Persone");
    const retiredState = await owner("/api/studio/people");
    assert.equal(retiredState.value.items.find((person) => person.id === "fondatore-gatto").status, "Ritirato");
    assert.ok(JSON.parse((await service.db.get("SELECT doc FROM people_draft WHERE id=1")).doc).some((person) => person.id === "fondatore-gatto" && person.retired),
      "il ritiro conserva la scheda nella bozza");
    const noFounder = Buffer.from(unzipSync((await api(service)("/local/export.zip")).value)["chi-siamo.html"]).toString("utf8");
    const currentRoster = /<div data-people-catalog>([\s\S]*?)<\/div>/.exec(noFounder)?.[1] || "";
    assert.doesNotMatch(currentRoster, /Gatto_Gamer178/);

    gallery = (await owner("/api/studio/gallery")).value;
    galleryPreview = (await owner("/api/studio/gallery/prepare", { method: "POST" })).value;
    galleryPublished = await owner("/api/studio/gallery/publish", { method: "POST", data: { ...galleryPreview, confirm: true } });
    await eventually(async () => (await service.db.get("SELECT status FROM releases WHERE id=?", galleryPublished.value.id))?.status === "online", "Galleria non ripubblica profilo ritirato");
    assert.equal((await service.db.get("SELECT people FROM releases WHERE id=?", galleryPublished.value.id)).people,
      (await service.db.get("SELECT people FROM releases WHERE id=?", retiredRelease.value.id)).people);
    const afterGallery = Buffer.from(unzipSync((await api(service)("/local/export.zip")).value)["chi-siamo.html"]).toString("utf8");
    assert.doesNotMatch(/<div data-people-catalog>([\s\S]*?)<\/div>/.exec(afterGallery)?.[1] || "", /Gatto_Gamer178/,
      "il fallback legacy non fa ricomparire una scheda dopo il ritiro esplicito");

    const previousOnline = await service.db.get("SELECT id FROM releases WHERE status='online' ORDER BY created DESC,updated DESC,id DESC LIMIT 1");
    const previousArchive = (await api(service)("/local/export.zip")).value;
    const retryState = await owner("/api/studio/people");
    const retryItems = retryState.value.items.map((person) => person.id === profile.id ? { ...person, description: "Modifica locale non pubblicata." } : person);
    const retrySaved = await owner("/api/studio/people", { method: "PUT", data: { version: retryState.value.version, items: retryItems } });
    const retryPreview = await owner("/api/studio/people/prepare", { method: "POST" });
    failNextPeople = true;
    const failed = await owner("/api/studio/people/publish", { method: "POST", data: {
      confirm: true, version: retryPreview.value.version, release: retryPreview.value.release, token: retryPreview.value.token,
    } });
    assert.equal(failed.status, 202);
    await eventually(async () => (await service.db.get("SELECT status FROM releases WHERE id=?", failed.value.id))?.status === "error", "fallimento deploy Persone");
    assert.equal((await service.db.get("SELECT id FROM releases WHERE status='online' ORDER BY created DESC,updated DESC,id DESC LIMIT 1")).id, previousOnline.id);
    assert.deepEqual((await api(service)("/local/export.zip")).value, previousArchive, "il deploy Pages fallito conserva lo snapshot online precedente byte per byte");
    assert.equal(retrySaved.status, 200);
  } finally { await service.stop(); }
});

test("i link social di Persone usano marchi locali ammessi o il nome in chiaro", async () => {
  const source = await readTemplates();
  const peopleEditor = await readFile(new URL("../admin/people.js", import.meta.url), "utf8");
  for (const id of ["discord", "github", "x", "link", "twitch", "instagram", "youtube", "tiktok"]) assert.match(peopleEditor, new RegExp(`social-${id}`));

  assert.match(peopleEditor, /people-social-mark/);
  const founderFallback = source.templates.get("chi-siamo.html");
  assert.match(founderFallback, /data-profile-social="twitch"[^>]*target="_blank" rel="noopener noreferrer"/);
  assert.match(founderFallback, /data-profile-social="discord"[^>]*target="_blank" rel="noopener noreferrer"/);
  assert.match(founderFallback, /aria-label="Twitch"><svg class="profile-social-icon" viewBox="0 0 24 24" aria-hidden="true"><use href="assets\/icons\.svg\?v=people-social-3#social-twitch"><\/use><\/svg><\/a>/);
  assert.match(founderFallback, /class="profile-social-icon profile-social-icon--discord" viewBox="0 0 64 48"/);
  assert.match(founderFallback, /href="assets\/css\/site\.css\?v=people-social-3"/);
  const person = {
    id: "profilo-social-di-prova", name: "Profilo di prova", role: "Collaboratore", description: "Fixture locale.",
    image: { type: "asset", src: "assets/gatto-personale.webp", alt: "Avatar di prova" },
    age: null, ageVisible: false, retired: false,
    socials: [
      { icon: "twitch", label: "Canale test", url: "https://www.twitch.tv/test" },
      { icon: "discord", label: "Discord", url: "https://discord.com/users/123456789012345678" },
      { icon: "github", label: "", url: "https://github.com/profilo" },
      { icon: "youtube", label: "Canale", url: "https://youtube.com/@profilo" },
      { icon: "instagram", label: "", url: "https://instagram.com/profilo" },
      { icon: "tiktok", label: "", url: "https://www.tiktok.com/@profilo" },
      { icon: "x", label: "", url: "https://x.com/profilo" },
      { icon: "link", label: "Sito personale", url: "https://example.com" },
    ],
  };
  const preview = renderPeoplePreview(source.templates.get("chi-siamo.html"), [person]);
  for (const id of ["discord", "github", "x", "twitch", "instagram", "youtube", "tiktok"]) {
    assert.match(preview, new RegExp(`/api/studio/people/preview-asset\\?path=assets%2Ficons\\.svg&amp;v=people-social-3#social-${id}`), `l’anteprima Studio mostra ${id}`);
  }

  for (const name of ["Canale test", "Canale"]) assert.match(preview, new RegExp(`<span>${name}<\\/span>`));
  for (const name of ["Twitch · Canale test", "YouTube · Canale", "Instagram · Instagram", "TikTok · TikTok"]) assert.doesNotMatch(preview, new RegExp(name));
  assert.match(preview, /aria-label="GitHub"/);
  assert.match(preview, /aria-label="Discord"/);
  assert.match(preview, /href="\/studio\/css\/site\.css\?v=people-social-3"/);
  assert.match(preview, /aria-label="GitHub"><svg[^>]*><use href="\/api\/studio\/people\/preview-asset\?path=assets%2Ficons\.svg&amp;v=people-social-3#social-github"><\/use><\/svg><\/a>/);
  assert.match(preview, /target="_blank" rel="noopener noreferrer"/);
  assert.match(preview, /profile-social-icon--link/);

  const snapshot = await makeSnapshot({ source, catalog: [], people: [person], getMedia: async () => undefined, local: false });
  const about = Buffer.from(snapshot.members["chi-siamo.html"]).toString("utf8");
  const sprite = Buffer.from(snapshot.members["assets/icons.svg"]).toString("utf8");
  const css = Buffer.from(snapshot.members["assets/css/site.css"]).toString("utf8");
  for (const id of ["discord", "github", "x", "twitch", "instagram", "youtube", "tiktok"]) {
    assert.match(about, new RegExp(`assets/icons\\.svg\\?v=people-social-3#social-${id}`), `l’export usa il simbolo locale aggiornato ${id}`);
    assert.match(sprite, new RegExp(`id="social-${id}"`));
  }
  assert.match(about, /href="assets\/css\/site\.css\?v=people-social-3"/);
  assert.doesNotMatch(about, /Twitch ·|YouTube ·|Instagram ·|TikTok ·/);
  assert.match(css, /\.person-card-image\s*\{[^}]*flex:\s*0 0 clamp\(4\.2rem,\s*12vw,\s*8rem\)/);
  assert.match(css, /\.person-card-image \.studio-mark\s*\{[^}]*width:\s*100%;[^}]*height:\s*100%;[^}]*object-fit:\s*cover/);
  assert.match(css, /\.profile-links a:hover\s*\{\s*color:\s*var\(--amber\)/);
  assert.doesNotMatch(css, /\.profile-links a:hover\s*\{[^}]*box-shadow/);
  for (const base of ["https://gattolandia.gattogamer178.it/", "https://gattolandia.gattogamer178.it/gattolandia-community/"]) {
    assert.equal(new URL("assets/icons.svg?v=people-social-3#social-twitch", base).pathname,
      new URL("assets/icons.svg", base).pathname, `lo sprite resta relativo anche sotto ${base}`);
  }
  assert.doesNotMatch(sprite, /raw\.githubusercontent\.com|simpleicons\.org|brand\.twitch\.com/);
});

test("Categorie Diario: owner/editor, CSRF, versioni, archiviazione e anteprima senza release", async () => {
  const data = await mkdtemp(join(work, "diary-categories-studio-"));
  const service = await start(localConfig({ data, tick: 10000 }));
  try {
    const ownerSession = await login(service, "owner");
    const owner = api(service, ownerSession);
    const editor = api(service, await login(service, "editor"));
    const initial = await owner("/api/studio/categories");
    assert.equal(initial.status, 200);
    assert.deepEqual(initial.value.filter((category) => !category.archived).map((category) => category.name), ["Annunci", "Mondo", "Sviluppo", "Test"]);
    assert.equal((await api(service, { cookie: ownerSession.cookie })("/api/studio/categories", {
      method: "POST", data: { name: "Locale" },
    })).status, 403, "mutazioni senza CSRF sono rifiutate");
    assert.equal((await editor("/api/studio/categories", { method: "POST", data: { name: "Locale" } })).status, 403,
      "l’editor può gestire bozze ma non l’elenco delle categorie");

    const created = await owner("/api/studio/categories", { method: "POST", data: { name: "  Storia   del mondo " } });
    assert.equal(created.status, 201);
    const custom = created.value.find((category) => category.name === "Storia del mondo");
    assert.ok(custom?.id);
    assert.equal((await owner("/api/studio/categories", { method: "POST", data: { name: "storia del MONDO" } })).status, 409);
    assert.equal((await owner("/api/studio/categories", { method: "POST", data: { name: "<script>" } })).status, 400);

    const post = (await owner("/api/studio/drafts", { method: "POST" })).value;
    const assignedDoc = { ...post.doc, title: "Categoria assegnata", categoryId: custom.id };
    const saved = await owner(`/api/studio/drafts/${post.id}`, { method: "PUT", data: { version: post.version, doc: assignedDoc } });
    assert.equal(saved.status, 200);
    assert.equal(saved.value.doc.categoryId, custom.id);
    const category = created.value.find((item) => item.id === custom.id);
    const renamed = await owner(`/api/studio/categories/${custom.id}`, {
      method: "PUT", data: { version: category.version, name: "Racconti" },
    });
    assert.equal(renamed.status, 200);
    assert.equal((await owner(`/api/studio/categories/${custom.id}`, {
      method: "PUT", data: { version: category.version, archived: true },
    })).status, 409, "una versione vecchia della categoria non sovrascrive una modifica concorrente");
    const currentCategory = renamed.value.find((item) => item.id === custom.id);
    const archived = await owner(`/api/studio/categories/${custom.id}`, {
      method: "PUT", data: { version: currentCategory.version, archived: true },
    });
    assert.equal(archived.status, 200);
    assert.equal(archived.value.find((item) => item.id === custom.id).archived, 1);

    const oldAssignment = await owner(`/api/studio/drafts/${post.id}`, {
      method: "PUT", data: { version: saved.value.version, doc: { ...saved.value.doc, title: "Categoria conservata" } },
    });
    assert.equal(oldAssignment.status, 200, "un articolo già assegnato conserva la categoria archiviata");
    const second = (await editor("/api/studio/drafts", { method: "POST" })).value;
    assert.equal((await editor(`/api/studio/drafts/${second.id}`, {
      method: "PUT", data: { version: second.version, doc: { ...second.doc, categoryId: custom.id } },
    })).status, 409, "una categoria archiviata non si può assegnare a un altro articolo");
    const active = archived.value.find((item) => item.id === "mondo");
    const editorAssigned = await editor(`/api/studio/drafts/${second.id}`, {
      method: "PUT", data: { version: second.version, doc: { ...second.doc, categoryId: active.id } },
    });
    assert.equal(editorAssigned.status, 200, "un editor può scegliere una categoria attiva");
    const preview = await editor("/api/studio/preview", { method: "POST", data: editorAssigned.value.doc });
    assert.equal(preview.status, 200);
    assert.match(preview.value.html, /class="diary-category">Mondo</);
    assert.equal((await service.db.get("SELECT COUNT(*) AS n FROM releases")).n, 0, "salvataggio e anteprima non accodano release");
  } finally { await service.stop(); }
});

test("lo snapshot collega solo media Diario selezionati, deduplica il più recente e conserva le voci manuali", async () => {
  const source = await readTemplates();
  const imageBytes = await sharp({ create: { width: 900, height: 600, channels: 3, background: "#456" } }).webp().toBuffer();
  const mediaRecords = new Map();
  const image = (id, alt, caption, inGallery) => ({ id, alt, caption, width: "full", align: "center", inGallery });
  const addMedia = (id) => mediaRecords.set(id, { record: { width: 900, height: 600 }, bytes: imageBytes });
  const manualId = randomUUID();
  const selectedNew = randomUUID();
  const selectedOld = randomUUID();
  const excluded = randomUUID();
  for (const id of [manualId, selectedNew, selectedOld, excluded]) addMedia(id);
  const old = { id: "old-article", testOnly: false, date: 100, doc: {
    title: "Articolo precedente", slug: "articolo-precedente", summary: "Sintesi precedente", author: "Autore",
    cover: image(manualId, "Alt articolo precedente", "Didascalia precedente", true), slots: [],
    sections: [{ type: "image", ...image(selectedOld, "Immagine selezionata precedente", "Vecchia didascalia", true) }, { type: "markdown", body: "Testo precedente" }],
  } };
  const latest = { id: "latest-article", testOnly: false, date: 200, doc: {
    title: "Articolo recente", slug: "articolo-recente", summary: "Sintesi recente", author: "Autore", categoryId: "mondo",
    cover: image(manualId, "Alt articolo recente", "Didascalia recente", true), slots: [],
    sections: [{ type: "image", ...image(selectedNew, "Foce selezionata", "Foce fotografata", true) },
      { type: "image", ...image(excluded, "Immagine esclusa", "Non in Galleria", false) },
      { type: "markdown", body: "Testo recente" }],
  } };
  const snapshot = await makeSnapshot({ source, catalog: [old, latest], categories: [{ id: "mondo", name: "Mondo" }],
    gallery: [{ id: manualId, kind: "concept", alt: "Alt manuale preservato", caption: "Didascalia manuale", estuary: false }],
    getMedia: async (id) => mediaRecords.get(id), local: false });
  const html = (path) => Buffer.from(snapshot.members[path]).toString("utf8");
  const album = html("galleria.html");
  const autoSection = album.slice(album.indexOf("data-gallery-diary-section"));
  assert.match(html("diario/articolo-recente.html"), /class="diary-category">Mondo/);
  assert.doesNotMatch(html("diario/articolo-precedente.html"), /diary-category/,
    "un articolo senza una categoria salvata non deduce un’etichetta");
  assert.match(html("diario.html"), /class="diary-category">Mondo/);
  assert.match(html("index.html"), /class="diary-category">Mondo/);
  assert.match(album, /Immagini dal Diario/);
  assert.equal((autoSection.match(/<figure>/g) || []).length, 2, "i media selezionati non manuali sono unici e l’escluso non entra");
  assert.match(autoSection, new RegExp(`src="assets/diario/${selectedNew}\\.webp"[\\s\\S]*Leggi l’articolo`));
  assert.match(autoSection, new RegExp(`href="diario/articolo-recente\\.html"`), "il duplicato fra articoli usa il riferimento al più recente");
  assert.match(autoSection, new RegExp(`src="assets/diario/${selectedOld}\\.webp"`));
  assert.doesNotMatch(autoSection, new RegExp(excluded));
  assert.match(album, /alt="Alt manuale preservato"[^>]*>[\s\S]*Didascalia manuale[\s\S]*Leggi l’articolo/);
  assert.equal((album.match(new RegExp(`alt="Alt manuale preservato"`, "g")) || []).length, 1,
    "il media condiviso manuale resta una sola scheda senza sostituirne alt o didascalia");
  assert.ok(snapshot.members[`assets/diario/${manualId}.webp`]);
  assert.equal(snapshot.members[`assets/galleria/${manualId}.webp`], undefined, "il file condiviso non viene ricopiato");
  assert.equal(snapshot.members[`assets/galleria/${selectedNew}.webp`], undefined);
  assert.match(album, /href="diario\/articolo-recente\.html">Leggi l’articolo/);
  assert.ok(snapshot.members[`diario/articolo-recente.html`]);
  assert.ok(snapshot.members[`diario/articolo-precedente.html`]);
  assert.equal(Object.keys(snapshot.members).filter((path) => path.startsWith("diario/")).length, 2,
    "l’export contiene solo gli articoli del catalogo pubblicato, mai bozze e revisioni");
  assert.ok(new URL("assets/diario/" + selectedNew + ".webp", "https://example.test/gattolandia-community/").pathname.startsWith("/gattolandia-community/assets/diario/"));

  const retired = await makeSnapshot({ source, catalog: [old], categories: [],
    gallery: [{ id: manualId, kind: "concept", alt: "Alt manuale preservato", caption: "Didascalia manuale", estuary: false }],
    getMedia: async (id) => mediaRecords.get(id), local: false });
  const retiredGallery = Buffer.from(retired.members["galleria.html"]).toString("utf8");
  assert.doesNotMatch(retiredGallery, new RegExp(selectedNew), "il ritiro rimuove il riferimento auto al prossimo snapshot riuscito");
  assert.match(retiredGallery, new RegExp(selectedOld), "un’altra fonte pubblicata continua a mantenere il suo media selezionato");
  const republished = await makeSnapshot({ source, catalog: [old, latest], categories: [{ id: "mondo", name: "Mondo" }],
    gallery: [], getMedia: async (id) => mediaRecords.get(id), local: false });
  assert.match(Buffer.from(republished.members["galleria.html"]).toString("utf8"), new RegExp(selectedNew),
    "ripubblicare lo stesso articolo riporta i riferimenti scelti senza una seconda pubblicazione");
});

test("cestini Studio e archivio owner usano stato/versione correnti senza invii", async () => {
  const data = await mkdtemp(join(work, "studio-trash-"));
  const service = await start(localConfig({ data, tick: 10000 }));
  try {
    const owner = api(service, await login(service, "owner"));
    const editor = api(service, await login(service, "editor"));
    const releasesBefore = await service.db.get("SELECT COUNT(*) AS n FROM releases");
    const article = (await owner("/api/studio/drafts", { method: "POST" })).value;
    const doc = { ...article.doc, title: "Bozza cestino", slug: "bozza-cestino", summary: "Prova" };
    assert.equal((await owner("/api/studio/drafts/" + article.id, {
      method: "PUT", data: { version: article.version, doc },
    })).status, 200);
    const current = (await owner("/api/studio/drafts")).value.find((row) => row.id === article.id);
    assert.equal(current.trashable, true);
    assert.equal((await editor("/api/studio/drafts/" + article.id + "/trash", {
      method: "POST", data: { version: current.version, confirm: true },
    })).status, 403);
    assert.equal((await owner("/api/studio/drafts/" + article.id + "/trash", {
      method: "POST", data: { version: current.version, confirm: true }, headers: { "X-CSRF-Token": "invalid" },
    })).status, 403);
    assert.equal((await owner("/api/studio/drafts/" + article.id + "/trash", {
      method: "POST", data: { version: current.version - 1, confirm: true },
    })).status, 409);
    assert.ok(await service.db.get("SELECT id FROM drafts WHERE id=?", article.id), "una conferma non valida non cambia i dati");
    const double = await Promise.all([1, 2].map(() => owner("/api/studio/drafts/" + article.id + "/trash", {
      method: "POST", data: { version: current.version, confirm: true },
    })));
    assert.equal(double.filter((response) => response.status === 204).length, 1);
    assert.ok(double.every((response) => [204, 404, 409].includes(response.status)));
    assert.equal((await service.db.get("SELECT COUNT(*) AS n FROM versions WHERE id=?", article.id)).n, 0);
    assert.equal((await service.db.get("SELECT COUNT(*) AS n FROM releases")).n, releasesBefore.n, "cestinare non accoda Pages");

    const png = await sharp({ create: { width: 3, height: 3, channels: 3, background: "#247b71" } }).png().toBuffer();
    const uploaded = await owner("/api/studio/media", {
      method: "POST", body: png, headers: { "Content-Type": "application/octet-stream" },
    });
    const gallery = (await owner("/api/studio/gallery")).value;
    const item = { id: uploaded.value.id, kind: "concept", alt: "Immagine di prova", caption: "", estuary: false };
    const saved = await owner("/api/studio/gallery", {
      method: "PUT", data: { version: gallery.version, items: [item] },
    });
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.value.items, [item]);
    assert.deepEqual(saved.value.liveItems, [], "la PUT mantiene il catalogo online nella risposta completa");
    assert.ok(Array.isArray(saved.value.used), "la PUT restituisce i media protetti dallo stato esistente");
    assert.equal(saved.value.version, gallery.version + 1);
    const savedGallery = (await owner("/api/studio/gallery")).value;
    const sharedArticle = randomUUID();
    const sharedDoc = JSON.stringify({ cover: { id: item.id } });
    await service.db.batch([
      { method: "run", sql: "INSERT INTO drafts VALUES(?,1,?,?)", params: [sharedArticle, sharedDoc, 1] },
      { method: "run", sql: "INSERT INTO versions VALUES(?,1,?,?,?)", params: [sharedArticle, sharedDoc, "fixture", 1] },
    ]);
    assert.equal((await editor("/api/studio/gallery/" + item.id + "/trash", {
      method: "POST", data: { version: savedGallery.version, confirm: true },
    })).status, 403);
    assert.equal((await owner("/api/studio/gallery/" + item.id + "/trash", {
      method: "POST", data: { version: savedGallery.version, confirm: true }, headers: { "X-CSRF-Token": "invalid" },
    })).status, 403);
    assert.equal((await owner("/api/studio/gallery/" + item.id + "/trash", {
      method: "POST", data: { version: savedGallery.version - 1, confirm: true },
    })).status, 409);
    assert.equal((await owner("/api/studio/gallery/" + item.id + "/trash", {
      method: "POST", data: { version: savedGallery.version, confirm: true },
    })).status, 409, "un media usato da una bozza non si cestina");
    await service.db.batch([
      { method: "run", sql: "DELETE FROM versions WHERE id=?", params: [sharedArticle] },
      { method: "run", sql: "DELETE FROM drafts WHERE id=?", params: [sharedArticle] },
    ]);
    const removed = await owner("/api/studio/gallery/" + item.id + "/trash", {
      method: "POST", data: { version: savedGallery.version, confirm: true },
    });
    assert.equal(removed.status, 204);
    assert.ok(await service.db.get("SELECT id FROM media WHERE id=?", item.id), "il cestino non cancella il file media");
    assert.equal((await service.db.get("SELECT doc FROM gallery_draft WHERE id=1")).doc, "[]");

    const draftId = randomUUID();
    await service.db.run("INSERT INTO announcements(id,title,body,article,updated) VALUES(?,?,?,?,?)",
      draftId, "Annuncio bozza", "Testo di prova", "", 101);
    await service.db.run("INSERT INTO notice_jobs(id,kind,actor,generation,announcement,created,next,preview_doc) VALUES(?,?,?,?,?,?,?,?)",
      randomUUID(), "preview", "855094337985314817", "", draftId, 101, 101, JSON.stringify({ title: "Anteprima", body: "Solo fixture", article: "" }));
    assert.equal((await editor("/api/studio/announcements/" + draftId + "/trash", {
      method: "POST", data: { version: 101, confirm: true },
    })).status, 403);
    assert.equal((await owner("/api/studio/announcements/" + draftId + "/trash", {
      method: "POST", data: { version: 100, confirm: true },
    })).status, 409);
    assert.equal((await owner("/api/studio/announcements/" + draftId + "/trash", {
      method: "POST", data: { version: 101, confirm: false },
    })).status, 409);
    assert.equal((await owner("/api/studio/announcements/" + draftId, {
      method: "PUT", data: { version: 100, title: "Bozza aggiornata", body: "Testo di prova", article: "" },
    })).status, 409, "una versione concorrente viene rifiutata");
    const currentAnnouncement = (await owner("/api/studio/announcements")).value.rows.find((row) => row.id === draftId);
    assert.equal((await owner("/api/studio/announcements/" + draftId + "/trash", {
      method: "POST", data: { version: currentAnnouncement.updated, confirm: true },
    })).status, 204);
    assert.ok(await service.db.get("SELECT id FROM notice_jobs WHERE announcement IS NULL AND kind='preview'"),
      "la cronologia della prova resta senza trattenere la bozza");

    const sentId = randomUUID();
    await service.db.run("INSERT INTO announcements(id,title,body,article,status,updated) VALUES(?,?,?,?,?,?)",
      sentId, "Annuncio inviato", "Fixture conclusa", "", "queued", 202);
    await service.db.run("INSERT INTO notice_jobs(id,kind,actor,generation,announcement,state,created,next) VALUES(?,?,?,?,?,?,?,?)",
      randomUUID(), "announcement", "fixture-subscriber", "generation", sentId, "accepted", 202, 202);
    assert.equal((await owner("/api/studio/announcements/" + sentId + "/archive", {
      method: "POST", data: { version: 202, confirm: true },
    })).status, 204);
    assert.equal((await service.db.get("SELECT status FROM announcements WHERE id=?", sentId)).status, "archived");
    const runningId = randomUUID();
    await service.db.run("INSERT INTO announcements(id,title,body,article,status,updated) VALUES(?,?,?,?,?,?)",
      runningId, "Annuncio in coda", "Fixture in corso", "", "queued", 303);
    await service.db.run("INSERT INTO notice_jobs(id,kind,actor,generation,announcement,state,created,next) VALUES(?,?,?,?,?,?,?,?)",
      randomUUID(), "announcement", "fixture-subscriber-2", "generation", runningId, "queued", 303, 303);
    assert.equal((await owner("/api/studio/announcements/" + runningId + "/archive", {
      method: "POST", data: { version: 303, confirm: true },
    })).status, 409, "non si archivia mentre una consegna è accodata");
    assert.equal((await owner("/api/studio/announcements/" + sentId + "/archive", {
      method: "POST", data: { version: 202, confirm: true },
    })).status, 409, "la seconda conferma non modifica un annuncio già archiviato");
    assert.equal((await service.db.get("PRAGMA user_version")).user_version, 8);
    assert.equal((await service.db.get("SELECT COUNT(*) AS n FROM releases")).n, releasesBefore.n);
  } finally { await service.stop(); }
});

test("Galleria su database nuovo senza articolo", async () => {
  const data = await mkdtemp(join(work, "gallery-empty-"));
  const service = await start(localConfig({ data, tick: 40 }));
  try {
    const owner = api(service, await login(service, "owner"));
    const prepared = (await owner("/api/studio/gallery/prepare", { method: "POST" })).value;
    const sent = await owner("/api/studio/gallery/publish", { method: "POST", data: { ...prepared, confirm: true } });
    assert.equal(sent.status, 202, JSON.stringify(sent.value));
    await eventually(async () => (await service.db.get("SELECT status FROM releases WHERE id=?", sent.value.id))?.status === "online", "Galleria senza Diario");
    assert.deepEqual(await service.db.get("SELECT kind,article,catalog FROM releases WHERE id=?", sent.value.id),
      { kind: "gallery", article: null, catalog: "[]" });
    assert.equal((await service.db.get("SELECT COUNT(*) AS n FROM drafts")).n, 0);
  } finally { await service.stop(); }
});

test("i limiti locali ignorano IP inoltrati tranne con tunnel esplicitamente fidato", async () => {
  for (const trustTunnel of [false, true]) {
    const data = await mkdtemp(join(work, "proxy-"));
    const service = await start(localConfig({ data, trustTunnel }));
    try {
      const challenge = (ip) => api(service)("/api/forms/bug", { headers: {
        "CF-Connecting-IP": ip, "X-Forwarded-For": "203.0.113.250",
      } });
      for (let i = 0; i < 20; i++) assert.equal((await challenge(trustTunnel ? "192.0.2.1" : `192.0.2.${i + 1}`)).status, 200);
      assert.equal((await challenge(trustTunnel ? "192.0.2.1" : "192.0.2.101")).status, 429);
      assert.equal((await challenge("192.0.2.102")).status, trustTunnel ? 200 : 429);
    } finally { await service.stop(); }
  }
});

test("NAS locale e snapshot statici", async (t) => {
  const path = await mkdtemp(join(work, "nas-"));
  const config = localConfig({ data: path, tick: 70 });
  let failRelease = false;
  let pendingRestart = false;
  let interrupted = false;
  let issueRetry = true;
  let suggestionDiscordRetry = true;
  const hooks = {
    release: () => failRelease ? { status: "error", diagnostics: [
      { stage: "package", phase: "download-snapshot", http: 403 },
    ], runUrl: "https://github.com/gatto178-studio/gattolandia-community/actions/runs/49959467596" } : "online",
    beforeDelivery(job) {
      if (job.target === "dm") throw new RemoteError("failed", "DM di prova non consegnabile.");
      if (job.target === "issue" && issueRetry) {
        issueRetry = false;
        throw new RemoteError("retry", "GitHub di prova temporaneamente indisponibile.");
      }
      if (job.kind === "suggestion" && job.target === "discord" && suggestionDiscordRetry) {
        suggestionDiscordRetry = false;
        throw new RemoteError("retry", "Discord di prova temporaneamente indisponibile.");
      }
    },
    afterDelivery(job) {
      if (pendingRestart && job.target === "discord" && !interrupted) {
        interrupted = true;
        throw new RemoteError("uncertain", "Timeout di prova dopo accettazione remota.");
      }
    },
  };
  let service = await start(config, hooks);
  t.after(() => service.stop());
  const ownerSession = await login(service, "owner");
  const editorSession = await login(service, "editor");
  let owner = api(service, ownerSession);
  const editor = api(service, editorSession);
  let draft;
  let cover;
  let firstArchive;

  await t.test("allowlist, sessioni e CSRF", async () => {
    const anon = api(service);
    assert.equal((await anon("/admin/")).status, 302);
    assert.equal((await anon("/api/studio/drafts")).status, 401);
    assert.equal((await anon("/studio/response.mjs")).status, 401);
    assert.equal((await owner("/studio/response.mjs")).status, 200);
    assert.equal((await anon("/auth/local", { method: "POST", data: { actor: "other" } })).status, 403);
    assert.equal((await owner("/api/studio/drafts", { method: "POST", headers: { Origin: "https://example.invalid" } })).status, 403);
    assert.equal((await owner("/api/studio/drafts", { method: "POST", headers: { "X-CSRF-Token": "bad" } })).status, 403);
    assert.equal((await anon("/api/forms/application", { headers: { Origin: "https://example.invalid" } })).status, 403);
    assert.equal((await anon("/internal/snapshots/" + randomUUID())).status, 404);
    assert.equal((await anon("/backend/config.yml")).status, 404);
    assert.equal((await anon("/gattolandia-community/")).status, 200);
  });

  await t.test("salvataggio concorrente, upload ricodificato, slot, revisione e copia", async () => {
    const created = await editor("/api/studio/drafts", { method: "POST" });
    assert.equal(created.status, 201);
    draft = created.value;
    const pathname = "/api/studio/drafts/" + draft.id;
    assert.equal((await editor(pathname + "/prepare", { method: "POST" })).status, 403);
    assert.equal((await editor(pathname + "/publish", { method: "POST", data: { confirm: true } })).status, 403);
    const upload = (body) => editor("/api/studio/media", { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body });
    assert.equal((await upload(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"))).status, 400);
    assert.equal((await upload(Buffer.alloc(6 * 1024 * 1024 + 1))).status, 413);
    const oversized = await sharp({ create: { width: 5100, height: 25, channels: 3, background: "blue" } }).png().toBuffer();
    assert.equal((await upload(oversized)).status, 400);
    const png = await sharp({ create: { width: 64, height: 40, channels: 3, background: "green" } }).png()
      .withMetadata({ exif: { IFD0: { Artist: "DATO FITTIZIO DA NON ESPORTARE" } } }).toBuffer();
    const media = await upload(png);
    assert.equal(media.status, 201);
    const raw = await editor("/api/studio/media/" + media.value.id);
    const converted = await sharp(raw.value).metadata();
    assert.equal(converted.format, "webp");
    assert.equal(converted.exif, undefined);
    assert.equal((await api(service)("/api/studio/media/" + media.value.id)).status, 401);
    cover = { id: media.value.id, alt: "Rettangolo verde di prova", caption: "Fixture locale", width: "full", align: "center", inGallery: false };
    const [home, world] = ownerSession.slots;
    assert.equal(home.id, "home-ultimo");
    assert.equal(world.id, "mondo-diario");
    const doc = { title: "Fixture: un articolo immaginario", slug: "fixture-immaginaria", summary: "Sommario di prova.", categoryId: null,
      cover, slots: [home.key, world.key], sections: [
        { type: "markdown", body: "## Sezione fittizia\n\n**Prova** <script>alert('fixture')</script> ![immagine](https://example.invalid/image) [link](javascript:alert(1))" },
        { type: "image", ...cover, alt: "Prima immagine interna", width: "custom", size: 65, unit: "%", align: "center" },
        { type: "markdown", body: "Paragrafo fra le immagini" },
        { type: "image", ...cover, alt: "Seconda immagine interna", width: "custom", size: 480, unit: "px", align: "right" },
        { type: "image", ...cover, alt: "Preset medio precedente", width: "medium", align: "center" },
      ] };
    const race = await Promise.all([editor, owner].map((mutate) => mutate(pathname, { method: "PUT", data: { version: draft.version, doc } })));
    assert.deepEqual(race.map((response) => response.status).sort(), [200, 409]);
    draft = race.find((response) => response.status === 200).value;
    const preview = await editor("/api/studio/preview", { method: "POST", data: doc });
    assert.match(preview.value.html, /<strong>Prova<\/strong>/);
    assert.doesNotMatch(preview.value.html, /<script|src="https:\/\/example\.invalid|href="javascript:/i);
    const sizing = await editor("/api/studio/preview-measures.css?keys=pct65,px480");
    assert.equal(sizing.status, 200);
    assert.match(sizing.value.toString(), /width: 65%;[\s\S]*width: 480px;/);
    assert.equal((await editor("/api/studio/preview-measures.css?keys=px1201")).status, 400);
    for (const [size, unit] of [[0, "%"], [101, "%"], [1201, "px"], [12.5, "px"], ["65", "%"], [10, "vw"]]) {
      const bad = structuredClone(doc);
      Object.assign(bad.sections[1], { size, unit });
      assert.equal((await editor("/api/studio/preview", { method: "POST", data: bad })).status, 400);
    }
    const versions = await editor(pathname + "/versions");
    assert.deepEqual(versions.value.map((row) => row.version), [2, 1]);
    const restored = await editor(pathname + "/versions/2/restore", { method: "POST" });
    assert.equal(restored.status, 201);
    assert.notEqual(restored.value.id, draft.id);
    assert.equal(restored.value.doc.slug, "");
    assert.equal(restored.value.doc.title, doc.title);
    assert.deepEqual(restored.value.doc.sections, doc.sections);
    const stale = await editor(pathname, { method: "PUT", data: { version: draft.version, doc: { ...doc, slots: ["home-ultimo@index.html@0"] } } });
    assert.equal(stale.status, 200);
    const rejected = await owner(pathname + "/prepare", { method: "POST" });
    assert.match(rejected.value.errors.join(" "), /slot cambiati/);
    const fixed = await editor(pathname, { method: "PUT", data: { version: stale.value.version, doc } });
    draft = fixed.value;
    assert.equal((await owner(pathname + "/publish", { method: "POST", data: { ...rejected.value, confirm: true } })).status, 409);
  });

  await t.test("conferma owner, deploy riuscito e artefatto chiuso", async () => {
    const pathname = "/api/studio/drafts/" + draft.id;
    const prepared = await owner(pathname + "/prepare", { method: "POST" });
    assert.deepEqual(prepared.value.errors, []);
    assert.equal((await owner(pathname + "/publish", { method: "POST", data: prepared.value })).status, 400);
    const response = await owner(pathname + "/publish", { method: "POST", data: { ...prepared.value, confirm: true } });
    assert.equal(response.status, 202, JSON.stringify(response.value));
    await eventually(async () => (await service.db.get("SELECT status FROM releases WHERE id=?", response.value.id)).status === "online", "deploy virtuale");
    const visit = await api(service)("/local/site/diario/fixture-immaginaria.html");
    assert.equal(visit.status, 200);
    assert.match(visit.value.toString("utf8"), /Fixture: un articolo immaginario/);
    const exported = await api(service)("/local/export.zip");
    assert.equal(exported.status, 200);
    firstArchive = exported.value;
    const files = unzipSync(firstArchive);
    assert.deepEqual(Object.keys(files).sort(), [...publicFiles, "diario/fixture-immaginaria.html", "assets/diario/misure.css", `assets/diario/${cover.id}.webp`].sort());
    const render = (page) => Buffer.from(files[page]).toString("utf8");
    for (const page of ["index.html", "mondo.html", "diario.html", "sitemap.xml"]) assert.match(render(page), /diario\/fixture-immaginaria.html/);
    assert.match(render("diario/fixture-immaginaria.html"), /\.\.\/assets\/diario\//);
    const article = render("diario/fixture-immaginaria.html");
    assert.match(article, /di Editor di prova/);
    assert.match(article, /class="story-image custom center measure-pct65"[\s\S]*Prima immagine interna[\s\S]*Paragrafo fra le immagini[\s\S]*class="story-image custom right measure-px480"[\s\S]*Seconda immagine interna/);
    assert.match(article, /class="story-image medium center"/);
    assert.match(render("assets/diario/misure.css"), /width: 65%;[\s\S]*width: 480px;/);
    assert.match(render("index.html"), /data-home-map[\s\S]*Geografia[\s\S]*Qualificazione/);
    assert.doesNotMatch(render("index.html"), /2026-12-15|Ultimo articolo:/,
      "il focus della Roadmap non mostra una data superata o il link generico all’ultimo articolo");
    assert.match(render("diario/fixture-immaginaria.html"), /property="og:type" content="article"/);
    assert.doesNotMatch(render("diario/fixture-immaginaria.html"), /<script>alert/);
    assert.doesNotMatch(Buffer.concat(Object.values(files).map((value) => Buffer.from(value))).toString("latin1"),
      /test-discord|test-github|DATO FITTIZIO DA NON ESPORTARE|GITHUB_ISSUES_TOKEN|100000000000000001/);
    const list = await owner("/api/studio/drafts");
    assert.equal(list.value.find((row) => row.id === draft.id).status, "Online");
    await writeFile(join(work, "snapshot-fixture.zip"), firstArchive);
    await writeFile(join(work, "snapshot-invalid.zip"), zipSync({ ...files, "backend/config.yml": Buffer.from("finto") }));
  });

  await t.test("deploy fallito conserva l’ultimo snapshot online", async () => {
    failRelease = true;
    const pathname = "/api/studio/drafts/" + draft.id;
    const updated = await owner(pathname, { method: "PUT", data: { version: draft.version, doc: { ...draft.doc, title: "Fixture successiva" } } });
    assert.equal(updated.status, 200);
    const prepared = await owner(pathname + "/prepare", { method: "POST" });
    const response = await owner(pathname + "/publish", { method: "POST", data: { ...prepared.value, confirm: true } });
    assert.equal(response.status, 202);
    await eventually(async () => (await service.db.get("SELECT status FROM releases WHERE id=?", response.value.id)).status === "error", "errore runner simulato");
    const failed = await service.db.get("SELECT note FROM releases WHERE id=?", response.value.id);
    assert.match(failed.note, /^RUN_FAILURE\|package:download-snapshot HTTP 403\|https:\/\/github\.com\/gatto178-studio\/gattolandia-community\/actions\/runs\/49959467596$/);
    assert.deepEqual((await api(service)("/local/export.zip")).value, firstArchive);
    const list = await owner("/api/studio/drafts");
    assert.equal(list.value.find((row) => row.id === draft.id).status, "Errore");
  });

  let application, suggestion;
  await t.test("limiti, validazione e deduplica degli invii", async () => {
    const applicationSettings = (await owner("/api/studio/applications")).value;
    assert.equal(applicationSettings.configured, true);
    const openedApplications = await owner("/api/studio/applications", { method:"PUT", data:{
      enabled:true, message:"Le candidature sono aperte.", version:applicationSettings.version,
    } });
    assert.equal(openedApplications.status, 200);
    const anon = api(service);
    const applicationPath = "/api/forms/application";
    const suggestionPath = "/api/forms/suggestion";
    const key = randomUUID();
    const fields = { discord: "test-discord".replace("-", "_"), github: "test-github", age: true, interest: "Altro", interestOther: "QA di prova",
      agent: "Altro", agentOther: "Agente finto", motivation: "Test locale per la prova di consegna." };
    const anti = (await anon(applicationPath)).value.challenge;
    const suggestionAnti = (await anon(suggestionPath)).value.challenge;
    const send = (path, fields, challenge, idem, website = "") => anon(path, {
      method: "POST", headers: { "Idempotency-Key": idem }, data: { fields, challenge, website },
    });
    assert.equal((await send(applicationPath, fields, anti, key)).status, 400);
    assert.equal((await send(applicationPath, { ...fields, age: false }, anti, randomUUID())).status, 400);
    assert.equal((await send(applicationPath, fields, anti, randomUUID(), "spam")).status, 400);
    assert.equal((await send(suggestionPath, { title: "Prova", text: "Contenuto finto di prova", email: "fixture@example.invalid" }, suggestionAnti, randomUUID())).status, 400);
    await pause(1170);
    pendingRestart = true;
    const [first, duplicate] = await Promise.all([send(applicationPath, fields, anti, key), send(applicationPath, fields, anti, key)]);
    assert.equal(first.status, 202, JSON.stringify(first.value));
    assert.deepEqual(duplicate.value, first.value);
    application = first.value.reference;
    assert.equal((await send(applicationPath, { ...fields, interestOther: "Altro interesse" }, anti, key)).status, 409);
    const proposal = { title: "Suggerimento fittizio", nickname: "Nome di prova @everyone https://example.invalid", text: "Riga fittizia @everyone https://example.invalid <script>prova</script>." };
    const accepted = await send(suggestionPath, proposal, suggestionAnti, randomUUID());
    assert.equal(accepted.status, 202);
    suggestion = accepted.value.reference;
    assert.deepEqual((await send(suggestionPath, proposal, suggestionAnti, randomUUID())).value, accepted.value);
    assert.equal((await send(suggestionPath, { ...proposal, title: "Secondo testo fittizio" }, suggestionAnti, randomUUID())).status, 400);
    for (let result = 0; result < 4; result++) await send(suggestionPath, { ...proposal, title: "Ulteriore prova " + result }, "", randomUUID());
    assert.equal((await send(suggestionPath, proposal, "", randomUUID())).status, 429);
    await eventually(() => interrupted, "timeout ambiguo dopo scrittura");
    // Simula un arresto subito dopo l’accettazione remota e prima della registrazione dell’esito.
    await service.queue.close();
    await service.db.run("UPDATE deliveries SET state='processing' WHERE submission=? AND target='discord'", application);
    await service.stop();
    service = await start(config, hooks);
    owner = api(service, ownerSession);
  });

  await t.test("riavvio, riconciliazione, DM fallito e issue separata", async () => {
    await eventually(async () => {
      const row = await service.db.get("SELECT state FROM deliveries WHERE submission=? AND target='dm'", application);
      return row?.state === "failed";
    }, "DM di prova");
    await eventually(async () => {
      const row = await service.db.get("SELECT state,attempts FROM deliveries WHERE submission=? AND target='issue'", suggestion);
      return row?.state === "sent" && row.attempts >= 2;
    }, "retry issue di prova");
    await eventually(async () => {
      const row = await service.db.get("SELECT state,attempts FROM deliveries WHERE submission=? AND target='discord'", suggestion);
      return row?.state === "queued" && row.attempts === 1;
    }, "canale suggerimento in retry");
    const issueBeforeRestart = await service.db.get("SELECT attempts,remote FROM deliveries WHERE submission=? AND target='issue'", suggestion);
    assert.match(issueBeforeRestart.remote, /^https:\/\/github\.com\/gatto178-studio\/gattolandia\/issues\/\d+$/);
    await service.queue.close();
    await service.stop();
    service = await start(config, hooks);
    owner = api(service, ownerSession);
    await eventually(async () => (await service.db.get("SELECT state FROM deliveries WHERE submission=? AND target='discord'", suggestion))?.state === "sent", "canale suggerimento");
    const suggestionRows = await service.db.all("SELECT target,attempts,state FROM deliveries WHERE submission=?", suggestion);
    assert.deepEqual(suggestionRows.map(({ target }) => target).sort(), ["discord", "issue"]);
    assert.equal(suggestionRows.find(({ target }) => target === "discord").attempts, 2);
    assert.equal(suggestionRows.find(({ target }) => target === "issue").attempts, issueBeforeRestart.attempts);
    const discord = await service.db.get("SELECT state FROM deliveries WHERE submission=? AND target='discord'", application);
    assert.equal(discord.state, "sent");
    const outputs = await service.db.all("SELECT * FROM simulated WHERE key NOT LIKE 'pages:%'");
    assert.equal(outputs.length, 3);
    const issue = JSON.parse(outputs.find((row) => row.key === suggestion + ":issue").result).content;
    assert.match(issue.body, /Firma: Nome di prova/);
    const unsigned = issueFor({ submission: "fittizio", payload: { title: "Anonimo", text: "Test anonimo" } });
    assert.doesNotMatch(unsigned.body, /Firma:/);
    assert.doesNotMatch(JSON.stringify(issue), /@everyone|https:\/\/example\.invalid/);
    assert.doesNotMatch(JSON.stringify(issue), /@everyone|https:\/\/example\.invalid|<script>|test_github|test_discord/);
    assert.deepEqual((await api(service)("/local/export.zip")).value, firstArchive);
  });

  await t.test("una nuova release conserva l’articolo già online", async () => {
    failRelease = false;
    const created = await owner("/api/studio/drafts", { method: "POST" });
    const path = "/api/studio/drafts/" + created.value.id;
    const written = await owner(path, { method: "PUT", data: {
      version: created.value.version,
      doc: { ...draft.doc, title: "Seconda fixture di prova", slug: "seconda-fixture", slots: [] },
    } });
    assert.equal(written.status, 200);
    const prepared = await owner(path + "/prepare", { method: "POST" });
    assert.deepEqual(prepared.value.errors, []);
    const released = await owner(path + "/publish", { method: "POST", data: { ...prepared.value, confirm: true } });
    assert.equal(released.status, 202);
    await eventually(async () => (await service.db.get("SELECT status FROM releases WHERE id=?", released.value.id)).status === "online", "seconda release");
    const files = unzipSync((await api(service)("/local/export.zip")).value);
    const first = unzipSync(firstArchive);
    assert.deepEqual(files["diario/fixture-immaginaria.html"], first["diario/fixture-immaginaria.html"]);
    assert.deepEqual(files[`assets/diario/${cover.id}.webp`], first[`assets/diario/${cover.id}.webp`]);
    assert.match(Buffer.from(files["diario.html"]).toString(), /diario\/seconda-fixture.html/);
    const sitemap = Buffer.from(files["sitemap.xml"]).toString();
    for (const slug of ["fixture-immaginaria", "seconda-fixture"]) {
      assert.ok(sitemap.includes(`https://gattolandia.gattogamer178.it/diario/${slug}.html`));
    }
  });
  await t.test("Galleria preserva il Diario e ruoli, CSRF e conferma proteggono il rilascio", async () => {
    failRelease = false;
    const path = "/api/studio/gallery";
    const state = (await owner(path)).value;
    const item = { id: cover.id, kind: "game", caption: "Fixture di gioco", alt: "Fixture immagine", estuary: true };
    assert.equal((await api(service)(path)).status, 401);
    assert.equal((await owner(path, { method: "PUT", data: { version: state.version, items: [{ ...item, id: randomUUID() }] } })).status, 400);
    assert.equal((await owner(path, { method: "PUT", data: { version: state.version, items: [item] }, headers: { "X-CSRF-Token": "invalid" } })).status, 403);
    const saved = await owner(path, { method: "PUT", data: { version: state.version, items: [item] } });
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.value.items, [item]);
    assert.deepEqual(saved.value.liveItems, [], "il salvataggio iniziale restituisce una vista completa");
    assert.ok(Array.isArray(saved.value.used));
    const editorGallery = api(service, await login(service, "editor"));
    assert.equal((await editorGallery(path + "/prepare", { method: "POST" })).status, 403);
    assert.equal((await editorGallery(path + "/publish", { method: "POST", data: { confirm: true } })).status, 403);
    const prepared = (await owner(path + "/prepare", { method: "POST" })).value;
    assert.equal((await owner(path + "/publish", { method: "POST", data: prepared })).status, 400);
    const response = await owner(path + "/publish", { method: "POST", data: { ...prepared, confirm: true } });
    assert.equal(response.status, 202, JSON.stringify(response.value));
    assert.equal((await owner(path + "/publish", { method: "POST", data: { ...prepared, confirm: true } })).status, 409);
    await eventually(async () => (await service.db.get("SELECT status FROM releases WHERE id=?", response.value.id)).status === "online", "Galleria online simulata");
    const liveGallery = (await owner("/api/studio/gallery")).value;
    assert.ok(liveGallery.liveItems.some((entry) => entry.id === cover.id));
    const additionalMedia = await owner("/api/studio/media", {
      method: "POST", body: await sharp({ create: { width: 48, height: 32, channels: 3, background: "#247b71" } }).png().toBuffer(),
      headers: { "Content-Type": "application/octet-stream" },
    });
    assert.equal(additionalMedia.status, 201);
    const draftItem = { id: additionalMedia.value.id, kind: "concept", caption: "Nuova bozza", alt: "Concept appena aggiunto", estuary: false };
    const staged = await owner(path, {
      method: "PUT", data: { version: liveGallery.version, items: [...liveGallery.items, draftItem] },
    });
    assert.equal(staged.status, 200);
    assert.equal(staged.value.items.length, liveGallery.items.length + 1);
    assert.equal(staged.value.liveItems.length, liveGallery.liveItems.length);
    assert.ok(staged.value.liveItems.some((entry) => entry.id === cover.id));
    assert.ok(staged.value.items.some((entry) => entry.id === draftItem.id));
    assert.ok(staged.value.used.includes(cover.id));
    assert.equal(staged.value.release.status, "online");
    assert.equal(staged.value.version, liveGallery.version + 1);
    const releasesBeforePreview = (await service.db.get("SELECT COUNT(*) AS n FROM releases")).n;
    const preview = (await owner(path + "/prepare", { method: "POST" })).value;
    assert.equal(preview.items.length, staged.value.items.length);
    assert.ok(preview.items.some((entry) => entry.id === cover.id));
    assert.ok(preview.items.some((entry) => entry.id === draftItem.id));
    assert.equal(preview.version, staged.value.version);
    assert.equal((await service.db.get("SELECT version FROM gallery_draft WHERE id=1")).version, staged.value.version,
      "l’anteprima non salva di nuovo una bozza già pulita né incrementa la versione");
    assert.equal((await service.db.get("SELECT COUNT(*) AS n FROM releases")).n, releasesBeforePreview,
      "l’anteprima non accoda una release prima della conferma");
    assert.equal((await owner("/api/studio/gallery/" + cover.id + "/trash", {
      method: "POST", data: { version: staged.value.version, confirm: true },
    })).status, 409, "un elemento online non entra nel cestino");
    const exported = unzipSync((await api(service)("/local/export.zip")).value);
    assert.ok(exported["diario/fixture-immaginaria.html"]);
    assert.ok(exported[`assets/galleria/${cover.id}.webp`]);
    assert.match(Buffer.from(exported["mondo.html"]).toString(), /Prova in gioco della foce/);
    const articlePath = "/api/studio/drafts/" + draft.id;
    const next = (await owner(articlePath + "/prepare", { method: "POST" })).value;
    const renewed = await owner(articlePath + "/publish", { method: "POST", data: { ...next, confirm: true } });
    assert.equal(renewed.status, 202);
    await eventually(async () => (await service.db.get("SELECT status FROM releases WHERE id=?", renewed.value.id)).status === "online", "Diario dopo Galleria");
    const galleryArchive = (await api(service)("/local/export.zip")).value;
    await writeFile(join(work, "snapshot-gallery-fixture.zip"), galleryArchive);
    const published = unzipSync(galleryArchive);
    assert.ok(published[`assets/galleria/${cover.id}.webp`]);
    assert.match(Buffer.from(published["galleria.html"]).toString(), /Fixture di gioco/);
  });

  await t.test("ritiro editoriale usa il catalogo online, conserva dati e consente il ripristino", async () => {
    const adminMarkup = await readFile(new URL("../admin/index.html", import.meta.url), "utf8");
    const adminClient = await readFile(new URL("../admin/admin.js", import.meta.url), "utf8");
    assert.match(adminMarkup, /id="retire-article"[^>]*hidden>Ritira dal sito/);
    assert.match(adminClient, /identity\?\.role !== "owner"[\s\S]*!current\?\.live/);
    assert.match(adminClient, /La pagina non sarà più pubblica\. La bozza e le revisioni restano in Studio\./);
    assert.match(adminClient, /if \(!confirmed\) return;/);
    const articlePath = (id) => `/api/studio/drafts/${id}`;
    const online = async () => (await service.db.get("SELECT id,catalog FROM releases WHERE status='online' ORDER BY created DESC,updated DESC,id DESC LIMIT 1"));
    const currentBefore = await online();
    const catalogBefore = JSON.parse(currentBefore.catalog);
    assert.equal(catalogBefore.length, 2);
    assert.ok(catalogBefore.some((item) => item.id === draft.id));
    const second = catalogBefore.find((item) => item.id !== draft.id);
    assert.ok(second);
    const firstRetire = articlePath(draft.id);
    const csrfMissing = api(service, { cookie: ownerSession.cookie });
    assert.equal((await csrfMissing(firstRetire + "/retire/prepare", { method: "POST" })).status, 403);
    assert.equal((await csrfMissing(firstRetire + "/retire", { method: "POST", data: { confirm: true } })).status, 403);
    const editorRetire = api(service, await login(service, "editor"));
    assert.equal((await editorRetire(firstRetire + "/retire/prepare", { method: "POST" })).status, 403);
    assert.equal((await editorRetire(firstRetire + "/retire", { method: "POST", data: { confirm: true } })).status, 403);

    const releaseCount = async () => (await service.db.get("SELECT COUNT(*) AS n FROM releases")).n;
    const countBeforePreview = await releaseCount();
    const stale = (await owner(firstRetire + "/retire/prepare", { method: "POST" }));
    assert.equal(stale.status, 200);
    assert.equal(stale.value.title, "Fixture successiva");
    assert.equal(stale.value.url, "https://gattolandia.gattogamer178.it/diario/fixture-immaginaria.html");
    assert.equal(await releaseCount(), countBeforePreview, "l’anteprima non crea una release");

    // Un rilascio Galleria intervenuto dopo l’anteprima rende obsoleta la conferma.
    const galleryState = (await owner("/api/studio/gallery")).value;
    const gallerySaved = await owner("/api/studio/gallery", { method: "PUT",
      data: { version: galleryState.version, items: galleryState.items } });
    assert.equal(gallerySaved.status, 200);
    const galleryPrepared = (await owner("/api/studio/gallery/prepare", { method: "POST" })).value;
    const galleryRelease = await owner("/api/studio/gallery/publish", { method: "POST", data: { ...galleryPrepared, confirm: true } });
    assert.equal(galleryRelease.status, 202);
    await eventually(async () => (await service.db.get("SELECT status FROM releases WHERE id=?", galleryRelease.value.id))?.status === "online", "rilascio Galleria prima del ritiro");
    assert.equal((await owner(firstRetire + "/retire", { method: "POST",
      data: { confirm: true, token: stale.value.token, release: stale.value.release, nonce: stale.value.nonce } })).status, 409);
    assert.equal((await owner("/api/studio/drafts")).value.find((item) => item.id === draft.id).live, true);

    const baselineArchive = (await api(service)("/local/export.zip")).value;
    const versionsBefore = await service.db.get("SELECT COUNT(*) AS n FROM versions WHERE id=?", draft.id);
    const mediaBefore = await service.db.get("SELECT COUNT(*) AS n FROM media");
    failRelease = true;
    const prepared = (await owner(firstRetire + "/retire/prepare", { method: "POST" })).value;
    const body = { confirm: true, token: prepared.token, release: prepared.release, nonce: prepared.nonce };
    const doubleClick = await Promise.all([
      owner(firstRetire + "/retire", { method: "POST", data: body }),
      owner(firstRetire + "/retire", { method: "POST", data: body }),
    ]);
    assert.deepEqual(doubleClick.map((response) => response.status).sort(), [202, 409]);
    const retireRelease = doubleClick.find((response) => response.status === 202).value.id;
    await eventually(async () => (await service.db.get("SELECT status FROM releases WHERE id=?", retireRelease))?.status === "error", "deploy ritiro fallito");
    assert.deepEqual((await api(service)("/local/export.zip")).value, baselineArchive, "il deploy fallito lascia online lo snapshot precedente");
    const failedState = (await owner("/api/studio/drafts")).value.find((item) => item.id === draft.id);
    assert.equal(failedState.live, true);
    assert.equal(failedState.status, "Errore");
    assert.equal((await owner(firstRetire + "/retire", { method: "POST", data: body })).status, 409, "un token già consumato non crea un secondo ritiro");

    failRelease = false;
    const retry = (await owner(firstRetire + "/retire/prepare", { method: "POST" })).value;
    const accepted = await owner(firstRetire + "/retire", { method: "POST",
      data: { confirm: true, token: retry.token, release: retry.release, nonce: retry.nonce } });
    assert.equal(accepted.status, 202);
    await eventually(async () => (await service.db.get("SELECT status FROM releases WHERE id=?", accepted.value.id))?.status === "online", "ritiro del primo articolo");
    assert.equal((await owner(firstRetire + "/retire", { method: "POST", data: body })).status, 409);
    const afterFirst = unzipSync((await api(service)("/local/export.zip")).value);
    const html = (path) => Buffer.from(afterFirst[path]).toString("utf8");
    assert.equal(afterFirst["diario/fixture-immaginaria.html"], undefined);
    assert.ok(afterFirst[`diario/${second.doc.slug}.html`]);
    assert.ok(afterFirst[`assets/galleria/${cover.id}.webp`]);
    assert.match(html("galleria.html"), /Fixture di gioco/);
    for (const path of ["index.html", "mondo.html", "diario.html", "segui.html", "sitemap.xml"]) {
      assert.doesNotMatch(html(path), /fixture-immaginaria/);
    }
    assert.equal((await api(service)("/local/site/diario/fixture-immaginaria.html")).status, 404);
    const listed = (await owner("/api/studio/drafts")).value.find((item) => item.id === draft.id);
    assert.equal(listed.live, false);
    assert.equal(listed.status, "Ritirato dal sito");
    assert.ok(await service.db.get("SELECT id FROM drafts WHERE id=?", draft.id));
    assert.equal((await service.db.get("SELECT COUNT(*) AS n FROM versions WHERE id=?", draft.id)).n, versionsBefore.n);
    assert.equal((await service.db.get("SELECT COUNT(*) AS n FROM media")).n, mediaBefore.n);

    // Una release Galleria successiva deve partire dall’ultimo catalogo, senza rianimare l’articolo ritirato.
    const galleryAfterState = (await owner("/api/studio/gallery")).value;
    await owner("/api/studio/gallery", { method: "PUT", data: { version: galleryAfterState.version, items: galleryAfterState.items } });
    const galleryAfterPrepared = (await owner("/api/studio/gallery/prepare", { method: "POST" })).value;
    const galleryAfter = await owner("/api/studio/gallery/publish", { method: "POST",
      data: { ...galleryAfterPrepared, confirm: true } });
    assert.equal(galleryAfter.status, 202);
    await eventually(async () => (await service.db.get("SELECT status FROM releases WHERE id=?", galleryAfter.value.id))?.status === "online", "Galleria dopo ritiro");
    const afterGallery = unzipSync((await api(service)("/local/export.zip")).value);
    assert.equal(afterGallery["diario/fixture-immaginaria.html"], undefined);
    assert.ok(afterGallery[`assets/galleria/${cover.id}.webp`]);
    const retiredStateAfterGallery = (await owner("/api/studio/drafts")).value.find((item) => item.id === draft.id);
    assert.equal(retiredStateAfterGallery.live, false);
    assert.equal(retiredStateAfterGallery.status, "Ritirato dal sito");
    assert.equal(retiredStateAfterGallery.trashable, false);
    assert.equal((await owner("/api/studio/drafts/" + draft.id + "/trash", {
      method: "POST", data: { version: retiredStateAfterGallery.version, confirm: true },
    })).status, 409, "un articolo ritirato resta recuperabile e non entra nel cestino");

    // Il ritiro dell’ultimo articolo lascia lo stato vuoto e la stessa bozza può essere ripubblicata.
    const secondPath = articlePath(second.id);
    const secondDraft = (await owner(secondPath)).value;
    const emptyPreview = (await owner(secondPath + "/retire/prepare", { method: "POST" })).value;
    assert.equal(emptyPreview.url, `https://gattolandia.gattogamer178.it/diario/${secondDraft.doc.slug}.html`);
    assert.equal(await releaseCount(), countBeforePreview + 4, "la sola anteprima del ritiro finale non crea una release");
    const emptyRelease = await owner(secondPath + "/retire", { method: "POST",
      data: { confirm: true, token: emptyPreview.token, release: emptyPreview.release, nonce: emptyPreview.nonce } });
    assert.equal(emptyRelease.status, 202);
    await eventually(async () => (await service.db.get("SELECT status FROM releases WHERE id=?", emptyRelease.value.id))?.status === "online", "ritiro ultimo articolo");
    const emptySite = unzipSync((await api(service)("/local/export.zip")).value);
    for (const path of ["index.html", "mondo.html", "diario.html", "segui.html", "sitemap.xml"]) {
      assert.doesNotMatch(Buffer.from(emptySite[path]).toString("utf8"), /fixture-immaginaria|seconda-fixture/);
    }
    assert.equal(emptySite["diario/seconda-fixture.html"], undefined);
    assert.ok(emptySite[`assets/galleria/${cover.id}.webp`]);
    assert.equal((await owner("/api/studio/drafts")).value.find((item) => item.id === second.id).status, "Ritirato dal sito");
    const republish = (await owner(secondPath + "/prepare", { method: "POST" })).value;
    const republished = await owner(secondPath + "/publish", { method: "POST", data: { ...republish, confirm: true } });
    assert.equal(republished.status, 202);
    await eventually(async () => (await service.db.get("SELECT status FROM releases WHERE id=?", republished.value.id))?.status === "online", "ripubblicazione stesso slug");
    const restored = unzipSync((await api(service)("/local/export.zip")).value);
    assert.ok(restored["diario/seconda-fixture.html"]);
    assert.match(Buffer.from(restored["sitemap.xml"]).toString("utf8"), /diario\/seconda-fixture\.html/);
    assert.equal((await owner("/api/studio/drafts")).value.find((item) => item.id === second.id).status, "Online");
  });
});

test("profilo senza integrazioni: invii e dispatch disabilitati", async () => {
  const data = await mkdtemp(join(work, "disabled-"));
  const service = await start(localConfig({ data, collect: false, publish: false }));
  try {
    assert.equal((await api(service)("/api/forms/suggestion")).status, 503);
    const owner = api(service, await login(service, "owner"));
    const draft = (await owner("/api/studio/drafts", { method: "POST" })).value;
    assert.equal((await owner("/api/studio/drafts/" + draft.id + "/prepare", { method: "POST" })).status, 503);
  } finally { await service.stop(); }
});

test("stato pubblico e moduli separati, con origine esatta", async () => {
  const data = await mkdtemp(join(work, "public-gates-"));
  const service = await start(localConfig({
    data, publish: false, newsletter: false, bugReports: false, formKinds: { application: false, suggestion: true },
  }));
  try {
    const client = api(service);
    const status = await client("/api/public/availability");
    // Run the deployed origin policy with a fake adapter and disposable database.
    service.configuredOrigins.push(publicOrigin);
    const custom = await client("/api/public/availability", { headers: { Origin: publicOrigin } });
    assert.equal(custom.status, 200);
    assert.equal(custom.headers.get("access-control-allow-origin"), publicOrigin);
    assert.equal(status.status, 200);
    assert.deepEqual(status.value, { simulated: true, newsletter: false, bug: false, application: false,
      applicationMessage: "Le candidature apriranno il 7 gennaio 2027.", suggestion: true });
    assert.equal(status.headers.get("access-control-allow-origin"), service.base);
    assert.match(status.headers.get("vary"), /Origin/i);
    assert.equal(status.headers.get("cache-control"), "no-store");
    const denied = await client("/api/public/availability", { headers: { Origin: "https://example.invalid" } });
    assert.equal(denied.status, 403);
    assert.equal(denied.headers.get("access-control-allow-origin"), null);
    assert.equal((await client("/api/forms/application")).status, 503);
    assert.equal((await client("/api/forms/suggestion")).status, 200);
    assert.equal((await client("/api/follower")).status, 503);
  } finally { await service.stop(); }
});

test("Candidature: controllo Owner persistente, rifiuto challenge chiusa e configurazione aggiuntiva", async () => {
  const data = await mkdtemp(join(work, "applications-control-"));
  let service = await start(localConfig({ data, collect:true, formKinds:{ application:true }, tick:1000 }));
  try {
    const client = api(service);
    const editor = api(service, await login(service, "editor"));
    assert.equal((await client("/api/studio/applications")).status, 401);
    assert.equal((await editor("/api/studio/applications")).status, 403);
    const owner = api(service, await login(service, "owner"));
    const settings = (await owner("/api/studio/applications")).value;
    assert.equal(settings.enabled, false);
    assert.equal(settings.effective, false);
    assert.equal(settings.message, "Le candidature apriranno il 7 gennaio 2027.");
    assert.equal((await client("/api/forms/application")).status, 503);
    const noCsrf = api(service, { ...await login(service, "owner"), csrf:"invalid" });
    assert.equal((await noCsrf("/api/studio/applications", { method:"PUT", data:{
      enabled:true, message:"Le candidature sono aperte.", version:settings.version,
    } })).status, 403);
    const opened = await owner("/api/studio/applications", { method:"PUT", data:{
      enabled:true, message:"Le candidature sono aperte.", version:settings.version,
    } });
    assert.equal(opened.status, 200);
    assert.equal(opened.value.effective, true);
    assert.equal((await client("/api/public/availability")).value.application, true);
    const stale = (await client("/api/forms/application")).value.challenge;
    const retained = randomUUID();
    await service.db.run("INSERT INTO submissions(id,kind,payload,digest,idem,created) VALUES(?,?,?,?,?,?)",
      retained, "application", "{\"fixture\":true}", "fixture-digest", randomUUID(), Date.now());
    const closed = await owner("/api/studio/applications", { method:"PUT", data:{
      enabled:false, message:"Le candidature apriranno il 7 gennaio 2027.", version:opened.value.version,
    } });
    assert.equal(closed.status, 200);
    assert.equal((await client("/api/forms/application")).status, 503);
    const rejectedPost = await client("/api/forms/application", { method:"POST", headers:{ "Idempotency-Key":randomUUID() }, data:{
      fields:{ discord:"fixture", github:"fixture", age:true, interest:"Test", interestOther:"", agent:"Test", agentOther:"", motivation:"Richiesta fittizia di prova." },
      website:"", challenge:stale,
    } });
    assert.equal(rejectedPost.status, 503, "una challenge già emessa non supera la chiusura");
    assert.equal((await service.db.get("SELECT id FROM submissions WHERE id=?", retained)).id, retained,
      "una candidatura già accettata resta archiviata dopo la chiusura");
    const availability = await client("/api/public/availability");
    assert.equal(availability.value.application, false);
    assert.equal(availability.value.applicationMessage, "Le candidature apriranno il 7 gennaio 2027.");
    assert.equal(availability.headers.get("cache-control"), "no-store");
    assert.equal((await service.db.get("SELECT COUNT(*) AS n FROM application_audit")).n, 2);
    await service.stop();
    service = await start(localConfig({ data, collect:true, formKinds:{ application:true }, tick:1000 }));
    const restarted = api(service, await login(service, "owner"));
    const persisted = (await restarted("/api/studio/applications")).value;
    assert.equal(persisted.enabled, false);
    assert.equal(persisted.version, closed.value.version);
    assert.equal((await api(service)("/api/forms/application")).status, 503);
    const reopened = await restarted("/api/studio/applications", { method:"PUT", data:{
      enabled:true, message:"Le candidature sono aperte.", version:persisted.version,
    } });
    assert.equal(reopened.value.effective, true);
    assert.equal((await api(service)("/api/public/availability")).value.application, true);
    assert.equal((await service.db.get("SELECT COUNT(*) AS n FROM application_audit")).n, 3);
  } finally { await service.stop(); }

  const blockedData = await mkdtemp(join(work, "applications-config-disabled-"));
  const blocked = await start(localConfig({ data:blockedData, collect:true, formKinds:{ application:false } }));
  try {
    const owner = api(blocked, await login(blocked, "owner"));
    const settings = (await owner("/api/studio/applications")).value;
    assert.equal(settings.configured, false);
    assert.equal((await owner("/api/studio/applications", { method:"PUT", data:{ enabled:true,
      message:"Le candidature sono aperte.", version:settings.version } })).status, 409);
    assert.equal((await api(blocked)("/api/forms/application")).status, 503);
  } finally { await blocked.stop(); }
});

test("bug vetrina: invio diretto simulato senza SQLite e senza retry ambiguo", async () => {
  const data = await mkdtemp(join(work, "public-bug-"));
  let issueCreates = 0;
  const service = await start(localConfig({ data, collect: true, newsletter: false, publish: false, tick: 40 }), {
    async publicBug(fields) {
      issueCreates++;
      if (fields.problem.includes("risposta incerta")) throw new RemoteError("uncertain", "simulazione");
      if (fields.problem.includes("rifiuto simulato")) throw new RemoteError("failed", "simulazione");
      return { number: 41, issue: "https://github.com/gatto178-studio/gattolandia-community/issues/41" };
    },
  });
  const path = "/api/forms/bug";
  const fields = { page: "/roadmap.html", problem: "Il pannello non appare nella prova fittizia.",
    expected: "Mostrare il dettaglio.", steps: "Aprire la carta, poi toccare la tappa.",
    device: "Telefono di prova", os: "Sistema fittizio", browser: "Browser fittizio", publicAcknowledged: true };
  const client = api(service);
  try {
    const oldPayload = JSON.stringify({ fixture: "legacy row retained; never deliver from the new public path" });
    await service.db.run("INSERT INTO submissions(id,kind,payload,digest,idem,created) VALUES(?,?,?,?,?,?)",
      "legacy-bug-test", "bug", oldPayload, "fixture-digest", "fixture-idem", Date.now());
    await service.db.run("INSERT INTO deliveries(submission,target,state,next) VALUES(?,?,?,?)",
      "legacy-bug-test", "public-issue", "queued", Date.now());
    const { challenge } = (await client(path)).value;
    const send = (values, anti = challenge, key = randomUUID()) => client(path, {
      method: "POST", headers: { "Idempotency-Key": key }, data: { fields: values, website: "", challenge: anti },
    });
    for (const invalid of [{ publicAcknowledged: false }, { page: "https://example.invalid/" },
      { page: "/roadmap.html?private=1" }, { problem: "Menzione @everyone con recapito." },
      { visual: "Riferimento video" }]) {
      assert.equal((await send({ ...fields, ...invalid })).status, 400);
    }
    assert.equal((await send({ ...fields, problem: "x".repeat(9000) })).status, 413);
    await pause(1250);
    const key = randomUUID();
    const result = await send(fields, challenge, key);
    assert.equal(result.status, 201);
    assert.deepEqual(result.value, { issue: "https://github.com/gatto178-studio/gattolandia-community/issues/41", number: 41, simulated: true });
    assert.equal((await send(fields, challenge, key)).status, 200);
    assert.equal(issueCreates, 1);

    const rejectedKey = randomUUID();
    const rejectedChallenge = (await client(path)).value.challenge;
    await pause(1250);
    const rejected = await send({ ...fields, problem: "rifiuto simulato dal servizio" }, rejectedChallenge, rejectedKey);
    assert.equal(rejected.status, 502);
    assert.equal(rejected.value.uncertain, undefined);

    const uncertainKey = randomUUID();
    const uncertainChallenge = (await client(path)).value.challenge;
    await pause(1250);
    const uncertain = await send({ ...fields, problem: "risposta incerta dal servizio" }, uncertainChallenge, uncertainKey);
    assert.equal(uncertain.status, 502);
    assert.equal(uncertain.value.uncertain, true);
    assert.equal((await send({ ...fields, problem: "risposta incerta dal servizio" }, challenge, uncertainKey)).status, 409);
    assert.equal(issueCreates, 3);

    assert.equal((await service.db.get("SELECT count(*) AS n FROM submissions WHERE kind='bug'")).n, 1);
    assert.equal((await service.db.get("SELECT count(*) AS n FROM deliveries WHERE submission='legacy-bug-test' AND state='queued'")).n, 1);
    assert.equal((await service.db.get("SELECT payload FROM submissions WHERE id='legacy-bug-test'")).payload, oldPayload);
    assert.equal((await service.db.get("SELECT count(*) AS n FROM simulated")).n, 0);
  } finally { await service.stop(); }
});

test("adapter bug: solo Issues della repo pubblica fissa e POST singolo", async () => {
  let calls = 0;
  const adapter = networkAdapter({
    github: { issuesRepo: "gatto178-studio/gattolandia" },
    env: { GITHUB_PUBLIC_BUG_TOKEN: "mock-public-bug-token" },
  }, async (url, options) => {
    calls++;
    assert.equal(url, "https://api.github.com/repos/gatto178-studio/gattolandia-community/issues");
    assert.equal(options.method, "POST");
    assert.equal(options.headers.Authorization, "Bearer mock-public-bug-token");
    const body = JSON.parse(options.body);
    assert.equal(body.title, "[Bug sito] /collabora.html");
    assert.match(body.body, /Problema/);
    assert.doesNotMatch(body.body, /@everyone|https?:|example\.invalid/);
    return new Response(JSON.stringify({ number: 73, html_url: "https://github.com/gatto178-studio/gattolandia-community/issues/73" }), {
      status: 201, headers: { "Content-Type": "application/json" },
    });
  });
  const fields = { page: "/collabora.html", problem: "La navigazione resta aperta dopo Escape.",
    expected: "Il menu si chiude.", steps: "Aprire il menu e premere Escape.",
    device: "telefono di test", os: "sistema di test", browser: "browser di test" };
  const issue = await adapter.reportPublicBug(fields);
  assert.deepEqual(issue, { number: 73, issue: "https://github.com/gatto178-studio/gattolandia-community/issues/73" });
  assert.equal(calls, 1);
  assert.equal(publicBugIssue(fields).title, "[Bug sito] /collabora.html");

  let failedCalls = 0;
  const uncertain = networkAdapter({ env: { GITHUB_PUBLIC_BUG_TOKEN: "mock-public-bug-token" } }, async () => {
    failedCalls++;
    throw new TypeError("simulated timeout");
  });
  await assert.rejects(uncertain.reportPublicBug(fields), (error) => error instanceof RemoteError && error.kind === "uncertain");
  assert.equal(failedCalls, 1);
});

test("lo stato Pages espone fase e 403 filtrato quando il download fallisce senza callback NAS", async () => {
  const revision = randomUUID();
  const digest = "a".repeat(64);
  const runId = 49959467596;
  const runUrl = `https://github.com/gatto178-studio/gattolandia-community/actions/runs/${runId}`;
  const diagnostics = [
    "Diagnostic | phase=download-snapshot | http=403 | type=application/json",
  ];
  const adapter = networkAdapter({ github: { issuesRepo: "gatto178-studio/gattolandia", pagesRepo: "gatto178-studio/gattolandia-community", pagesRef: "main" },
    env: { GITHUB_PAGES_TOKEN: "fixture-pages-token" } }, {
    fetchImpl: async (url) => {
      if (url.includes("/actions/workflows/pages-snapshot.yml/runs?")) {
        return new Response(JSON.stringify({ workflow_runs: [{ display_title: `Pages · ${revision} · ${digest}`, id: runId,
          run_attempt: 1, status: "completed", event: "workflow_dispatch", head_branch: "main", html_url: runUrl }] }), { status: 200 });
      }
      return new Response(JSON.stringify({ jobs: [
        { name: "package", conclusion: "failure", steps: [{ name: diagnostics[0] }] },
        { name: "deploy", conclusion: "skipped", steps: [] },
      ] }), { status: 200 });
    },
  });
  const result = await adapter.releaseStatus({ id: revision, digest });
  assert.equal(result.status, "error");
  assert.equal(result.runUrl, runUrl);
  assert.deepEqual(result.diagnostics.map(({ stage, phase, http }) => ({ stage, phase, http })), [
    { stage: "package", phase: "download-snapshot", http: 403 },
  ]);
});

test("un run Pages legacy già concluso non viene dichiarato Online né riattiva il download NAS", async () => {
  const revision = randomUUID();
  const calls = [];
  const adapter = networkAdapter({ github: { issuesRepo: "gatto178-studio/gattolandia", pagesRepo: "gatto178-studio/gattolandia-community", pagesRef: "main" },
    env: { GITHUB_PAGES_TOKEN: "fixture-pages-token" } }, { fetchImpl: async (url) => {
    calls.push(String(url));
    return new Response(JSON.stringify({ workflow_runs: [{ display_title: `Pages · ${revision}`, id: 703,
      run_attempt: 1, status: "completed", event: "workflow_dispatch", head_branch: "main",
      html_url: "https://github.com/gatto178-studio/gattolandia-community/actions/runs/703" }] }), { status: 200 });
  } });
  const result = await adapter.releaseStatus({ id: revision, digest: "c".repeat(64) });
  assert.equal(result.status, "error");
  assert.equal(result.diagnostics[0].phase, "legacy-run-not-verifiable");
  assert.equal(calls.some((url) => url.includes("api-gattolandia") || url.includes("/internal/snapshots/")), false);
});

test("Pages carica ZIP privato e associa due rilasci ai rispettivi run e digest", async () => {
  const revisions = [randomUUID(), randomUUID()];
  const runIds = [701, 702];
  const requests = [];
  const archives = [Buffer.from("zip-fittizio-pagine-1"), Buffer.from("zip-fittizio-pagine-2")];
  const digests = archives.map((archive) => createHash("sha256").update(archive).digest("hex"));
  const config = { github: { issuesRepo: "gatto178-studio/gattolandia", pagesRepo: "gatto178-studio/gattolandia-community", pagesRef: "main" },
    pagesStorage: { endpoint: "https://bucket-account.r2.cloudflarestorage.com", bucket: "gattolandia-private", region: "auto", prefix: "pages-snapshots" },
    env: { GITHUB_PAGES_TOKEN: "github-fixture", PAGES_S3_WRITE_ACCESS_KEY_ID: "write-id-fixture", PAGES_S3_WRITE_SECRET_ACCESS_KEY: "write-secret-fixture" } };
  const fetchImpl = async (url, options) => {
    requests.push({ url: String(url), options });
    if (options.method === "PUT") return new Response(null, { status: 200 });
    if (String(url).includes("/actions/workflows/pages-snapshot.yml/dispatches")) return new Response(null, { status: 204 });
    const storedRun = revisions.findIndex((_id, index) => String(url).endsWith(`/actions/runs/${runIds[index]}`));
    if (storedRun >= 0) return new Response(JSON.stringify({ display_title: `Pages · ${revisions[storedRun]} · ${digests[storedRun]}`,
      id: runIds[storedRun], run_attempt: 1, status: "completed", event: "workflow_dispatch", head_branch: "main",
      html_url: `https://github.com/gatto178-studio/gattolandia-community/actions/runs/${runIds[storedRun]}` }), { status: 200 });
    if (String(url).includes("/actions/workflows/pages-snapshot.yml/runs?")) return new Response(JSON.stringify({ workflow_runs: revisions.map((id, index) => ({
      display_title: `Pages · ${id} · ${digests[index]}`, id: runIds[index], run_attempt: 1, status: "completed", event: "workflow_dispatch",
      head_branch: "main", html_url: `https://github.com/gatto178-studio/gattolandia-community/actions/runs/${runIds[index]}`,
    })) }), { status: 200 });
    if (String(url).includes("/attempts/1/jobs")) return new Response(JSON.stringify({ jobs: [
      { name: "package", conclusion: "success", steps: [{ name: "Download and verify private snapshot", conclusion: "success" }] },
      { name: "deploy", conclusion: "success", steps: [] },
    ] }), { status: 200 });
    throw new Error("Richiesta GitHub imprevista nel mock Pages");
  };
  const adapter = networkAdapter(config, { fetchImpl });
  for (let index = 0; index < revisions.length; index++) {
    const snapshot = { id: revisions[index], digest: digests[index] };
    await adapter.uploadSnapshot(snapshot, archives[index]);
    await adapter.dispatch(snapshot);
  }
  const first = await adapter.releaseStatus({ id: revisions[0], digest: digests[0] });
  const second = await adapter.releaseStatus({ id: revisions[1], digest: digests[1] });
  assert.equal(first.status, "online");
  assert.equal(first.runId, runIds[0]);
  assert.equal(first.digest, digests[0]);
  assert.equal(second.runId, runIds[1]);
  assert.equal(second.digest, digests[1]);
  const beforeRestart = requests.length;
  const restartedAdapter = networkAdapter(config, { fetchImpl });
  const resumed = await restartedAdapter.releaseStatus({ id: revisions[0], digest: digests[0], workflow_run_id: runIds[0], workflow_run_attempt: 1 });
  assert.equal(resumed.status, "online");
  assert.equal(resumed.runId, runIds[0]);
  assert.equal(requests.slice(beforeRestart).some(({ url }) => url.includes("/runs?")), false);
  const upload = requests.find(({ options }) => options.method === "PUT");
  assert.match(upload.url, /r2\.cloudflarestorage\.com\/gattolandia-private\/pages-snapshots\//);
  assert.equal(upload.options.body.toString(), archives[0].toString());
  assert.equal(upload.options.headers["if-none-match"], "*");
  assert.equal(JSON.parse(requests.find(({ url }) => url.includes("/dispatches")).options.body).inputs.revision, revisions[0]);
  assert.deepEqual(Object.keys(JSON.parse(requests.find(({ url }) => url.includes("/dispatches")).options.body).inputs).sort(), ["digest", "revision"]);
  assert.equal(requests.some(({ url }) => url.includes("api-gattolandia") || url.includes("/internal/snapshots/")), false);
});

test("accessi Studio e annunci con consenso verificato", async (t) => {
  const temp = await mkdtemp(join(work, "newsletter-"));
  const config = localConfig({ data: temp, tick: 40 });
  let retry = true;
  let ambiguous = true;
  let attempted = 0;
  let service = await start(config, {
    beforeNotice({ content }) {
      const text = JSON.stringify(content);
      if (!text.includes("Annuncio fittizio")) return;
      attempted++;
      if (retry && !text.includes("PROVA")) {
        retry = false;
        throw new RemoteError("retry", "Riprova fittizia.", 5);
      }
    },
    afterNotice({ content }) {
      const text = JSON.stringify(content);
      if (ambiguous && text.includes("Annuncio fittizio") && !text.includes("PROVA")) {
        ambiguous = false;
        throw new RemoteError("uncertain", "Esito di prova ambiguo.");
      }
    },
  });
  t.after(() => service.stop());
  const owner = api(service, await login(service, "owner"));
  const editor = api(service, await login(service, "editor"));
  const anon = api(service);
  const grant = (actor, active, byline = "") => owner("/api/studio/access/" + actor, { method: "PUT", data: { active, byline, label: "Nome interno fittizio" } });
  await t.test("grant, revoca immediata e owner protetto", async () => {
    assert.equal((await editor("/api/studio/access")).status, 403);
    assert.equal((await editor("/api/studio/announcements")).status, 403);
    assert.equal((await editor("/api/studio/announcements", { method: "POST" })).status, 403);
    assert.equal((await grant(localActors.owner, false)).status, 400);
    assert.equal((await grant(localActors.other, true, "Collaboratore fittizio")).status, 204);
    const granted = api(service, await login(service, "other"));
    assert.equal((await granted("/api/studio/drafts", { method: "POST" })).value.doc.author, "Collaboratore fittizio");
    assert.equal((await grant(localActors.other, false)).status, 204);
    assert.equal((await granted("/api/studio/drafts")).status, 401);
    assert.equal((await grant(localActors.editor, false)).status, 204);
    assert.equal((await editor("/api/studio/drafts")).status, 401);
    assert.equal((await anon("/auth/local", { method: "POST", data: { actor: "editor" } })).status, 403);
  });
  async function follower(actor) {
    const response = await anon("/auth/local/follower", { method: "POST", data: { actor } });
    assert.equal(response.status, 204);
    const cookie = response.headers.getSetCookie()[0].split(";")[0];
    const session = await api(service, { cookie })("/api/follower");
    assert.equal(session.status, 200);
    return api(service, { cookie, csrf: session.value.csrf });
  }
  const state = async (viewer) => (await viewer("/api/follower")).value;
  const subscribe = (viewer, consent) => viewer("/api/follower/opt-in", { method: "POST", data: { consent } });
  async function accepted(viewer) {
    await eventually(async () => (await state(viewer)).state === "accepted", "DM accettato");
    return new URL((await state(viewer)).link).pathname;
  }
  const first = await follower("subscriber");
  const second = await follower("other");
  const blocked = await follower("blocked");
  let unsubscribe;
  await t.test("sessione separata, DM bloccato, conferma monouso e GET innocuo", async () => {
    assert.equal((await first("/api/studio/drafts/fixture/publish", { method: "POST" })).status, 401);
    assert.equal((await first("/api/studio/announcements", { method: "POST" })).status, 401);
    assert.equal((await state(first)).state, "none");
    assert.equal((await subscribe(first, false)).status, 400);
    assert.equal((await subscribe(blocked, true)).status, 202);
    await eventually(async () => (await state(blocked)).state === "blocked", "DM bloccato");
    assert.equal((await state(blocked)).link, null);
    assert.equal((await subscribe(blocked, true)).status, 202);
    assert.equal((await subscribe(first, true)).status, 202);
    assert.equal((await subscribe(second, true)).status, 202);
    for (const viewer of [first, second]) {
      const link = await accepted(viewer);
      const html = await anon(link);
      assert.equal(html.status, 200);
      assert.equal((await state(viewer)).state, "accepted");
      assert.match((await anon(link, { method: "POST" })).value.toString(), /Iscrizione attiva/);
      assert.match((await anon(link, { method: "POST" })).value.toString(), /già usato/);
      assert.equal((await state(viewer)).state, "active");
    }
    const job = await service.db.get("SELECT id FROM notice_jobs WHERE kind='test' AND actor=?", localActors.other);
    const fakeDM = await service.db.get("SELECT result FROM simulated WHERE key=?", "notice:" + job.id);
    unsubscribe = new URL(JSON.parse(fakeDM.result).content.components[0].components
      .find((button) => button.label === "Disiscriviti").url).pathname;
    assert.equal((await anon(unsubscribe)).status, 200);
    assert.equal((await state(second)).state, "active");
  });
  await t.test("prova owner e invio con retry, riconciliazione e revoca in coda", async () => {
    const announce = await owner("/api/studio/announcements", { method: "POST",
      data: { title: "Annuncio fittizio", body: "Test simulato per gli iscritti.", article: "" } });
    assert.equal(announce.status, 201);
    const path = "/api/studio/announcements/" + announce.value.id;
    assert.equal((await owner(path + "/preview", { method: "POST" })).status, 202);
    await eventually(() => service.db.get("SELECT id FROM notice_jobs WHERE kind='preview' AND state='accepted'"), "prova owner");
    const oldProofTime = Date.now() + 1;
    await service.db.run(`INSERT INTO notice_jobs(id,kind,actor,generation,announcement,state,created,next)
      VALUES(?,'preview',?,'',?,'blocked',?,?)`, randomUUID(), localActors.owner, announce.value.id, oldProofTime, oldProofTime);
    await service.queue.close();
    const prepared = (await owner(path + "/prepare")).value;
    assert.equal(prepared.count, 2);
    assert.equal((await owner(path + "/send", { method: "POST", data: { ...prepared } })).status, 409);
    assert.equal((await owner(path + "/send", { method: "POST", data: { ...prepared, confirm: true } })).status, 202);
    assert.equal((await owner(path + "/send", { method: "POST", data: { ...prepared, confirm: true } })).status, 409);
    assert.match((await anon(unsubscribe, { method: "POST" })).value.toString(), /Disiscrizione confermata/);
    assert.equal((await state(second)).state, "revoked");
    await eventually(async () => {
      await service.queue.tick();
      const rows = await service.db.all("SELECT state FROM notice_jobs WHERE announcement=? AND kind='announcement' ORDER BY actor", announce.value.id);
      return rows.length === 2 && rows[0].state === "cancelled" && rows[1].state === "accepted";
    }, "annuncio senza duplicati");
    const noticeList = (await owner("/api/studio/announcements")).value;
    const noticeRow = noticeList.rows.find((row) => row.id === announce.value.id);
    const displayedOutcome = announcementOutcome(noticeRow, noticeList.status);
    assert.equal(displayedOutcome.accepted, 1);
    assert.equal(displayedOutcome.notDelivered, 1);
    assert.equal(noticeList.proofs.find((proof) => proof.announcement === announce.value.id).state, "blocked");
    assert.equal(attempted, 3); // Una prova, un errore temporaneo, un'accettazione ambigua riconciliata.
    assert.equal((await service.db.all("SELECT id FROM notice_jobs WHERE kind='announcement' AND remote<>''")).length, 1);
    await service.stop();
    service = await start(config);
    assert.equal((await api(service)("/auth/local", { method: "POST", data: { actor: "editor" } })).status, 403);
  });
});

test("messaggi Discord sono embed sicuri e linkati", () => {
  const application = { kind: "application", target: "discord", submission: "riferimento-finto",
    payload: { discord: "utente", github: "profilo", interest: "Test", agent: "Codex", motivation: "Motivazione @everyone" } };
  const channel = messageFor(application);
  const dm = messageFor({ ...application, target: "dm" });
  const suggestion = messageFor({ kind: "suggestion", target: "discord", submission: "suggerimento-finto",
    issueNumber: 123, issueUrl: "https://github.com/gatto178-studio/gattolandia/issues/123",
    payload: { title: "Titolo", text: "Test @everyone", nickname: "Nick" } });
  for (const payload of [channel, dm, suggestion]) {
    assert.equal(payload.allowed_mentions.parse.length, 0);
    assert.equal(payload.embeds.length, 1);
    assert.ok(payload.embeds[0].color);
  }
  assert.match(JSON.stringify(channel), /Motivazione @everyone/);
  assert.doesNotMatch(JSON.stringify(dm), /Motivazione|@everyone/);
  assert.equal(suggestion.components[0].components[0].label, "Apri issue #123");
  assert.equal(suggestion.components[0].components[0].url, "https://github.com/gatto178-studio/gattolandia/issues/123");
  const notice = contentFor({ api: "https://api.example.invalid" }, { kind: "test", id: "notice-finta", generation: "generazione-finta" }, {});
  assert.deepEqual(notice.components[0].components.map(({ label }) => label), ["Conferma iscrizione", "Disiscriviti"]);
  assert.ok(notice.components[0].components.every(({ url }) => url.startsWith("https://api.example.invalid/")));
  assert.doesNotMatch(JSON.stringify(notice.embeds), /https:\/\//);
  assert.equal(notice.allowed_mentions.parse.length, 0);
});

test("nonce Discord è distinto per canale e DM, stabile dopo riavvio e non duplica i messaggi", async () => {
  const channelId = "111111111111111111";
  const dmChannelId = "222222222222222222";
  const calls = [];
  const created = new Map();
  let messageNumber = 0;
  const fetchImpl = async (url, options) => {
    const body = options.body ? JSON.parse(options.body) : undefined;
    calls.push({ url, options, body });
    if (url.endsWith("/users/@me/channels")) return new Response(JSON.stringify({ id: dmChannelId }), { status: 200 });
    if (url.endsWith("/channels/" + channelId)) return new Response(JSON.stringify({ id: channelId, guild_id: "123456789012345678", type: 0 }), { status: 200 });
    if (url.endsWith("/channels/" + channelId + "/messages") || url.endsWith("/channels/" + dmChannelId + "/messages")) {
      assert.equal(body.enforce_nonce, true);
      const key = `${body.author || "gattolandia-bot"}:${url}:${body.nonce}`;
      if (!created.has(key)) created.set(key, { id: `messaggio-${++messageNumber}`, channel: url, body });
      return new Response(JSON.stringify(created.get(key)), { status: 200 });
    }
    throw new Error("Route mock Discord inattesa");
  };
  const config = { ids: { guild: "123456789012345678", applications: channelId }, env: { DISCORD_BOT_TOKEN: "fixture-token" } };
  const application = { submission: "a6374609-d2d3-477f-a5ff-dcddade3482c", kind: "application", payload: {
    discord: "utente", github: "profilo", interest: "Test", agent: "Codex", motivation: "Motivazione privata",
  } };
  const channelJob = { ...application, target: "discord" };
  const dmJob = { ...application, target: "dm" };
  for (const adapter of [networkAdapter(config, { fetchImpl }), networkAdapter(config, { fetchImpl })]) {
    channelJob.dest = await adapter.destination(channelJob);
    dmJob.dest = await adapter.destination(dmJob);
    assert.equal(await adapter.deliver(channelJob), "messaggio-1");
    assert.equal(await adapter.deliver(dmJob), "messaggio-2");
  }
  assert.equal(created.size, 2);
  const messageCalls = calls.filter(({ url }) => url.includes("/messages"));
  assert.equal(messageCalls.length, 4);
  const channelPayload = messageCalls.find(({ url }) => url.endsWith("/channels/" + channelId + "/messages")).body;
  const dmPayload = messageCalls.find(({ url }) => url.endsWith("/channels/" + dmChannelId + "/messages")).body;
  assert.notEqual(channelPayload.nonce, dmPayload.nonce);
  assert.ok(channelPayload.nonce.length <= 25 && dmPayload.nonce.length <= 25);
  assert.equal(messageCalls[0].body.nonce, messageCalls[2].body.nonce);
  assert.equal(messageCalls[1].body.nonce, messageCalls[3].body.nonce);
  assert.equal(created.get(`gattolandia-bot:${messageCalls[0].url}:${channelPayload.nonce}`).body.embeds.length, 1);
  assert.equal(created.get(`gattolandia-bot:${messageCalls[1].url}:${dmPayload.nonce}`).body.embeds.length, 1);
  assert.doesNotMatch(JSON.stringify(dmPayload), /Motivazione privata/);

  const failedOpen = networkAdapter(config, { fetchImpl: async () => new Response(JSON.stringify({}), { status: 200 }) });
  await assert.rejects(failedOpen.openDM("333333333333333333"), (error) => error.operation === "open-dm" && error.httpStatus === 200);
  const unknownMessage = networkAdapter(config, { fetchImpl: async () => new Response(JSON.stringify({ code: 10008 }), { status: 404 }) });
  await assert.rejects(unknownMessage.deliver({ ...channelJob, dest: channelId }),
    (error) => error.operation === "send-message" && error.httpStatus === 404 && error.discordCode === 10008);
});

test("Studio tratta 202 Accepted, 204 e risposte non JSON senza errore di parsing", async () => {
  assert.deepEqual(await responseData(new Response("Accepted", { status: 202 })), { message: "Accepted" });
  assert.equal(await responseData(new Response(null, { status: 204 })), undefined);
  assert.deepEqual(await responseData(new Response("not json", { status: 200, headers: { "Content-Type": "application/json" } })),
    { error: "Il servizio ha restituito una risposta non valida." });
  assert.deepEqual(await responseData(new Response("Rejected", { status: 403 })),
    { error: "Il servizio non ha completato la richiesta." });
});

test("l’esito annuncio non include una vecchia prova personale bloccata", () => {
  const statuses = [
    { announcement: "annuncio-finto", kind: "preview", state: "blocked", total: 1 },
    { announcement: "annuncio-finto", kind: "announcement", state: "accepted", total: 2 },
  ];
  const proof = statuses.filter((entry) => entry.kind === "preview");
  const result = announcementOutcome({ id: "annuncio-finto", total: 2 }, statuses);
  assert.deepEqual(result, { recipients: 2, queued: 0, accepted: 2, notDelivered: 0, inVerification: 0 });
  assert.equal(proof[0].state, "blocked");
});

test("Gateway opzionale usa intent minimi, presenza dopo READY e chiusura ordinata", async () => {
  class FakeWebSocket {
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;
    readyState = FakeWebSocket.OPEN;
    listeners = new Map();
    sent = [];
    constructor(url) { this.url = url; FakeWebSocket.instances.push(this); }
    addEventListener(type, fn) { this.listeners.set(type, [...(this.listeners.get(type) || []), fn]); }
    send(value) { this.sent.push(JSON.parse(value)); }
    emit(type, value = {}) { for (const fn of this.listeners.get(type) || []) fn(value); }
    close(code = 1000) { this.readyState = FakeWebSocket.CLOSED; this.emit("close", { code }); }
  }
  FakeWebSocket.instances = [];
  const disabled = createGatewayPresence({ local: true, gatewayPresence: true, env: {} }, { WebSocketClass: FakeWebSocket });
  assert.equal(FakeWebSocket.instances.length, 0);
  await disabled.close();
  const unavailable = createGatewayPresence({ local: false, gatewayPresence: true, env: { DISCORD_BOT_TOKEN: "fixture-token" } },
    { WebSocketClass: null });
  await unavailable.close();
  const service = createGatewayPresence({ local: false, gatewayPresence: true, env: { DISCORD_BOT_TOKEN: "fixture-token" } },
    { WebSocketClass: FakeWebSocket });
  const socket = FakeWebSocket.instances[0];
  assert.match(socket.url, /^wss:\/\/gateway\.discord\.gg/);
  socket.emit("message", { data: JSON.stringify({ op: 10, d: { heartbeat_interval: 60000 } }) });
  assert.equal(socket.sent[0].op, 2);
  assert.equal(socket.sent[0].d.intents, 0);
  socket.emit("message", { data: JSON.stringify({ op: 0, t: "READY", s: 7, d: { session_id: "session-fixture", resume_gateway_url: "wss://resume.discord.gg" } }) });
  assert.equal(socket.sent.at(-1).op, 3);
  assert.equal(socket.sent.at(-1).d.status, "online");
  await service.close();
  assert.equal(socket.readyState, FakeWebSocket.CLOSED);
});

test("Roadmap owner, bozza persistente, anteprima e snapshot coerente", async () => {
  const data = await mkdtemp(join(work, "roadmap-"));
  let service = await start(localConfig({ data, tick: 35 }));
  const path = "/api/studio/roadmap";
  try {
    assert.equal((await api(service)(path)).status, 401);
    const editor = api(service, await login(service, "editor"));
    assert.equal((await editor(path, { method: "PUT", data: {} })).status, 403);
    const owner = api(service, await login(service, "owner"));
    let { items, version } = (await owner(path)).value;
    const noCsrf = api(service, { ...await login(service, "owner"), csrf: "invalid" });
    assert.equal((await noCsrf(path, { method:"PUT", data:{ items, version } })).status, 403);
    assert.equal(items.length, 9);
    assert.deepEqual(items.map(item => item.cover.type), Array(9).fill("asset"));
    const bytes = await sharp({ create:{ width:640, height:360, channels:3, background:"#324850" } }).webp().toBuffer();
    const uploaded = await owner(path + "/media", { method:"POST", body:bytes,
      headers:{ "Content-Type":"application/octet-stream" } });
    const unused = await owner(path + "/media", { method:"POST", body:bytes,
      headers:{ "Content-Type":"application/octet-stream" } });
    assert.equal(uploaded.status, 201);
    assert.equal((await editor(path + "/media/" + uploaded.value.id)).status, 403);
    assert.equal((await api(service)(path + "/media/" + uploaded.value.id)).status, 401);
    assert.equal((await owner(path + "/assets/prato")).status, 200);
    const library = (await owner(path + "/library")).value;
    assert.ok(library.assets.some(asset => asset.id === "prato"));
    assert.ok(library.media.some(media => media.id === uploaded.value.id));
    assert.equal((await owner(path, { method: "PUT", data: { version, items: [] } })).status, 400);
    items[1].title = "Qualificazione <b>test</b>";
    items[1].tasks[0].done = true;
    items[1].cover = { type:"media", id:uploaded.value.id, alt:"Copertina di prova", x:36, y:62 };
    const invalidCover = structuredClone(items);
    invalidCover[1].cover.id = "percorso-non-valido";
    assert.equal((await owner(path, { method:"PUT", data:{ version, items:invalidCover } })).status, 400);
    const missingCover = structuredClone(items);
    missingCover[1].cover.id = randomUUID();
    assert.equal((await owner(path, { method:"PUT", data:{ version, items:missingCover } })).status, 400);
    const invalidCrop = structuredClone(items);
    invalidCrop[1].cover.x = 101;
    assert.equal((await owner(path, { method:"PUT", data:{ version, items:invalidCrop } })).status, 400);
    items.unshift(items.splice(1, 1)[0]);
    const save = () => owner(path, { method: "PUT", data: { version, items } });
    assert.equal((await save()).status, 200);
    assert.equal((await save()).status, 409);
    await service.stop();
    service = await start(localConfig({ data, tick: 35 }));
    const again = api(service, await login(service, "owner"));
    const draft = (await again(path)).value;
    assert.deepEqual(draft.items, items);
    assert.equal(draft.items[0].cover.id, uploaded.value.id, "la copertina segue la fase riordinata");
    assert.equal((await again(path + "/media/" + uploaded.value.id)).status, 200);
    assert.doesNotMatch((await again("/")).value.toString(), /&lt;b&gt;test/);
    const preview = await again(path + "/preview", { method:"POST", data:{ version:draft.version } });
    assert.match(preview.value.html, /&lt;b&gt;test/);
    assert.ok(preview.value.html.includes(`/api/studio/roadmap/media/${uploaded.value.id}`));
    assert.ok(preview.value.html.includes("/studio/roadmap/assets/prato"));
    let gallery = (await again("/api/studio/gallery")).value;
    const gallerySaved = await again("/api/studio/gallery", { method:"PUT", data:{ version:gallery.version, items:[
      ...gallery.items, { id:uploaded.value.id, kind:"concept", alt:"Copertina di prova", caption:"", estuary:false },
    ] } });
    assert.ok(gallerySaved.value.used.includes(uploaded.value.id));
    assert.equal((await again(`/api/studio/gallery/${uploaded.value.id}/trash`, { method:"POST",
      data:{ version:gallerySaved.value.version, confirm:true } })).status, 409,
    "un media usato dalla bozza Roadmap non può essere cestinato dalla Galleria");
    const publish = token => again(path + "/publish", { method:"POST", data:{ token, version:draft.version, confirm:true } });
    assert.equal((await publish("invalid")).status, 409);
    const release = await publish(preview.value.token);
    assert.equal(release.status, 202);
    await eventually(async () => (await service.db.get("SELECT status FROM releases WHERE id=?", release.value.id))?.status === "online", "roadmap online");
    const packed = (await again("/local/export.zip")).value;
    const files = unzipSync(packed);
    assert.ok(files[`assets/roadmap/${uploaded.value.id}.webp`]);
    assert.equal(files[`assets/roadmap/${unused.value.id}.webp`], undefined, "solo cover referenziate entrano nello snapshot");
    assert.equal((await api(service)(`/assets/roadmap/${uploaded.value.id}.webp`)).status, 200);
    assert.equal((await api(service)(`/assets/roadmap/${unused.value.id}.webp`)).status, 404);
    for (const name of ["index.html","roadmap.html"]) {
      assert.ok(Buffer.from(files[name]).toString().includes(`assets/roadmap/${uploaded.value.id}.webp`),
        `${name} usa la stessa cover canonica della fase prossima`);
    }
    for (const name of ["index.html","roadmap.html"]) assert.match(Buffer.from(files[name]).toString(), /&lt;b&gt;test/);
    assert.match(Buffer.from(files["roadmap.html"]).toString(), /1 \/ 4/);
    const snapshotPath = join(data, "roadmap-export.zip");
    const exportRoot = join(data, "static-pages-export");
    await writeFile(snapshotPath, packed);
    execFileSync(process.execPath, [fileURLToPath(new URL("../scripts/local-site.mjs", import.meta.url)), "extract", snapshotPath],
      { env:{ ...process.env, GATTO_EXPORT:exportRoot }, stdio:"pipe", timeout:20000 });
    assert.deepEqual(await readFile(join(exportRoot, `assets/roadmap/${uploaded.value.id}.webp`)), Buffer.from(files[`assets/roadmap/${uploaded.value.id}.webp`]));
    const currentRoadmap = (await again(path)).value;
    const noLongerDraft = structuredClone(currentRoadmap.items);
    noLongerDraft[0].cover = null;
    const updatedRoadmap = await again(path, { method:"PUT", data:{ version:currentRoadmap.version, items:noLongerDraft } });
    assert.equal(updatedRoadmap.status, 200);
    gallery = (await again("/api/studio/gallery")).value;
    assert.ok(gallery.used.includes(uploaded.value.id));
    assert.equal((await again(`/api/studio/gallery/${uploaded.value.id}/trash`, { method:"POST",
      data:{ version:gallery.version, confirm:true } })).status, 409,
    "una cover mantenuta in una release resta protetta dopo averla tolta dalla bozza");
  } finally { await service.stop(); }
});

test("Schema 7: ritorno a 6 e riapplicazione senza perdere bozze o release", async () => {
  const path = join(await mkdtemp(join(work, "rollback-")), "test.sqlite");
  let db = await openDatabase(path, true);
  await db.run("INSERT INTO roadmap_draft VALUES(1,2,'[]',0)");
  await db.run("INSERT INTO releases(id,kind,version,status,phase,catalog,digest,created,updated,next) VALUES('before','people',1,'online','done','[]','sample',1,1,1)");
  await db.close();
  const raw = new DatabaseSync(path);
  raw.exec(await readFile(new URL("../scripts/rollback-roadmap.sql", import.meta.url), "utf8"));
  assert.equal(raw.prepare("PRAGMA user_version").get().user_version, 6);
  raw.close();
  db = await openDatabase(path, true);
  try {
    assert.equal((await db.get("SELECT version FROM roadmap_draft")).version, 2);
    assert.equal((await db.get("SELECT digest FROM releases WHERE id='before'")).digest, "sample");
    assert.equal((await db.get("PRAGMA integrity_check")).integrity_check, "ok");
  } finally { await db.close(); }
});

test("Schema 8: rollback non distruttivo e riapplicazione preservano stato e audit candidature", async () => {
  const path = join(await mkdtemp(join(work, "applications-rollback-")), "test.sqlite");
  let db = await openDatabase(path, true);
  await db.run("UPDATE application_control SET enabled=1,message=?,version=2,updated=20,updated_by='owner-fixture' WHERE id=1",
    "Le candidature sono aperte.");
  await db.run("INSERT INTO application_audit(enabled,message,changed,changed_by) VALUES(1,?,20,'owner-fixture')",
    "Le candidature sono aperte.");
  await db.close();
  const raw = new DatabaseSync(path);
  raw.exec(await readFile(new URL("../scripts/rollback-applications.sql", import.meta.url), "utf8"));
  assert.equal(raw.prepare("PRAGMA user_version").get().user_version, 7);
  assert.equal(raw.prepare("SELECT enabled FROM application_control WHERE id=1").get().enabled, 1);
  assert.equal(raw.prepare("SELECT COUNT(*) AS n FROM application_audit").get().n, 1);
  raw.close();
  db = await openDatabase(path, true);
  try {
    assert.equal((await db.get("PRAGMA user_version")).user_version, 8);
    assert.deepEqual(await db.get("SELECT enabled,message,version,updated_by FROM application_control WHERE id=1"), {
      enabled:1, message:"Le candidature sono aperte.", version:2, updated_by:"owner-fixture",
    });
    assert.equal((await db.get("SELECT COUNT(*) AS n FROM application_audit")).n, 1);
    assert.equal((await db.get("PRAGMA integrity_check")).integrity_check, "ok");
  } finally { await db.close(); }
});
