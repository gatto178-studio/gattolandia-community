import { mountGallery } from "/studio/gallery.js";
import { responseData } from "/studio/response.mjs";

const get = (selector) => document.querySelector(selector);
const all = (selector) => Array.from(document.querySelectorAll(selector));
const status = get("#save-status");
const frame = get("#preview-frame");
const dialog = get("#publish-dialog");
const formFields = ["title", "slug", "summary"];
const formatted = new Intl.DateTimeFormat("it-IT", { dateStyle: "medium", timeStyle: "short" });

let identity;
let draft;
let drafts = [];
let categories = [];
let filter = "all";
let dirty = false;
let conflict = false;
let saving;
let saveTimer;
let previewTimer;
let previewRequest = 0;
let uploadType;
let insertion;
let prepared;
let retiring = false;
let expanded = false;
let previousPanes;
let galleryPanel;
let ownerPanel;
let peoplePanel, roadmapPanel, applicationsPanel;
let activeSection = "diario";
let switchingSection = false;

function announce(message, error = false) {
  status.textContent = message;
  status.toggleAttribute("data-error", error);
}

async function request(path, { method = "GET", data, file } = {}) {
  const headers = {};
  if (method !== "GET") headers["X-CSRF-Token"] = identity.csrf;
  if (file) headers["Content-Type"] = "application/octet-stream";
  if (data) headers["Content-Type"] = "application/json";
  const response = await fetch(path, {
    method, headers, body: file ?? (data ? JSON.stringify(data) : undefined),
    signal: AbortSignal.timeout(file ? 30000 : 10000),
  });
  const result = await responseData(response);
  if (!response.ok) {
    const error = new Error(result?.error || result?.message || "Richiesta non riuscita.");
    error.status = response.status;
    throw error;
  }
  return result;
}

const studio = (path, options) => request("/api/studio" + path, options);

function button(label, action) {
  const item = document.createElement("button");
  item.type = "button";
  item.className = "studio-button";
  item.textContent = label;
  item.addEventListener("click", action);
  return item;
}

function renderList() {
  const selected = document.activeElement?.dataset.draft;
  const list = get("#draft-list");
  list.replaceChildren();
  list.dataset.empty = String(drafts.length === 0);
  get("#draft-count").textContent = drafts.length + " articoli";
  for (const item of drafts) {
    if (filter === "online" && !item.live) continue;
    if (filter === "draft" && (item.status === "Online" || item.status === "Ritirato dal sito")) continue;
    if (filter === "retired" && item.status !== "Ritirato dal sito") continue;
    const li = document.createElement("li");
    const control = button(item.title || "Senza titolo", () => safe(() => open(item.id)));
    control.dataset.draft = item.id;
    if (item.id === draft?.id) control.setAttribute("aria-current", "true");
    const detail = document.createElement("small");
    const runFailure = /^RUN_FAILURE\|([a-z0-9 _;:-]{1,180})\|(https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/actions\/runs\/[1-9]\d*)$/.exec(item.note || "");
    detail.textContent = [item.status, item.live && item.status !== "Online" ? "Versione precedente online" : "",
      formatted.format(item.updated), runFailure ? "Run Pages non riuscito" : item.note].filter(Boolean).join(" · ");
    control.append(detail);
    if (runFailure) {
      const run = document.createElement("small");
      run.append(document.createTextNode(`Fase / esito: ${runFailure[1]} · `));
      const link = document.createElement("a");
      link.href = runFailure[2];
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = "Apri run GitHub";
      run.append(link);
      control.append(run);
    }
    li.append(control);
    if (identity?.role === "owner" && item.trashable && item.status === "Bozza") {
      const trash = button("Cestina bozza", () => safe(async () => {
        await flush();
        const current = await studio("/drafts/" + item.id);
        if (!await confirmAction("Cestina articolo", "Rimuove “" + (item.title || "Senza titolo") +
          "” e le sue revisioni dalla bozza. I file media non vengono cancellati.")) return;
        const selected = draft?.id === item.id;
        await studio("/drafts/" + item.id + "/trash", {
          method: "POST", data: { version: current.version, confirm: true },
        });
        if (selected) {
          draft = undefined;
          dirty = false;
          get("#draft-fields").hidden = true;
          get("#editor-empty").hidden = false;
          get("#prepare").disabled = true;
          if (paneQuery.matches) showPane("library");
        }
        announce("Bozza cestinata. I file media restano conservati.");
        await reloadList();
      }));
      trash.classList.add("danger-action");
      trash.setAttribute("aria-label", "Cestina articolo " + (item.title || "senza titolo"));
      li.append(trash);
    }
    list.append(li);
  }
  if (!list.children.length) {
    const item = document.createElement("li");
    item.textContent = "Nessun articolo in questo elenco.";
    list.append(item);
  }
  if (selected) Array.from(list.querySelectorAll("[data-draft]")).find((item) => item.dataset.draft === selected)?.focus({ preventScroll: true });
}

