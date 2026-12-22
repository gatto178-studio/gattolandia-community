import { readFile } from "node:fs/promises";
import { load } from "cheerio";
import { zipSync } from "fflate";
import MarkdownIt from "markdown-it";
import { HttpError, publicOrigin, refPattern } from "./config.mjs";
import { hash } from "./security.mjs";

export const siteRoot = new URL("../../", import.meta.url);
export const pages = Object.freeze(["index.html", "mondo.html", "roadmap.html", "diario.html", "galleria.html", "chi-siamo.html", "collabora.html", "privacy.html", "segui.html"]);
const atlasFrames = (name, count) => Array.from({ length: count }, (_, n) =>
  `assets/atlante/${name}-${String(n).padStart(3, "0")}.webp`);
export const publicFiles = Object.freeze([
  "assets/js/atlante.js", ...atlasFrames("isola", 64), ...atlasFrames("mondo", 24),
  "assets/atlante/01-isola-oro.webp", "assets/atlante/02-sezione-carsica.webp",
  "assets/atlante/01-isola-oro-800.webp", "assets/atlante/02-sezione-carsica-800.webp",
  ...pages, ".nojekyll", "robots.txt", "sitemap.xml",
  "assets/css/site.css", "assets/js/site.js", "assets/js/forms.js",
  "assets/gattolandia-simbolo.webp", "assets/gattolandia-icon-16.png", "assets/gattolandia-icon-32.png", "assets/icons.svg", "assets/LICENSE-Lucide.txt", "assets/hero.webp", "assets/hero-small.webp",
  "assets/isola.webp", "assets/isola-small.webp", "assets/isola-marchio.webp", "assets/wordmark.webp",
  "assets/gatto-personale.webp", "assets/studio.webp",
  "assets/fonts/Sora.ttf", "assets/fonts/Manrope.ttf", "assets/fonts/OFL-Sora.txt", "assets/fonts/OFL-Manrope.txt",
]);
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const slotPattern = /^[a-z][a-z0-9-]{0,49}$/;
const markdown = new MarkdownIt({ html: false, linkify: false, typographer: false })
  .disable(["image", "table", "heading", "lheading"]);
