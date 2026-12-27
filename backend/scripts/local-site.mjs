import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { createServer } from "node:http";
import { unzipSync } from "fflate";
import express from "express";
import { makeSnapshot, publicFiles, readTemplates } from "../src/content.mjs";
import { publicOrigin } from "../src/config.mjs";
import { publicPath, type } from "../src/server.mjs";

const output = resolve(process.env.GATTO_EXPORT || "data/export");
const command = process.argv[2];
const generated = /^(diario\/[a-z\d]+(?:-[a-z\d]+)*\.html|assets\/diario\/misure\.css|assets\/(?:diario|galleria|persone|roadmap)\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.webp)$/;
const isPublic = (path) => publicFiles.includes(path) || generated.test(path);

async function extract(files) {
  const keys = Object.keys(files);
  if (!publicFiles.every((path) => keys.includes(path)) || keys.some((path) => !isPublic(path))) {
    throw new Error("L’archivio contiene file non previsti o è incompleto.");
  }
  // An output must start empty so files from an earlier release cannot remain visible.
  await mkdir(output, { mode: 0o700 });
  for (const [path, bytes] of Object.entries(files)) {
    const destination = join(output, path);
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, bytes, { flag: "wx" });
  }
  console.log(`Export statico pronto in ${output}`);
}

if (command === "export") {
  await mkdir(dirname(output), { recursive: true });
  const result = await makeSnapshot({ source: await readTemplates(), catalog: [] });
  const pagesUrl = process.env.GATTO_PAGES_URL?.replace(/\/$/, "");
  const defaultPages = "https://gatto178-studio.github.io/gattolandia-community";
  if (pagesUrl && ![publicOrigin, defaultPages].includes(pagesUrl)) {
    throw new Error("URL Pages non riconosciuto.");
  }
  if (pagesUrl && pagesUrl !== publicOrigin) {
    for (const [path, content] of Object.entries(result.members)) {
      if (/\.html$|^(robots\.txt|sitemap\.xml)$/.test(path)) {
        result.members[path] = Buffer.from(Buffer.from(content).toString("utf8").replaceAll(publicOrigin + "/", pagesUrl + "/"));
      }
    }
  }
  await extract(result.members);
} else if (command === "extract") {
  await mkdir(dirname(output), { recursive: true });
  await extract(unzipSync(await readFile(resolve(process.argv[3]))));
} else if (command === "serve") {
  await readFile(join(output, "index.html"));
  const app = express();
  app.disable("x-powered-by");
  app.get("/{*path}", async (req, res) => {
    if (req.path === "/gattolandia-community") return res.redirect(302, "/gattolandia-community/");
    const path = publicPath(req.path);
    if (!isPublic(path)) return res.sendStatus(404);
    try { return res.type(type(path)).send(await readFile(join(output, path))); }
    catch (error) {
      if (error.code === "ENOENT") return res.sendStatus(404);
      throw error;
    }
  });
  const port = Number(process.env.GATTO_PREVIEW_PORT || 8000);
  createServer(app).listen(port, "127.0.0.1", () => console.log(`Anteprima statica su http://127.0.0.1:${port}/gattolandia-community/`));
} else {
  throw new Error("Usa export, extract <snapshot.zip> oppure serve.");
}