function syncRetireAction() {
  const control = get("#retire-article");
  const current = draft && drafts.find((item) => item.id === draft.id);
  control.hidden = identity?.role !== "owner" || !identity.publishing || !current?.live || current.status === "In pubblicazione";
  control.disabled = retiring;
}

function confirmAction(title, message) {
  const prompt = get("#action-confirm");
  get("#action-confirm-title").textContent = title;
  get("#action-confirm-message").textContent = message;
  return new Promise((resolve) => {
    const accept = get("#action-accept");
    const cancel = get("#action-cancel");
    const done = () => resolve(prompt.returnValue === "confirm");
    prompt.addEventListener("close", done, { once: true });
    accept.onclick = () => prompt.close("confirm");
    cancel.onclick = () => prompt.close("cancel");
    prompt.returnValue = "";
    prompt.showModal();
    cancel.focus();
  });
}

async function selectSection(name, { pushHistory = false } = {}) {
  if (!["diario", "galleria", "annunci", "persone", "roadmap", "applications"].includes(name) ||
      (["annunci", "persone", "roadmap", "applications"].includes(name) && identity?.role !== "owner")) name = "diario";
  if (name === activeSection) {
    if (location.hash !== "#" + name) window.history.replaceState(null, "", "#" + name);
    return;
  }
  if (switchingSection) return;
  switchingSection = true;
  try {
    if (activeSection === "diario") await flush();
    else {
      const panel = activeSection === "roadmap" ? roadmapPanel : activeSection === "galleria" ? galleryPanel : activeSection === "persone" ? peoplePanel : activeSection === "applications" ? applicationsPanel : ownerPanel;
      if (panel?.beforeLeave && !await panel.beforeLeave()) {
        const current = new URL(location.href);
        current.hash = activeSection;
        window.history.replaceState(null, "", current);
        return;
      }
    }
    if (activeSection === "annunci") ownerPanel?.onLeave?.();
    if (activeSection === "persone") peoplePanel?.onLeave?.();
    activeSection = name;
    document.querySelectorAll("[data-studio-section]").forEach((section) => { section.hidden = section.dataset.studioSection !== name; });
    document.querySelectorAll("[data-studio-link]").forEach((link) => {
      if (link.dataset.studioLink === name) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
    if (pushHistory) window.history.pushState(null, "", "#" + name);
    const panel = name === "roadmap" ? roadmapPanel : name === "galleria" ? galleryPanel : name === "annunci" ? ownerPanel : name === "persone" ? peoplePanel : name === "applications" ? applicationsPanel : null;
    await panel?.onEnter?.();
    if (name !== "diario") get("#section-" + name).querySelector("h1").focus({ preventScroll: true });
  } catch (error) {
    announce(error.message, true);
  } finally { switchingSection = false; }
}

async function reloadList() {
  const updated = await studio("/drafts");
  if (JSON.stringify(updated) !== JSON.stringify(drafts)) {
    drafts = updated;
    get("#local-site").hidden = !identity.local || !drafts.some((item) => item.live);
    renderList();
  }
  syncRetireAction();
}

function renderSlots() {
  const container = get("#slots");
  container.replaceChildren();
  if (!draft) return;
  const current = new Set(draft.doc.slots);
  const known = new Set(identity.slots.map(({ key }) => key));
  for (const key of current) {
    if (known.has(key)) continue;
    const label = document.createElement("label");
    label.className = "removed-slot";
    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    toggle.checked = true;
    toggle.addEventListener("change", () => {
      draft.doc.slots = draft.doc.slots.filter((slot) => slot !== key);
      renderSlots();
      changed();
    });
    label.append(toggle, " Slot cambiato o rimosso (" + key.split("@")[0] + "). Deseleziona per correggere.");
    container.append(label);
  }
  for (const slot of identity.slots) {
    const label = document.createElement("label");
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = current.has(slot.key);
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) draft.doc.slots.push(slot.key);
      else draft.doc.slots = draft.doc.slots.filter((key) => key !== slot.key);
      changed();
    });
    label.append(checkbox, " " + slot.label);
    container.append(label);
  }
}

