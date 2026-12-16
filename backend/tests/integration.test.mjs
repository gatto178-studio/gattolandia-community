import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { unzipSync, zipSync } from "fflate";
import sharp from "sharp";
import { localConfig, localActors, publicOrigin } from "../src/config.mjs";
import { createService } from "../src/server.mjs";
import { publicFiles } from "../src/content.mjs";
import { RemoteError, issueFor } from "../src/integrations.mjs";

const work = resolve(process.env.GATTO_TEST_WORK || "data/community-verifications");
await mkdir(work, { recursive: true });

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

test("NAS locale e snapshot statici", async (t) => {
  const path = await mkdtemp(join(work, "nas-"));
  const config = localConfig({ data: path, tick: 70 });
  let failRelease = false;
  let pendingRestart = false;
  let interrupted = false;
  let issueRetry = true;
  const hooks = {
    release: () => failRelease ? "error" : "online",
    beforeDelivery(job) {
      if (job.target === "dm") throw new RemoteError("failed", "DM di prova non consegnabile.");
      if (job.target === "issue" && issueRetry) {
        issueRetry = false;
        throw new RemoteError("retry", "GitHub di prova temporaneamente indisponibile.");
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
    cover = { id: media.value.id, alt: "Rettangolo verde di prova", caption: "Fixture locale", width: "full", align: "center" };
    const [home, world] = ownerSession.slots;
    assert.equal(home.id, "home-ultimo");
    assert.equal(world.id, "mondo-diario");
    const doc = { title: "Fixture: un articolo immaginario", slug: "fixture-immaginaria", summary: "Sommario di prova.",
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
    assert.match(render("index.html"), /data-weekly[\s\S]*2026-12-15[\s\S]*Ultimo articolo:/);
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
    assert.deepEqual((await api(service)("/local/export.zip")).value, firstArchive);
    const list = await owner("/api/studio/drafts");
    assert.equal(list.value.find((row) => row.id === draft.id).status, "Errore");
  });

  let application, suggestion;
  await t.test("limiti, validazione e deduplica degli invii", async () => {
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
    const discord = await service.db.get("SELECT state FROM deliveries WHERE submission=? AND target='discord'", application);
    assert.equal(discord.state, "sent");
    const outputs = await service.db.all("SELECT * FROM simulated WHERE key NOT LIKE 'pages:%'");
    assert.equal(outputs.length, 3);
    const issue = outputs.find((row) => row.key === suggestion + ":issue").result;
    assert.match(issue, /Firma: Nome di prova/);
    const unsigned = issueFor({ submission: "fittizio", payload: { title: "Anonimo", text: "Test anonimo" } });
    assert.doesNotMatch(unsigned.body, /Firma:/);
    assert.doesNotMatch(issue, /@everyone|https:\/\/example\.invalid/);
    assert.doesNotMatch(issue, /@everyone|https:\/\/example\.invalid|<script>|test_github|test_discord/);
    assert.deepEqual((await api(service)("/local/export.zip")).value, firstArchive);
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
    assert.deepEqual(status.value, { simulated: true, newsletter: false, bug: false, application: false, suggestion: true });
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

test("bug vetrina: validazione, moderazione del riferimento e riconciliazione", async () => {
  const data = await mkdtemp(join(work, "public-bug-"));
  let attempts = 0;
  const service = await start(localConfig({ data, collect: false, newsletter: false, publish: false, tick: 40 }), {
    afterDelivery(job) {
      if (job.kind !== "bug") return;
      attempts++;
      throw new RemoteError("uncertain", "Risposta simulata persa.");
    },
  });
  const path = "/api/forms/bug";
  const fields = { page: "/roadmap.html", problem: "Il pannello non appare nella prova fittizia.",
    expected: "Mostrare il dettaglio.", steps: "Aprire la carta, poi toccare la tappa.",
    device: "Telefono di prova", os: "Sistema fittizio", browser: "Browser fittizio", publicAcknowledged: true };
  const client = api(service);
  try {
    const { challenge } = (await client(path)).value;
    const send = (values, anti = challenge, key = randomUUID()) => client(path, {
      method: "POST", headers: { "Idempotency-Key": key }, data: { fields: values, website: "", challenge: anti },
    });
    for (const invalid of [{ publicAcknowledged: false }, { page: "https://example.invalid/" },
      { page: "/roadmap.html?private=1" }, { problem: "Menzione @everyone con recapito." },
      { visual: "https://example.invalid/video" }]) {
      assert.equal((await send({ ...fields, ...invalid })).status, 400);
    }
    await pause(1250);
    const key = randomUUID();
    const result = await send(fields, challenge, key);
    assert.equal(result.status, 202);
    assert.equal((await send(fields, challenge, key)).value.reference, result.value.reference);
    const row = await eventually(async () => {
      const job = await service.db.get("SELECT * FROM deliveries WHERE submission=?", result.value.reference);
      return job?.state === "sent" && job;
    }, "riconciliazione bug pubblico");
    assert.equal(row.target, "public-issue");
    assert.equal(attempts, 1);
    const fake = await service.db.get("SELECT result FROM simulated WHERE key=?", result.value.reference + ":public-issue");
    assert.match(JSON.parse(fake.result).content.body, /## Passaggi/);
    const next = (await client(path)).value.challenge;
    await pause(1250);
    const held = await send({ ...fields, visual: "Video del menu" }, next);
    assert.equal(held.status, 202);
    assert.equal((await service.db.get("SELECT state FROM deliveries WHERE submission=?", held.value.reference)).state, "review");
    assert.equal(await service.db.get("SELECT result FROM simulated WHERE key=?", held.value.reference + ":public-issue"), undefined);
  } finally { await service.stop(); }
});

test("accessi Studio e annunci con consenso verificato", async (t) => {
  const temp = await mkdtemp(join(work, "newsletter-"));
  const config = localConfig({ data: temp, tick: 40 });
  let retry = true;
  let ambiguous = true;
  let attempted = 0;
  let service = await start(config, {
    beforeNotice({ content }) {
      if (!content.includes("Annuncio fittizio")) return;
      attempted++;
      if (retry && !content.includes("PROVA")) {
        retry = false;
        throw new RemoteError("retry", "Riprova fittizia.", 5);
      }
    },
    afterNotice({ content }) {
      if (ambiguous && content.includes("Annuncio fittizio") && !content.includes("PROVA")) {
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
    unsubscribe = new URL(JSON.parse(fakeDM.result).content.match(/http[^\s]+\/unsubscribe\/[a-f0-9]+/)[0]).pathname;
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
    assert.equal(attempted, 3); // Una prova, un errore temporaneo, un'accettazione ambigua riconciliata.
    assert.equal((await service.db.all("SELECT id FROM notice_jobs WHERE kind='announcement' AND remote<>''")).length, 1);
    await service.stop();
    service = await start(config);
    assert.equal((await api(service)("/auth/local", { method: "POST", data: { actor: "editor" } })).status, 403);
  });
});
