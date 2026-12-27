import { mkdir, readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isIP } from "node:net";
import express from "express";
import { unzipSync } from "fflate";
import { configuration, HttpError } from "./config.mjs";
import { openDatabase } from "./db.mjs";
import { publicFiles, roadmapAssets, renderOverview, siteRoot } from "./content.mjs";
import { security } from "./security.mjs";
import { mountForms } from "./forms.mjs";
import { mountStudio, webpFile } from "./studio.mjs";
import { networkAdapter, simulation } from "./integrations.mjs";
import { mountAccess, seedEditors } from "./access.mjs";
import { mountNewsletter, makeNoticeWorker } from "./newsletter.mjs";
import { makeQueue } from "./queue.mjs";
import { createGatewayPresence } from "./gateway.mjs";

const studioFiles = new URL("../admin/", import.meta.url);

export function publicPath(path) {
  path = path.replace(/^\/gattolandia-community(?=\/|$)/, "").replace(/^\//, "");
  return path || "index.html";
}

export function type(path) {
  return extname(path) || "application/octet-stream";
}

export async function createService(config, hooks) {
  await mkdir(config.data, { recursive: true, mode: 0o700 });
  const db = await openDatabase(join(config.data, "community.sqlite"), config.local);
  await seedEditors(db, config);
  const auth = security(config, db);
  const adapter = config.local ? simulation(db, hooks) : networkAdapter(config);
  const gatewayPresence = config.local ? null : createGatewayPresence(config);
  const app = express();
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    if (config.local && req.hostname !== "127.0.0.1") throw new HttpError(403, "Il servizio locale accetta solo 127.0.0.1.");
    const connecting = config.trustTunnel && req.get("CF-Connecting-IP");
    req.clientIP = isIP(connecting || "") ? connecting : req.ip;
    res.set({
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
      "Content-Security-Policy": "default-src 'self'; style-src 'self'; script-src 'self'; object-src 'none'; frame-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'self'",
    });
    next();
  });
  app.use("/api/forms/bug", express.json({ limit: "8kb" }));
  app.use(express.json({ limit: "150kb" }));
  app.get("/healthz", (_req, res) => res.json({ ok: true, simulated: config.local }));
  auth.mount(app);
  mountAccess(app, config, db, auth);
  mountNewsletter(app, config, db, auth, express);
  mountForms(app, config, db, adapter);
  const latestSnapshot = await mountStudio(app, config, db, auth);

  app.get("/studio/css/site.css", async (_req, res) => res.type("css").send(await readFile(new URL("assets/css/site.css", siteRoot))));
  app.get("/studio/admin.css", async (_req, res) => res.type("css").send(await readFile(new URL("admin.css", studioFiles))));
  app.get("/studio/isola.webp", async (_req, res) => res.type("webp").send(await readFile(new URL("assets/isola-marchio.webp", siteRoot))));
  app.get("/studio/hero.webp", async (_req, res) => res.type("webp").send(await readFile(new URL("assets/hero.webp", siteRoot))));
  app.get("/studio/fonts/:name", async (req, res) => {
    const { name } = req.params;
    if (!["Sora.ttf", "Manrope.ttf"].includes(name)) throw new HttpError(404, "File non trovato.");
    res.type("font/ttf").send(await readFile(new URL("assets/fonts/" + name, siteRoot)));
  });
  app.get("/studio/admin.js", auth.session, async (_req, res) => res.type("js").send(await readFile(new URL("admin.js", studioFiles))));
  app.get("/studio/gallery.js", auth.session, async (_req, res) => res.type("js").send(await readFile(new URL("gallery.js", studioFiles))));
  app.get("/studio/applications.js", auth.session, auth.owner, async (_req, res) => res.type("js").send(await readFile(new URL("applications.js", studioFiles))));
  app.get(["autunno", "autunno-m", "ghiaccio-m", "prato-m", "neve-m", "ciliegi-m", "fortezza-m", "cratere-m", "oceano-m", "tramonto-m"].map(name => "/studio/" + name + ".webp"), auth.session, auth.owner, async (req, res) =>
    res.type("webp").send(await readFile(new URL("assets/viaggio/" + req.path.split("/").pop(), siteRoot))));
  app.get("/studio/roadmap.js", auth.session, auth.owner, async (_req, res) => res.type("js").send(await readFile(new URL("roadmap.js", studioFiles))));
  app.get("/studio/roadmap/assets/:id", auth.session, auth.owner, async (req, res) => {
    if (!Object.hasOwn(roadmapAssets, req.params.id)) throw new HttpError(404, "Immagine non disponibile.");
    res.type("webp").send(await readFile(new URL(`assets/viaggio/${req.params.id}.webp`, siteRoot)));
  });
  app.get("/studio/people.js", auth.session, auth.owner, async (_req, res) => res.type("js").send(await readFile(new URL("people.js", studioFiles))));
  app.get("/studio/response.mjs", auth.session, async (_req, res) => res.type("js").send(await readFile(new URL("response.mjs", studioFiles))));
  app.get("/studio/follower.js", async (_req, res) => res.type("js").send(await readFile(new URL("follower.js", studioFiles))));
  app.get("/studio/owner.js", auth.session, auth.owner, async (_req, res) => res.type("js").send(await readFile(new URL("owner.js", studioFiles))));
  app.get("/studio/login.js", async (_req, res) => {
    if (!config.local) throw new HttpError(404, "File non trovato.");
    res.type("js").send(await readFile(new URL("login.js", studioFiles)));
  });
  app.get("/login", async (_req, res) => {
    const html = await readFile(new URL("login.html", studioFiles), "utf8");
    res.type("html").send(html
      .replace("<!-- LOCAL -->", config.local ? await readFile(new URL("local-login.html", studioFiles), "utf8") : "")
      .replace("<!-- DISCORD -->", config.oauth ? '<a class="button primary" href="/auth/discord">Accedi con Discord</a>' : ""));
  });
  app.get(/^\/admin$/, (_req, res) => res.redirect(302, "/admin/"));
  app.get("/admin/", (req, res, next) => {
    auth.session(req, res, next).catch((error) => {
      if (error.status === 401) res.redirect(302, "/login");
      else next(error);
    });
  }, async (_req, res) => res.type("html").send(await readFile(new URL("index.html", studioFiles))));

  if (config.local) {
    app.get("/local/export.zip", async (_req, res) => {
      const archive = await latestSnapshot();
      if (!archive) throw new HttpError(404, "Nessun deploy simulato confermato.");
      res.type("application/zip").send(archive);
    });
    let cachedSite;
    app.get(/^\/local\/site$/, (_req, res) => res.redirect(302, "/local/site/"));
    app.get("/local/site/{*path}", async (req, res) => {
      const archive = await latestSnapshot();
      if (!archive) throw new HttpError(404, "Nessun deploy simulato confermato.");
      if (cachedSite?.archive !== archive) cachedSite = { archive, files: unzipSync(archive) };
      const path = publicPath(req.path.slice("/local/site".length));
      if (!Object.hasOwn(cachedSite.files, path)) throw new HttpError(404, "File non presente nello snapshot.");
      res.type(type(path)).send(Buffer.from(cachedSite.files[path]));
    });
    app.get("/{*path}", async (req, res) => {
      const path = publicPath(req.path);
      if (req.path === "/gattolandia-community") return res.redirect(302, "/gattolandia-community/");
      if (["index.html", "roadmap.html", "diario.html"].includes(path)) {
        const live = await db.get("SELECT roadmap FROM releases WHERE status='online' ORDER BY created DESC,updated DESC,id DESC LIMIT 1");
        return res.type("html").send(renderOverview(await readFile(new URL(path, siteRoot), "utf8"),
          live?.roadmap ? JSON.parse(live.roadmap) : undefined));
      }
      const roadmapMedia = /^assets\/roadmap\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\.webp$/.exec(path);
      if (roadmapMedia) {
        const release = await db.get("SELECT roadmap FROM releases WHERE status='online' ORDER BY created DESC,updated DESC,id DESC LIMIT 1");
        const items = release?.roadmap ? JSON.parse(release.roadmap) : [];
        if (!items.some((item) => item.cover?.type === "media" && item.cover.id === roadmapMedia[1]) ||
            !await db.get("SELECT id FROM media WHERE id=?", roadmapMedia[1])) throw new HttpError(404, "File non presente nello snapshot.");
        return res.type("webp").send(await readFile(webpFile(config, roadmapMedia[1])));
      }
      if (publicFiles.includes(path)) return res.type(type(path)).send(await readFile(new URL(path, siteRoot)));
      throw new HttpError(404, "Pagina non trovata.");
    });
  }

  app.use((_req, _res, next) => next(new HttpError(404, "Pagina non trovata.")));
  app.use((error, _req, res, _next) => {
    if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
    if (error.type === "entity.too.large") return res.status(413).json({ error: "Il contenuto supera la dimensione consentita." });
    if (error.type === "entity.parse.failed") return res.status(400).json({ error: "Richiesta non valida." });
    // External failures and database exceptions can contain private payloads. Keep logs generic.
    console.error("Errore interno del servizio NAS.");
    return res.status(500).json({ error: "Errore interno. Riprova più tardi." });
  });
  const queue = await makeQueue(config, db, adapter, await makeNoticeWorker(config, db, adapter));
  return { app, db, queue, async close() { await queue.close(); await gatewayPresence?.close(); await db.close(); } };
}

if (process.argv[1] && fileURLToPath(import.meta.url).toLowerCase() === process.argv[1].toLowerCase()) {
  const config = await configuration(process.argv.includes("--local"));
  const service = await createService(config);
  const server = service.app.listen(config.port, config.host, () => {
    console.log(config.local ? `Simulazione NAS attiva su ${config.api}` : "Servizio NAS attivo sulla rete del container.");
  });
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.once(signal, () => server.close(async () => { await service.close(); }));
  }
}