function imageFields(image) {
  const content = get("#image-fields").content.cloneNode(true);
  content.querySelector("img").src = "/api/studio/media/" + image.id;
  const sizeLabel = content.querySelector("[data-custom-size]");
  const unitLabel = content.querySelector("[data-custom-unit]");
  const size = sizeLabel.querySelector("input");
  const unit = unitLabel.querySelector("select");
  function syncSize() {
    sizeLabel.hidden = unitLabel.hidden = image.width !== "custom";
    unit.value = image.unit ?? "%";
    size.max = unit.value === "%" ? "100" : "1200";
    size.value = image.size ?? 100;
  }
  syncSize();
  size.addEventListener("input", () => {
    if (!size.value || !size.validity.valid) return;
    image.size = size.valueAsNumber;
    changed();
  });
  size.addEventListener("blur", () => {
    if (!size.value || !size.validity.valid) {
      announce(`Usa una misura intera tra 1 e ${size.max} ${unit.value}. Resta valida la misura precedente.`, true);
      syncSize();
    }
  });
  unit.addEventListener("change", () => {
    image.unit = unit.value;
    image.size = Math.min(image.size, unit.value === "%" ? 100 : 1200);
    syncSize();
    changed();
  });
  for (const control of content.querySelectorAll("[data-img-field]")) {
    const field = control.dataset.imgField;
    if (field === "inGallery") {
      control.checked = image.inGallery === true;
      control.addEventListener("change", () => {
        image.inGallery = control.checked;
        changed();
      });
      continue;
    }
    control.value = image[field] ?? "";
    control.addEventListener("input", () => {
      image[field] = control.value;
      if (field === "width") {
        if (image.width === "custom") {
          image.size ??= 100;
          image.unit ??= "%";
        }
        syncSize();
      }
      changed();
    });
  }
  return content;
}

const formats = {
  heading: ["\n## ", "\n", "Titolo della sezione"],
  bold: ["**", "**", "testo"],
  italic: ["*", "*", "testo"],
  link: ["[", "](https://)", "testo del link"],
  list: ["\n- ", "\n", "voce"],
  ordered: ["\n1. ", "\n", "voce"],
};

function markdownFields(section, index) {
  const content = get("#markdown-fields").content.cloneNode(true);
  const textarea = content.querySelector("textarea");
  textarea.setAttribute("aria-label", "Testo Markdown, sezione " + (index + 1));
  textarea.value = section.body;
  textarea.addEventListener("input", () => {
    section.body = textarea.value;
    changed();
  });
  for (const control of content.querySelectorAll("[data-format]")) {
    control.addEventListener("click", () => {
      const [before, after, placeholder] = formats[control.dataset.format];
      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;
      const selection = textarea.value.slice(start, end) || placeholder;
      if (textarea.value.length - (end - start) + before.length + selection.length + after.length > textarea.maxLength) return;
      textarea.setRangeText(before + selection + after, start, end, "end");
      textarea.focus();
      textarea.setSelectionRange(start + before.length, start + before.length + selection.length);
      section.body = textarea.value;
      changed();
    });
  }
  content.querySelector("[data-insert-image]").addEventListener("click", () => {
    if (draft.doc.sections.length > 30) return announce("Servono due sezioni libere per inserire l’immagine qui.", true);
    insertion = { section, at: textarea.selectionStart };
    uploadType = "insertion";
    get("#media-file").click();
  });
  return content;
}