markdown.validateLink = (href) => /^(https:\/\/[^\s]+|#[a-zA-Z0-9_-]+)$/.test(href);
// Markdown headings inside editable sections begin below the document title.
markdown.enable("heading");
const headingOpen = markdown.renderer.rules.heading_open || ((tokens, index, options, _env, renderer) => renderer.renderToken(tokens, index, options));
const headingClose = markdown.renderer.rules.heading_close || headingOpen;
markdown.renderer.rules.heading_open = (tokens, index, ...args) => {
  tokens[index].tag = "h" + Math.max(2, Number(tokens[index].tag[1]));
  return headingOpen(tokens, index, ...args);
};
markdown.renderer.rules.heading_close = (tokens, index, ...args) => {
  tokens[index].tag = "h" + Math.max(2, Number(tokens[index].tag[1]));
  return headingClose(tokens, index, ...args);
};

export const escape = (text) => String(text).replace(/[&<>"']/g, (char) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const date = new Intl.DateTimeFormat("it-IT", { dateStyle: "long", timeZone: "UTC" });
const when = (timestamp) => `<time datetime="${new Date(timestamp).toISOString()}">${date.format(timestamp)}</time>`;

export function renderHome(index, roadmap) {
  const page = load(index);
  const source = load(roadmap);
  page("[data-home-map]").html(source("[data-roadmap]").first().toString());
  page("[data-home-focus]").html(source("[data-weekly]").first().removeAttr("id").toString());
  return page.html();
}

export async function readTemplates() {
  const values = await Promise.all(pages.map(async (page) => [page, await readFile(new URL(page, siteRoot), "utf8")]));
  const slots = [];
  for (const [page, html] of values) {
    const $ = load(html);
    $("[data-slot]").each((_, node) => {
      const item = $(node);
      const id = item.attr("data-slot");
      const label = item.attr("data-slot-label");
      const revision = item.attr("data-slot-version");
      if (!slotPattern.test(id) || !label || !/^\d{1,5}$/.test(revision) || slots.some((slot) => slot.id === id)) {
        throw new HttpError(500, "Manifest degli slot non valido. Controlla dichiarazioni e ID duplicati.");
      }
      slots.push({ id, label, page, key: `${id}@${page}@${revision}` });
    });
  }
  return { templates: new Map(values), slots };
}

function text(value, max) {
  if (typeof value !== "string" || value.length > max) throw new HttpError(400, `Usa al massimo ${max} caratteri per campo.`);
  return value.replace(/\u0000/g, "");
}

function image(value) {
  if (!value || typeof value.id !== "string" || !refPattern.test(value.id) ||
      !["narrow", "medium", "full", "custom"].includes(value.width) ||
      !["left", "center", "right"].includes(value.align) ||
      (value.inGallery !== undefined && typeof value.inGallery !== "boolean")) throw new HttpError(400, "Immagine o formato di impaginazione non valido.");
  const sizing = value.width === "custom" ? { size: value.size, unit: value.unit } : {};
  if (value.width === "custom" && !validSize(sizing.size, sizing.unit)) {
    throw new HttpError(400, "Larghezza personalizzata: usa un intero da 1 a 100% o da 1 a 1200 px.");
  }
  return { id: value.id, alt: text(value.alt, 200), caption: text(value.caption, 240), width: value.width, align: value.align,
    inGallery: value.inGallery === true, ...sizing };
}

export const blankDraft = () => ({ title: "", slug: "", summary: "", categoryId: null, cover: null, sections: [{ type: "markdown", body: "" }], slots: [] });
export function parseDraft(input) {
  const categoryId = input?.categoryId ?? null;
  if (!input || !Array.isArray(input.sections) || input.sections.length > 32 ||
      !Array.isArray(input.slots) || input.slots.length > 20 ||
      (categoryId !== null && (typeof categoryId !== "string" || !/^[a-z0-9][a-z0-9-]{0,59}$/.test(categoryId))) ||
      !input.slots.every((slot) => typeof slot === "string" && /^[a-z][a-z0-9-]{0,49}@[a-z-]+\.html@\d{1,5}$/.test(slot))) {
    throw new HttpError(400, "Struttura della bozza non valida o troppe sezioni.");
  }
  const doc = {
    title: text(input.title, 110), slug: text(input.slug, 75), summary: text(input.summary, 300), categoryId,
    cover: input.cover === null ? null : image(input.cover),
    sections: input.sections.map((block) => {
      if (block?.type === "markdown") return { type: "markdown", body: text(block.body, 24000) };
      if (block?.type === "image") return { type: "image", ...image(block) };
      throw new HttpError(400, "Tipo di sezione non supportato.");
    }),
    slots: [...new Set(input.slots)],
  };
  if (JSON.stringify(doc).length > 96_000) throw new HttpError(400, "La bozza supera la dimensione prevista.");
  return doc;
}

export const images = (doc) => [doc.cover, ...doc.sections.filter((section) => section.type === "image")].filter(Boolean);
export async function mediaFor(db, doc) {
  const ids = [...new Set(images(doc).map((item) => item.id))];
  const rows = ids.length ? await db.all(`SELECT * FROM media WHERE id IN (${ids.map(() => "?").join(",")})`, ...ids) : [];
  if (rows.length !== ids.length) throw new HttpError(400, "Una delle immagini non è disponibile.");
  return new Map(rows.map((item) => [item.id, item]));
}

export function publicationErrors(doc, slots) {
  const errors = [];
  if (!doc.author?.trim()) errors.push("Scegli un autore pubblico approvato.");
  if (!doc.title.trim() || !doc.summary.trim()) errors.push("Titolo e sommario sono obbligatori.");
  if (!slugPattern.test(doc.slug)) errors.push("Slug non valido: usa minuscole, numeri e trattini.");
  if (!doc.cover) errors.push("Carica una copertina per il Diario.");
  if (images(doc).some((item) => !item.alt.trim())) errors.push("Completa il testo alternativo di ogni immagine.");
  if (!doc.sections.some((section) => section.type === "markdown" && section.body.trim())) errors.push("Scrivi almeno una sezione.");
  if (doc.slots.some((key) => !slots.some((slot) => slot.key === key))) errors.push("Rimuovi o riseleziona gli slot cambiati sul sito.");
  return errors;
}

function validSize(size, unit) {
  return Number.isInteger(size) && size >= 1 &&
    ((unit === "%" && size <= 100) || (unit === "px" && size <= 1200));
}

function measureKey({ size, unit }) {
  return validSize(size, unit) ? (unit === "%" ? "pct" : "px") + size : "";
}

export function storyMeasures(doc) {
  return [...new Set(images(doc).filter((img) => img.width === "custom").map(measureKey).filter(Boolean))];
}

export function storySizeCss(keys) {
  return keys.map((key) => {
    const match = /^(pct|px)([1-9]\d{0,3})$/.exec(key);
    const unit = match?.[1] === "pct" ? "%" : "px";
    const size = Number(match?.[2]);
    if (!validSize(size, unit)) throw new HttpError(400, "Misura non valida.");
    return `.story-image.custom.measure-${key} { width: ${size}${unit}; }`;
  }).join("\n");
}

function figure(img, location, media, lazy = true, framed = true) {
  const dimensions = media.get(img.id);
  if (!dimensions) throw new HttpError(400, "Immagine mancante.");
  const key = img.width === "custom" ? measureKey(img) : "";
  return `<figure class="${framed ? `story-image ${img.width} ${img.align}${key ? " measure-" + key : ""}` : "diary-cover"}">
    <img src="${location(img.id)}" alt="${escape(img.alt)}" width="${dimensions.width}" height="${dimensions.height}"${lazy ? ' loading="lazy"' : ""}>
    ${img.caption ? `<figcaption>${escape(img.caption)}</figcaption>` : ""}</figure>`;
}

export function renderStory(doc, location, media) {
  return `${doc.cover ? figure(doc.cover, location, media, false) : ""}
    ${doc.sections.map((section) => section.type === "image"
      ? figure(section, location, media)
      : `<div class="story-block">${markdown.render(section.body)}</div>`).join("\n")}`;
}

const socialNames = Object.freeze({
  discord: "Discord", twitch: "Twitch", github: "GitHub", youtube: "YouTube",
  instagram: "Instagram", tiktok: "TikTok", x: "X", link: "Sito web",
});
const socialSymbols = new Set(["discord", "github", "x", "link", "twitch", "instagram", "youtube", "tiktok"]);
const socialVisibleNames = new Set(["discord", "twitch", "instagram", "tiktok", "x", "youtube"]);
const socialViewBoxes = Object.freeze({
  discord: "0 0 64 48", github: "0 0 98 96", x: "0 0 24 24", link: "0 0 24 24", twitch: "0 0 24 24", instagram: "0 0 24 24", youtube: "0 0 24 24", tiktok: "0 0 24 24",
});

export function legacyPeopleFromTemplate(template) {
  const $ = load(template);
  return $("[data-people-catalog] [data-profile-id]").toArray().map((node) => {
    const item = $(node);
    const age = Number(item.attr("data-profile-age"));
    return {
      id: item.attr("data-profile-id"), name: item.attr("data-profile-name"),
      role: item.attr("data-profile-role"),
      description: item.children("div").first().children("p").first().text().trim(),
      image: { type: "asset", src: item.attr("data-profile-image"), alt: item.attr("data-profile-image-alt") },
      age: Number.isInteger(age) && age > 0 ? age : null,
      ageVisible: item.attr("data-profile-age-visible") === "true",
      socials: item.find("a[data-profile-social]").toArray().map((link) => ({
        icon: $(link).attr("data-profile-social"), label: $(link).text().trim(), url: $(link).attr("href"),
      })),
      retired: false,
    };
  });
}

function renderPeopleCatalog(template, people, { preview = false } = {}) {
  const $ = load(template);
  const catalog = $("[data-people-catalog]").first();
  if (!catalog.length) throw new Error("Il modello Chi siamo non contiene il catalogo Persone.");
  const photo = (image) => image.type === "media"
    ? (preview ? `/api/studio/people/media/${image.id}` : `assets/persone/${image.id}.webp`)
    : (preview ? `/api/studio/people/preview-asset?path=${encodeURIComponent(image.src)}` : image.src);
  const icons = (icon) => preview
    ? `/api/studio/people/preview-asset?path=${encodeURIComponent("assets/icons.svg")}#social-${icon}`
    : `assets/icons.svg#social-${icon}`;
  catalog.html(people.filter((person) => !person.retired).map((person) => {
    const age = person.ageVisible && Number.isInteger(person.age) ? `, ${person.age} ${person.age === 1 ? "anno" : "anni"}` : "";
    const links = person.socials.length ? `<ul class="profile-links">${person.socials.map((social) => {
      const service = socialNames[social.icon];
      const label = String(social.label || "").trim();
      const sameAsService = label.toLocaleLowerCase("it-IT") === service.toLocaleLowerCase("it-IT");
      const accessible = label && !sameAsService ? `${service}: ${label}` : service;
      const visible = socialVisibleNames.has(social.icon)
        ? (label && !sameAsService ? `${service} · ${label}` : service)
        : label;
      const symbol = socialSymbols.has(social.icon)
        ? `<svg class="profile-social-icon${social.icon === "discord" ? " profile-social-icon--discord" : ""}${social.icon === "link" ? " profile-social-icon--link" : ""}" viewBox="${socialViewBoxes[social.icon]}" aria-hidden="true"><use href="${icons(social.icon)}"></use></svg>`
        : "";
      return `<li><a href="${escape(social.url)}" target="_blank" rel="noopener noreferrer" aria-label="${escape(accessible)}">${symbol}${visible ? `<span>${escape(visible)}</span>` : ""}</a></li>`;
    }).join("")}</ul>` : "";
    const description = escape(person.description).replace(/\r?\n/g, "<br>");
    const image = person.image
      ? `<img class="studio-mark" src="${photo(person.image)}" alt="${escape(person.image.alt)}" width="144" height="144">`
      : preview ? '<p class="person-image-pending">Immagine profilo da aggiungere</p>' : (() => { throw new Error("Un profilo pubblicato deve avere un’immagine."); })();
    return `<article class="founder prose person-card"><div class="person-card-image">${image}</div><div>
      <h3>${escape(person.name)}${age} · ${escape(person.role)}</h3><p>${description}</p>${links}</div></article>`;
  }).join(""));
  if (preview) {
    $(".site-header, .site-footer, .skip").remove();
    $("script").remove();
    $("link[rel='canonical'], meta[property^='og:']").remove();
    $("link[rel='stylesheet']").attr("href", "/studio/css/site.css");
    $("[src^='assets/']").each((_, node) => {
      const element = $(node);
      element.attr("src", `/api/studio/people/preview-asset?path=${encodeURIComponent(element.attr("src"))}`);
    });
    $("a[href]").each((_, node) => {
      const element = $(node);
      const href = element.attr("href");
      if (/^[a-z-]+\.html(?:$|#)/.test(href)) element.attr("href", `${publicOrigin}/${href}`);
    });
  }
  return $.html();
}

export function renderPeoplePreview(template, people) {
  return renderPeopleCatalog(template, people, { preview: true });
}

function articlePage(template, article, media) {
  const doc = article.doc;
  const $ = load(template);
  const title = `${doc.title} · Diario di Gattolandia`;
  const canonical = `${publicOrigin}/diario/${doc.slug}.html`;
  $("title").text(title);
  $('meta[name="description"], meta[property="og:description"]').attr("content", doc.summary);
  $('meta[property="og:title"]').attr("content", title);
  $('meta[property="og:type"]').attr("content", "article");
  $('meta[property="og:url"]').attr("content", canonical);
  $('link[rel="canonical"]').attr("href", canonical);
  if (doc.cover) {
    $('meta[property="og:image"]').attr("content", `${publicOrigin}/assets/diario/${doc.cover.id}.webp`);
    $('meta[property="og:image:alt"]').attr("content", doc.cover.alt);
  }
  $("header, footer, head").find("[href], [src]").each((_, element) => {
    const link = $(element);
    for (const attr of ["href", "src"]) {
      const value = link.attr(attr);
      if (value && /^(assets\/|[a-z-]+\.html($|#))/.test(value)) link.attr(attr, "../" + value);
    }
  });
  if (storyMeasures(doc).length) $("head").append('<link rel="stylesheet" href="../assets/diario/misure.css">');
  $("main").html(`<header class="page-intro diary-intro"><div class="shell">
    <a class="text-link" href="../diario.html">← Diario di sviluppo</a>
    <h1>${escape(doc.title)}</h1><p class="lead">${escape(doc.summary)}</p>
    <p class="story-date">${when(article.date)}${doc.author ? ` · di ${escape(doc.author)}` : ""}</p>
    ${article.category ? `<p class="diary-category">${escape(article.category)}</p>` : ""}
    </div></header>
    <div class="shell page-body"><article class="story prose">${renderStory(doc, (id) => `../assets/diario/${id}.webp`, media)}</article></div>`);
  return $.html();
}

export async function makeSnapshot({ source, catalog, gallery = [], categories = [], people, getMedia, privacy, local = false }) {
  const files = Object.fromEntries(await Promise.all(publicFiles.map(async (path) =>
    [path, new Uint8Array(await readFile(new URL(path, siteRoot)))])));
  const articlePaths = [];
  const measures = new Set();
  const categoryNames = new Map(categories.map((item) => [item.id, item.name]));
  const order = [...catalog].sort((a, b) => b.date - a.date || String(a.id).localeCompare(String(b.id)))
    .map((article) => ({ ...article, category: categoryNames.get(article.doc.categoryId) || "" }));
  const firstProofArticle = order.find((article) => article.doc.slug === "prima-prova-foce-orientale");
  const firstProofHref = firstProofArticle ? `diario/${firstProofArticle.doc.slug}.html` : "";
  const firstProofImage = firstProofArticle?.doc.sections.find((section) => section.type === "image");
  const homeFeaturedSlot = source.slots.find((slot) => slot.page === "index.html" && slot.id === "home-ultimo");
  const homeFeaturedArticle = homeFeaturedSlot
    ? order.find((article) => article.doc.slots.includes(homeFeaturedSlot.key))
    : null;
  const localAsset = (id) => `assets/diario/${id}.webp`;
  const media = new Map();
  for (const article of order) {
    if (article.testOnly !== local || !slugPattern.test(article.doc.slug)) throw new Error("Contenuto non compatibile con il profilo di export.");
    for (const img of images(article.doc)) {
      if (media.has(img.id)) continue;
      const { record, bytes } = await getMedia(img.id);
      if (!record || !bytes?.length) throw new Error("Immagine pubblica non disponibile.");
      files[localAsset(img.id)] = new Uint8Array(bytes);
      media.set(img.id, record);
    }
    const path = `diario/${article.doc.slug}.html`;
    if (articlePaths.includes(path)) throw new HttpError(409, "Slug già in uso da un altro articolo.");
    articlePaths.push(path);
    for (const key of storyMeasures(article.doc)) measures.add(key);
    files[path] = articlePage(source.templates.get("diario.html"), article, media);
  }

  const diaryReferences = new Map();
  for (const article of order) {
    for (const img of images(article.doc)) {
      if (img.inGallery !== true || diaryReferences.has(img.id)) continue;
      diaryReferences.set(img.id, { image: img, href: `diario/${article.doc.slug}.html`, title: article.doc.title });
    }
  }
  const manualIds = new Set(gallery.map((item) => item.id));

  if (measures.size) files["assets/diario/misure.css"] = storySizeCss([...measures].sort());

  if (Array.isArray(people)) {
    for (const person of people.filter((item) => !item.retired)) {
      if (!person.image) throw new Error("Un profilo pubblicato deve avere un’immagine.");
      if (person.image.type !== "media") continue;
      const { record, bytes } = await getMedia(person.image.id);
      if (!record || !bytes?.length) throw new Error("Immagine profilo non disponibile.");
      files[`assets/persone/${person.image.id}.webp`] = new Uint8Array(bytes);
    }
  }

  const album = [];
  for (const item of gallery) {
    if (!refPattern.test(item.id)) throw new Error("ID immagine Galleria non valido.");
    const { record, bytes } = await getMedia(item.id);
    if (!record || !bytes?.length) throw new Error("Immagine Galleria non disponibile.");
    const path = diaryReferences.has(item.id) ? localAsset(item.id) : `assets/galleria/${item.id}.webp`;
    if (!diaryReferences.has(item.id)) files[path] = new Uint8Array(bytes);
    const reference = diaryReferences.get(item.id);
    album.push({ ...item, path, record, html: `<figure><a href="${path}"><img src="${path}" alt="${escape(item.alt)}" width="${record.width}" height="${record.height}" loading="lazy"></a><figcaption>${item.kind === "game" ? "Screenshot di gioco" : "Concept"}${item.caption ? " · " + escape(item.caption) : ""}</figcaption>${reference ? `<a class="gallery-article-link" href="${reference.href}">Leggi l’articolo</a>` : ""}</figure>` });
  }
  const diaryAlbum = [...diaryReferences.entries()].filter(([id]) => !manualIds.has(id)).map(([id, reference]) => {
    const record = media.get(id);
    const path = localAsset(id);
    return `<figure><a href="${path}"><img src="${path}" alt="${escape(reference.image.alt)}" width="${record.width}" height="${record.height}" loading="lazy"></a>
      <figcaption>${escape(reference.image.caption || reference.image.alt)}</figcaption>
      <a class="gallery-article-link" href="${reference.href}">Leggi l’articolo</a></figure>`;
  });

  for (const [path, html] of source.templates) {
    const $ = load(path === "index.html" ? renderHome(html, source.templates.get("roadmap.html")) : html);
    const canonical = publicOrigin + "/" + (path === "index.html" ? "" : path);
    $('link[rel="canonical"]').attr("href", canonical);
    $('meta[property="og:url"]').attr("content", canonical);
    if (path === "index.html" || path === "roadmap.html") {
      const focusLink = $("[data-focus-article]");
      if (firstProofArticle) focusLink.attr("href", firstProofHref).removeAttr("hidden");
      else focusLink.closest("p").remove();
    }
    if (path === "index.html") {
      const proof = $("[data-home-game-proof]");
      if (firstProofArticle) {
        proof.removeAttr("hidden");
        proof.find("[data-home-game-proof-link]").attr("href", firstProofHref);
        if (firstProofImage) {
          const record = media.get(firstProofImage.id);
          const imagePath = localAsset(firstProofImage.id);
          proof.find("[data-home-game-proof-media]").html(`<figure class="home-game-proof-figure">
            <a href="${firstProofHref}" aria-label="Apri la prima prova in gioco nel Diario"><img src="${imagePath}" alt="${escape(firstProofImage.alt)}" width="${record.width}" height="${record.height}" loading="lazy"></a>
            <figcaption>Prova in gioco · mondo di test</figcaption>
          </figure>`);
        } else {
          proof.addClass("home-game-proof-text-only");
          proof.find("[data-home-game-proof-media]").remove();
        }
      } else {
        proof.remove();
      }

      if (homeFeaturedArticle) {
        $("[data-home-featured]").removeAttr("hidden");
        if (order[0]?.doc.slug === homeFeaturedArticle.doc.slug) $("[data-home-featured-latest]").removeAttr("hidden");
        else $("[data-home-featured-latest]").remove();
      } else {
        $("[data-home-featured]").remove();
      }
      const [latest] = order;
      const homeLatest = $("[data-home-latest]");
      if (latest && latest.doc.slug !== homeFeaturedArticle?.doc.slug) {
        const href = `diario/${latest.doc.slug}.html`;
        homeLatest.removeAttr("hidden").html(`<p class="eyebrow">Ultimo articolo pubblicato</p>
          <div class="home-diary-latest-copy">${latest.category ? `<p class="diary-category">${escape(latest.category)}</p>` : ""}${when(latest.date)}
            <h3><a href="${href}">${escape(latest.doc.title)}</a></h3>
            <p>${escape(latest.doc.summary)}</p>
            <a class="text-link" href="${href}">Leggi l’articolo</a>
          </div>`);
      } else homeLatest.remove();
    }
    if (path === "segui.html") {
      const [latest] = order;
      if (latest) {
        const href = `diario/${latest.doc.slug}.html`;
        $("[data-latest-update]").html(`<article class="latest-update-card">
          ${latest.doc.cover ? `<a class="update-cover" href="diario/${latest.doc.slug}.html">${figure(latest.doc.cover, localAsset, media, false, false)}</a>` : ""}
          <div class="latest-update-copy">${latest.category ? `<p class="diary-category">${escape(latest.category)}</p>` : ""}<p>${when(latest.date)}</p><h3>${escape(latest.doc.title)}</h3>
          <p>${escape(latest.doc.summary)}</p>
          <a class="text-link" href="${href}">Leggi l’articolo</a></div></article>`);
      } else {
        const focus = load(source.templates.get("roadmap.html"))("[data-weekly]").first();
        focus.find(".eyebrow").remove();
        const title = focus.find("h2").first();
        title.replaceWith(`<h3>${escape(title.text())}</h3>`);
        $("[data-latest-update]").html(focus.html());
      }
    }
    if (path === "diario.html" && order.length) {
      const [latest] = order;
      const archive = order.slice(1);
      $("[data-diary]").html(`<article class="diary-feature">
        ${latest.doc.cover ? `<div class="diary-feature-media">${figure(latest.doc.cover, localAsset, media, false, false)}</div>` : ""}
        <div class="prose"><p class="eyebrow">Ultimo articolo</p>${latest.category ? `<p class="diary-category">${escape(latest.category)}</p>` : ""}${when(latest.date)}
        <h2>${escape(latest.doc.title)}</h2><p>${escape(latest.doc.summary)}</p>
        <a class="button primary" href="diario/${latest.doc.slug}.html">Leggi l’articolo <span aria-hidden="true">→</span></a>
        </div></article>
        ${archive.length ? `<section class="diary-archive" aria-labelledby="archivio"><h2 id="archivio">Archivio</h2><ol>${archive.map((article) =>
          `<li><article class="diary-card${article.doc.cover ? " has-cover" : ""}">
            ${article.doc.cover ? `<a class="diary-card-cover" href="diario/${article.doc.slug}.html">${figure(article.doc.cover, localAsset, media, true, false)}</a>` : ""}
            <div class="diary-card-copy">${article.category ? `<p class="diary-category">${escape(article.category)}</p>` : ""}${when(article.date)}<h3><a href="diario/${article.doc.slug}.html">${escape(article.doc.title)}</a></h3>
            <p>${escape(article.doc.summary)}</p><a class="text-link" href="diario/${article.doc.slug}.html">Leggi l’articolo</a></div>
          </article></li>`).join("")}</ol></section>` : ""}`);
    }
    for (const slot of source.slots.filter((slot) => slot.page === path)) {
      const item = order.find((article) => article.doc.slots.includes(slot.key));
      if (item) $(`[data-slot="${slot.id}"]`).html(`<div class="slot-entry">${item.category ? `<p class="diary-category">${escape(item.category)}</p>` : ""}${when(item.date)}
        <a class="text-link" href="diario/${item.doc.slug}.html">${escape(item.doc.title)}</a>
        <p>${escape(item.doc.summary)}</p></div>`);
    }
    if (path === "privacy.html" && privacy?.confirmed) {
      $("[data-privacy-controller]").text(privacy.controller);
      if (Number.isInteger(privacy.retentionDays) && privacy.retentionDays >= 1 && privacy.retentionDays <= 365) {
        $("[data-privacy-retention]").text(`Il NAS elimina gli invii senza consegne da gestire dopo ${privacy.retentionDays} giorni dalla ricezione. Quelli in corso o da verificare possono restare più a lungo. ${privacy.retentionNotice}`);
      }
      if (Number.isInteger(privacy.noticeRetentionDays) && privacy.noticeRetentionDays >= 1 && privacy.noticeRetentionDays <= 365) {
        $("[data-privacy-notice-days]").text(`La soglia sul NAS per gli esiti conclusi e le iscrizioni inattive è di ${privacy.noticeRetentionDays} giorni.`);
      }
    }
    if (path === "galleria.html") {
      $("[data-gallery-concepts]").append(album.filter((item) => item.kind === "concept").map((item) => item.html).join(""));
      const game = album.filter((item) => item.kind === "game");
      if (game.length) $("[data-gallery-empty]").remove();
      $("[data-gallery-game]").append(game.map((item) => item.html).join(""));
      if (diaryAlbum.length) $("[data-gallery-diary-section]").removeAttr("hidden").find("[data-gallery-diary]").html(diaryAlbum.join(""));
    }
    if (path === "mondo.html") {
      const estuary = album.find((item) => item.kind === "game" && item.estuary);
      if (estuary) {
        $("[data-gallery-estuary]").html(`<h3>Prova in gioco della foce</h3>
          <figure class="estuary-game-figure"><a href="${estuary.path}" aria-label="Apri lo screenshot della foce nel mondo di test">
            <img src="${estuary.path}" alt="${escape(estuary.alt)}" width="${estuary.record.width}" height="${estuary.record.height}" loading="lazy">
          </a><figcaption>Prova in gioco · mondo di test${estuary.caption ? " · " + escape(estuary.caption) : ""}</figcaption></figure>`);
      } else if (firstProofArticle) {
        $("[data-gallery-estuary]").html(`<div class="estuary-article-link">
          <p class="eyebrow">Dal Diario</p>
          <p>La prova in gioco della foce è raccontata nel Diario.</p>
          <a class="text-link" href="${firstProofHref}">Leggi la prima prova in gioco <span aria-hidden="true">→</span></a>
        </div>`);
      } else {
        $(".estuary-comparison").addClass("estuary-comparison-concept-only");
      }
    }
    if (path === "chi-siamo.html" && Array.isArray(people)) {
      files[path] = renderPeopleCatalog($.html(), people.filter((person) => !person.retired));
      continue;
    }
    files[path] = $.html();
  }
  const urls = [...pages, ...articlePaths].map((path) => `  <url><loc>${publicOrigin}/${path === "index.html" ? "" : path}</loc></url>`);
  files["sitemap.xml"] = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urls.join("\n") + "\n</urlset>\n";
  files["robots.txt"] = `User-agent: *\nAllow: /\nSitemap: ${publicOrigin}/sitemap.xml\n`;
  const members = Object.fromEntries(Object.entries(files).map(([path, value]) => [path, typeof value === "string" ? Buffer.from(value) : value]));
  const total = Object.values(members).reduce((size, value) => size + value.byteLength, 0);
  if (total > 80 * 1024 * 1024) throw new HttpError(413, "L’export supera 80 MB. Riduci le immagini pubblicate.");
  const archive = Buffer.from(zipSync(members, { level: 1 }));
  return { members, archive, digest: hash(archive) };
}