function renderCover() {
  const container = get("#cover-fields");
  container.replaceChildren();
  if (draft.doc.cover) {
    const remove = button("Rimuovi copertina", () => {
      draft.doc.cover = null;
      renderCover();
      get('[data-upload="cover"]').focus();
      changed();
    });
    container.append(imageFields(draft.doc.cover), remove);
  }
}

function move(from, to) {
  const sections = draft.doc.sections;
  sections.splice(to, 0, sections.splice(from, 1)[0]);
  renderSections();
  get("#sections").children[to].querySelector(".section-topbar button:not(:disabled)").focus();
  changed();
}

function renderSections() {
  const container = get("#sections");
  container.replaceChildren();
  const sections = draft.doc.sections;
  sections.forEach((section, index) => {
    const block = document.createElement("section");
    block.className = "editor-section";
    const bar = document.createElement("div");
    bar.className = "studio-controls section-topbar";
    const label = document.createElement("p");
    label.textContent = `${index + 1} · ${section.type === "markdown" ? "Markdown" : "Immagine"}`;
    const controls = document.createElement("div");
    controls.className = "studio-controls";
    const up = button("↑", () => move(index, index - 1));
    up.setAttribute("aria-label", "Sposta su sezione " + (index + 1));
    up.disabled = index === 0;
    const down = button("↓", () => move(index, index + 1));
    down.setAttribute("aria-label", "Sposta giù sezione " + (index + 1));
    down.disabled = index === sections.length - 1;
    const remove = button("Rimuovi", () => {
      sections.splice(index, 1);
      renderSections();
      (container.children[index]?.querySelector(".section-topbar button:not(:disabled)") || get("#add-markdown")).focus();
      changed();
    });
    remove.setAttribute("aria-label", "Rimuovi sezione " + (index + 1));
    controls.append(up, down, remove);
    bar.append(label, controls);
    block.append(bar, section.type === "markdown" ? markdownFields(section, index) : imageFields(section));
    container.append(block);
  });
}

async function renderPreview() {
  if (!draft) return;
  const id = ++previewRequest;
  try {
    const result = await studio("/preview", { method: "POST", data: structuredClone(draft.doc) });
    if (id !== previewRequest) return;
    frame.srcdoc = result.html;
    frame.hidden = false;
  } catch (error) {
    if (id === previewRequest) announce("Anteprima non disponibile. " + error.message, true);
  }
}

async function loadVersions() {
  if (!draft) return;
  const current = draft.id;
  const versions = await studio(`/drafts/${current}/versions`);
  if (current !== draft.id) return;
  const list = get("#revisions");
  list.replaceChildren();
  for (const row of versions) {
    const li = document.createElement("li");
    li.append(`Revisione ${row.version} · ${formatted.format(row.created)}`, button("Ripristina come copia", () => safe(async () => {
      await flush();
      const restored = await studio(`/drafts/${current}/versions/${row.version}/restore`, { method: "POST" });
      useDraft(restored);
      await reloadList();
      get("#title").focus();
      announce("Revisione ripristinata in una nuova bozza.");
    })));
    list.append(li);
  }
}

function useDraft(value) {
  draft = value;
  dirty = false;
  conflict = false;
  clearTimeout(saveTimer);
  get("#conflict").hidden = true;
  get("#editor-empty").hidden = true;
  get("#draft-fields").hidden = false;
  for (const field of formFields) get("#" + field).value = draft.doc[field];
  get("#author-label").textContent = draft.doc.author ? "Firma: " + draft.doc.author : "Firma pubblica da approvare.";
  const selector = get("#author");
  get("#author-control").hidden = identity.role !== "owner";
  selector.replaceChildren(new Option("Scegli una firma", ""));
  for (const author of new Set([...identity.authors, draft.doc.author].filter(Boolean))) selector.add(new Option(author, author));
  selector.value = draft.doc.author || "";
  renderCategorySelect();
  get("#category-manager").hidden = identity.role !== "owner";
  get("#prepare").disabled = false;
  renderSlots();
  renderCover();
  renderSections();
  renderList();
  renderPreview();
  syncRetireAction();
  if (get("#revision-panel").open) safe(loadVersions);
  announce("Bozza salvata · revisione " + draft.version);
}

function renderCategorySelect() {
  const selector = get("#category-id");
  if (!selector) return;
  const selected = draft?.doc.categoryId || "";
  selector.replaceChildren(new Option("Nessuna categoria", ""));
  for (const category of categories) {
    if (!category.archived) selector.add(new Option(category.name, category.id));
  }
  const archived = categories.find((item) => item.id === selected && item.archived);
  if (archived) {
    const option = new Option(archived.name + " · archiviata", archived.id);
    option.disabled = true;
    selector.add(option);
  }
  selector.value = selected;
}

async function reloadCategories() {
  categories = await studio("/categories");
  renderCategorySelect();
  renderCategoryManager();
}

function renderCategoryManager() {
  const list = get("#category-list");
  if (!list) return;
  list.replaceChildren();
  for (const category of categories) {
    const row = document.createElement("li");
    const name = document.createElement("input");
    name.type = "text";
    name.maxLength = 40;
    name.value = category.name;
    name.setAttribute("aria-label", "Nome categoria " + category.name);
    const state = document.createElement("span");
    state.textContent = category.archived ? "Archiviata" : "Attiva";
    const rename = button("Rinomina", () => safe(async () => {
      const updated = await studio("/categories/" + encodeURIComponent(category.id), {
        method: "PUT", data: { version: category.version, name: name.value },
      });
      categories = updated;
      renderCategorySelect();
      renderCategoryManager();
      get("#category-status").textContent = "Nome categoria aggiornato. Nessun articolo è stato pubblicato.";
    }));
    const archive = button(category.archived ? "Riattiva" : "Archivia", () => safe(async () => {
      if (!category.archived && !await confirmAction("Archivia categoria", `“${category.name}” non sarà più disponibile per nuove scelte. Gli articoli già assegnati conserveranno l’etichetta.`)) return;
      const updated = await studio("/categories/" + encodeURIComponent(category.id), {
        method: "PUT", data: { version: category.version, archived: !category.archived },
      });
      categories = updated;
      renderCategorySelect();
      renderCategoryManager();
      get("#category-status").textContent = category.archived ? "Categoria riattivata." : "Categoria archiviata. Gli articoli non sono stati modificati.";
    }));
    row.append(name, state, rename, archive);
    list.append(row);
  }
}

async function persist() {
  if (saving || !dirty || conflict) return saving;
  const target = draft;
  const copy = structuredClone(target.doc);
  dirty = false;
  announce("Salvataggio…");
  saving = studio("/drafts/" + target.id, { method: "PUT", data: { version: target.version, doc: copy } })
    .then((saved) => {
      target.version = saved.version;
      announce("Bozza salvata · revisione " + saved.version);
      if (get("#revision-panel").open) safe(loadVersions);
      safe(reloadList);
    }).catch((error) => {
      dirty = true;
      conflict = error.status === 409;
      get("#conflict").hidden = !conflict;
      announce("Bozza non salvata. " + error.message, true);
      throw error;
    }).finally(() => { saving = undefined; });
  return saving;
}

async function flush() {
  clearTimeout(saveTimer);
  if (saving) await saving;
  if (conflict) throw new Error("Risolvi il conflitto prima di cambiare articolo.");
  while (dirty) await persist();
}

function changed() {
  dirty = true;
  if (!conflict) {
    announce("Modifiche da salvare…");
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => safe(flush), 580);
  }
  clearTimeout(previewTimer);
  previewTimer = setTimeout(renderPreview, 300);
}

function safe(action) {
  return Promise.resolve().then(action).catch((error) => announce(error.message, true));
}

async function open(id) {
  if (id === draft?.id) return;
  await flush();
  useDraft(await studio("/drafts/" + id));
  if (paneQuery.matches) showPane("editor");
}

function togglePane(control, visible) {
  get("#" + control.dataset.pane).hidden = !visible;
  control.setAttribute("aria-expanded", String(visible));
}

const paneQuery = window.matchMedia("(max-width: 52rem)");
function showPane(name) {
  if (expanded) setExpanded(false);
  all("[data-pane]").forEach((control) => togglePane(control, control.dataset.pane === name));
}
function syncPaneLayout() {
  if (expanded) setExpanded(false);
  if (paneQuery.matches) showPane(drafts.length ? (draft ? "editor" : "library") : "editor");
  else all("[data-pane]").forEach((control) => togglePane(control, true));
}

function setExpanded(next) {
  const panes = all("[data-pane]");
  expanded = next;
  if (next) {
    previousPanes = panes.map((pane) => pane.getAttribute("aria-expanded") === "true");
    panes.forEach((pane) => togglePane(pane, pane.dataset.pane === "preview-panel"));
  } else {
    panes.forEach((pane, index) => togglePane(pane, previousPanes[index]));
  }
  get("#expand-preview").setAttribute("aria-pressed", String(next));
  get("#expand-preview").textContent = next ? "Comprimi" : "Espandi";
}

async function preparePublish() {
  await flush();
  await renderPreview();
  const galleryList = get("#publish-gallery-list");
  galleryList.replaceChildren();
  const selectedImages = [draft.doc.cover, ...draft.doc.sections.filter((section) => section.type === "image")].filter(Boolean);
  for (const [index, image] of selectedImages.entries()) {
    const item = document.createElement("li");
    item.textContent = `${index === 0 && draft.doc.cover === image ? "Copertina" : "Immagine interna"}: ${image.caption || image.alt || "Immagine senza descrizione"} · ${image.inGallery === true ? "Mostra in Galleria" : "Esclusa dalla Galleria"}`;
    galleryList.append(item);
  }
  if (!selectedImages.length) galleryList.append(document.createElement("li")).textContent = "Questo articolo non contiene immagini.";
  prepared = await studio(`/drafts/${draft.id}/prepare`, { method: "POST" });
  identity.slots = prepared.slots;
  renderSlots();
  get("#publish-note").textContent = prepared.errors.join(" ") ||
    (identity.local ? "Il deploy sarà simulato localmente." : "Il Diario passa online dopo la conferma del runner.");
  get("#accept-publish").checked = false;
  get("#accept-publish").disabled = prepared.errors.length > 0;
  get("#confirm-publish").disabled = true;
  dialog.showModal();
}

async function publish() {
  const confirm = get("#confirm-publish");
  confirm.disabled = true;
  try {
    await studio(`/drafts/${draft.id}/publish`, {
      method: "POST",
      data: { confirm: get("#accept-publish").checked, token: prepared.token, version: prepared.version },
    });
    dialog.close();
    announce("In pubblicazione. Attendo la conferma del runner.");
    await reloadList();
  } catch (error) {
    get("#publish-note").textContent = error.message;
    get("#accept-publish").checked = false;
  }
}

async function retireArticle() {
  if (!draft || retiring) return;
  retiring = true;
  syncRetireAction();
  try {
    const prepared = await studio(`/drafts/${draft.id}/retire/prepare`, { method: "POST" });
    const confirmed = window.confirm(`Ritirare dal sito “${prepared.title}”?\n\n${prepared.url}\n\nLa pagina non sarà più pubblica. La bozza e le revisioni restano in Studio.`);
    if (!confirmed) return;
    const result = await studio(`/drafts/${draft.id}/retire`, { method: "POST",
      data: { confirm: true, token: prepared.token, release: prepared.release, nonce: prepared.nonce } });
    announce(result.simulated ? "Ritiro in pubblicazione (simulazione)." : "Ritiro in pubblicazione. Attendo la conferma del runner.");
    await reloadList();
    if (paneQuery.matches) showPane("library");
  } finally {
    retiring = false;
    syncRetireAction();
  }
}

async function initialize() {
  identity = await studio("/session");
  get("#identity").textContent = (identity.local ? "Simulazione · " : "Discord · ") + (identity.role === "owner" ? "Owner" : "Editor");
  get("#prepare").hidden = identity.role !== "owner" || !identity.publishing;
  get("#prepare").disabled = !draft;
  get("#category-manager").hidden = identity.role !== "owner";
  await reloadCategories();
  galleryPanel = mountGallery({ studio, identity, confirmAction });
  announce("Sessione attiva.");
  if (identity.role === "owner") {
    const { mountOwnerPanels } = await import("/studio/owner.js");
    ownerPanel = mountOwnerPanels({ studio, safe, confirmAction, onAccess: async () => { identity.authors = (await studio("/session")).authors; } });
    const { mountPeople } = await import("/studio/people.js");
    peoplePanel = mountPeople({ studio, identity, safe, confirmAction });
    get("#people-open").hidden = false;
    const { mountRoadmap } = await import("/studio/roadmap.js");
    roadmapPanel = mountRoadmap({ studio, identity, confirmAction });
    get("#roadmap-open").hidden = false;
    const { mountApplications } = await import("/studio/applications.js");
    applicationsPanel = mountApplications({ studio, confirmAction });
    get("#applications-open").hidden = false;
  }
  await reloadList();
  renderList();
  syncPaneLayout();
  paneQuery.addEventListener("change", syncPaneLayout);
  const initial = location.hash.slice(1);
  if (initial && initial !== "diario") await selectSection(initial);
  document.querySelectorAll("[data-studio-link]").forEach((link) => link.addEventListener("click", async (event) => {
    event.preventDefault();
    await selectSection(link.dataset.studioLink, { pushHistory: true });
  }));
  window.addEventListener("popstate", () => selectSection(location.hash.slice(1) || "diario"));
  window.addEventListener("hashchange", () => {
    const name = location.hash.slice(1) || "diario";
    if (name !== activeSection) selectSection(name);
  });
  setInterval(() => { reloadList().catch(() => {}); }, 2500);
}

get("#new-draft").addEventListener("click", () => safe(async () => {
  await flush();
  useDraft(await studio("/drafts", { method: "POST" }));
  await reloadList();
  if (paneQuery.matches) showPane("editor");
  get("#title").focus();
}));
get("#category-id").addEventListener("change", () => {
  if (!draft) return;
  draft.doc.categoryId = get("#category-id").value || null;
  changed();
});
get("#category-create-form").addEventListener("submit", (event) => {
  event.preventDefault();
  safe(async () => {
    const result = await studio("/categories", { method: "POST", data: { name: get("#category-new-name").value } });
    categories = result;
    get("#category-new-name").value = "";
    renderCategorySelect();
    renderCategoryManager();
    get("#category-status").textContent = "Categoria creata. Nessun articolo è stato pubblicato.";
  });
});
for (const field of formFields) get("#" + field).addEventListener("input", (event) => {
  draft.doc[field] = event.target.value;
  changed();
});
for (const item of all("[data-filter]")) item.addEventListener("click", () => safe(async () => {
  await flush();
  filter = item.dataset.filter;
  all("[data-filter]").forEach((control) => control.setAttribute("aria-pressed", String(control === item)));
  renderList();
}));
for (const control of all("[data-pane]")) control.addEventListener("click", () => {
  if (paneQuery.matches) {
    showPane(control.dataset.pane);
    return;
  }
  const wasVisible = control.getAttribute("aria-expanded") === "true";
  if (expanded) setExpanded(false);
  const openCount = all('[data-pane][aria-expanded="true"]').length;
  if (!wasVisible || openCount > 1) togglePane(control, !wasVisible);
});
for (const control of all("[data-device]")) control.addEventListener("click", () => {
  frame.classList.toggle("mobile", control.dataset.device === "mobile");
  all("[data-device]").forEach((item) => item.setAttribute("aria-pressed", String(item === control)));
});
get("#expand-preview").addEventListener("click", () => setExpanded(!expanded));
get("#add-markdown").addEventListener("click", () => {
  if (draft.doc.sections.length >= 32) return announce("La bozza ha raggiunto il limite di 32 sezioni.", true);
  draft.doc.sections.push({ type: "markdown", body: "" });
  renderSections();
  get("#sections").lastElementChild.querySelector("textarea").focus();
  changed();
});
for (const control of all("[data-upload]")) control.addEventListener("click", () => {
  if (control.dataset.upload === "image" && draft.doc.sections.length >= 32) return announce("La bozza ha raggiunto il limite di 32 sezioni.", true);
  uploadType = control.dataset.upload;
  insertion = undefined;
  get("#media-file").click();
});
get("#media-file").addEventListener("change", (event) => safe(async () => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  const target = draft;
  const kind = uploadType;
  const position = insertion;
  insertion = undefined;
  announce("Caricamento immagine…");
  const { id } = await studio("/media", { method: "POST", file });
  if (target !== draft) return announce("L’articolo è cambiato durante il caricamento. Seleziona di nuovo l’immagine.", true);
  const image = { id, alt: "", caption: "", width: "full", align: "center", inGallery: kind === "cover" };
  if (kind === "cover") {
    draft.doc.cover = image;
    renderCover();
    get('#cover-fields [data-img-field="alt"]').focus();
  } else {
    const index = kind === "insertion" ? draft.doc.sections.indexOf(position.section) : -1;
    const block = { type: "image", ...image };
    if (index >= 0) {
      const body = position.section.body;
      const before = body.slice(0, position.at);
      const after = body.slice(position.at);
      draft.doc.sections.splice(index, 1, { type: "markdown", body: before }, block, { type: "markdown", body: after });
    } else draft.doc.sections.push(block);
    renderSections();
    get("#sections").children[draft.doc.sections.indexOf(block)].querySelector('[data-img-field="alt"]').focus();
  }
  changed();
}));
get("#revision-panel").addEventListener("toggle", () => { if (get("#revision-panel").open) safe(loadVersions); });
get("#save-copy").addEventListener("click", () => safe(async () => {
  const previous = structuredClone(draft.doc);
  previous.slug = "";
  Reflect.deleteProperty(previous, "author");
  const copy = await studio("/drafts", { method: "POST" });
  const saved = await studio("/drafts/" + copy.id, { method: "PUT", data: { version: copy.version, doc: previous } });
  useDraft(saved);
  await reloadList();
  get("#title").focus();
}));
get("#load-remote").addEventListener("click", () => safe(async () => {
  if (window.confirm("Sostituire le modifiche locali con l’ultima revisione salvata?")) {
    useDraft(await studio("/drafts/" + draft.id));
  }
}));
get("#author").addEventListener("change", (event) => {
  if (!event.target.value) { event.target.value = draft.doc.author || ""; return; }
  draft.doc.author = event.target.value;
  get("#author-label").textContent = "Firma: " + draft.doc.author;
  changed();
});
get("#prepare").addEventListener("click", () => safe(preparePublish));
get("#retire-article").addEventListener("click", () => safe(retireArticle));
get("#cancel-publish").addEventListener("click", () => dialog.close());
get("#accept-publish").addEventListener("change", (event) => { get("#confirm-publish").disabled = !event.target.checked; });
get("#confirm-publish").addEventListener("click", () => safe(publish));
get("#logout").addEventListener("click", () => safe(async () => {
  await flush();
  if (activeSection === "roadmap" && !await roadmapPanel.beforeLeave()) return;
  await request("/auth/logout", { method: "POST" });
  location.assign("/login");
}));
window.addEventListener("beforeunload", (event) => {
  if (dirty || saving) event.preventDefault();
});

safe(initialize);
