import { responseData } from "/studio/response.mjs";

const icons = Object.freeze({
  discord: { label: "Discord", symbol: "social-discord", viewBox: "0 0 64 48" },
  twitch: { label: "Twitch", symbol: "social-twitch", viewBox: "0 0 24 24" },
  github: { label: "GitHub", symbol: "social-github", viewBox: "0 0 98 96" },
  youtube: { label: "YouTube", symbol: "social-youtube", viewBox: "0 0 24 24" },
  instagram: { label: "Instagram", symbol: "social-instagram", viewBox: "0 0 24 24" },
  tiktok: { label: "TikTok", symbol: "social-tiktok", viewBox: "0 0 24 24" },
  x: { label: "X", symbol: "social-x", viewBox: "0 0 24 24" },
  link: { label: "Sito web", symbol: "social-link", viewBox: "0 0 24 24", outline: true },
});

export function mountPeople({ studio, identity, safe, confirmAction }) {
  const get = (selector) => document.querySelector(selector);
  const list = get("#people-list");
  const status = get("#people-status");
  const review = get("#people-review");
  const frame = get("#people-preview-frame");
  const approved = get("#people-approved");
  const publish = get("#people-publish");
  let version = 0;
  let items = [];
  let clean = "";
  let dirty = false;
  let loading = false;
  let busy = false;
  let prepared;

  function announce(message, error = false) {
    status.textContent = message;
    status.toggleAttribute("data-error", error);
  }

  async function request(path, { method = "GET", data, file } = {}) {
    const headers = {};
    if (method !== "GET") headers["X-CSRF-Token"] = identity.csrf;
    if (data) headers["Content-Type"] = "application/json";
    if (file) headers["Content-Type"] = "application/octet-stream";
    const response = await fetch(path, { method, headers,
      body: file ?? (data ? JSON.stringify(data) : undefined), signal: AbortSignal.timeout(file ? 30000 : 10000) });
    const result = await responseData(response);
    if (!response.ok) throw new Error(result?.error || result?.message || "Richiesta non riuscita.");
    return result;
  }

  function dirtyState(message = "Modifiche non salvate.") {
    dirty = JSON.stringify(items) !== clean;
    get("#people-save").disabled = busy || !dirty;
    if (dirty) announce(message);
  }

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function field(labelText, control, className = "") {
    const label = element("label", className);
    label.append(document.createTextNode(labelText), control);
    return label;
  }

  function button(text, action, className = "studio-button", ariaLabel = "") {
    const control = element("button", className, text);
    control.type = "button";
    if (ariaLabel) control.setAttribute("aria-label", ariaLabel);
    control.addEventListener("click", action);
    return control;
  }

  function mediaUrl(image) {
    if (!image) return "";
    if (image.type === "media") return `/api/studio/people/media/${encodeURIComponent(image.id)}`;
    return `/api/studio/people/preview-asset?path=${encodeURIComponent(image.src)}`;
  }

  function socialEditor(person, index) {
    const row = element("fieldset", "people-social-row");
    const title = element("legend", "", `Collegamento ${index + 1}`);
    const icon = document.createElement("select");
    icon.setAttribute("aria-label", `Icona del collegamento ${index + 1}`);
    for (const [value, spec] of Object.entries(icons)) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = spec.label;
      icon.append(option);
    }
    const iconChoice = element("span", "people-social-select");
    const iconPreview = element("span", "people-social-mark");
    iconPreview.setAttribute("aria-hidden", "true");
    iconChoice.append(icon, iconPreview);
    const label = document.createElement("input");
    label.type = "text";
    label.maxLength = 48;
    label.autocomplete = "off";
    label.placeholder = "Testo visibile facoltativo";
    label.setAttribute("aria-label", `Testo visibile del collegamento ${index + 1}`);
    const url = document.createElement("input");
    url.type = "url";
    url.inputMode = "url";
    url.autocomplete = "url";
    url.placeholder = "https://…";
    url.required = true;
    url.setAttribute("aria-label", `URL HTTPS del collegamento ${index + 1}`);
    icon.value = person.socials[index].icon;
    label.value = person.socials[index].label;
    url.value = person.socials[index].url;
    function renderIconPreview() {
      const spec = icons[icon.value];
      iconPreview.replaceChildren();
      if (!spec.symbol) {
        iconPreview.textContent = spec.label;
        return;
      }
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", spec.viewBox);
      svg.setAttribute("class", `profile-social-icon${icon.value === "discord" ? " profile-social-icon--discord" : ""}${spec.outline ? " profile-social-icon--link" : ""}`);
      const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
      use.setAttribute("href", `/assets/icons.svg#${spec.symbol}`);
      svg.append(use);
      iconPreview.append(svg);
    }
    renderIconPreview();
    for (const [control, key] of [[icon, "icon"], [label, "label"], [url, "url"]]) {
      control.addEventListener("input", () => { person.socials[index][key] = control.value; dirtyState(); });
      control.addEventListener("change", () => { person.socials[index][key] = control.value; dirtyState(); });
    }
    icon.addEventListener("change", renderIconPreview);
    const remove = button("Rimuovi", () => {
      person.socials.splice(index, 1);
      dirtyState();
      render();
    }, "studio-button danger-action", `Rimuovi collegamento ${index + 1} da ${person.name || "profilo"}`);
    row.append(title, field("Icona", iconChoice, "people-social-icon-choice"), field("Testo visibile", label), field("URL HTTPS", url), remove);
    return row;
  }

  function profileCard(person, index) {
    const card = element("li", "people-card");
    const heading = element("div", "people-card-heading");
    const title = element("h2", "", person.name || "Nuovo profilo");
    const state = element("span", "people-state", person.status || (person.retired ? "Ritirato in bozza" : "Bozza"));
    const order = element("div", "studio-controls people-order");
    order.append(
      button("↑", () => move(index, -1), "studio-button", `Sposta ${person.name || "profilo"} prima`),
      button("↓", () => move(index, 1), "studio-button", `Sposta ${person.name || "profilo"} dopo`),
    );
    order.children[0].disabled = index === 0 || busy;
    order.children[1].disabled = index === items.length - 1 || busy;
    heading.append(title, state, order);

    const fields = element("div", "people-fields");
    const name = document.createElement("input"); name.maxLength = 72; name.autocomplete = "nickname"; name.value = person.name;
    const role = document.createElement("input"); role.maxLength = 80; role.value = person.role;
    const description = document.createElement("textarea"); description.maxLength = 1400; description.rows = 4; description.value = person.description;
    const age = document.createElement("input"); age.type = "number"; age.min = "1"; age.max = "120"; age.step = "1"; age.value = person.age ?? "";
    const ageVisible = document.createElement("input"); ageVisible.type = "checkbox"; ageVisible.checked = person.ageVisible;
    name.addEventListener("input", () => { person.name = name.value; title.textContent = name.value || "Nuovo profilo"; dirtyState(); });
    role.addEventListener("input", () => { person.role = role.value; dirtyState(); });
    description.addEventListener("input", () => { person.description = description.value; dirtyState(); });
    age.addEventListener("input", () => { person.age = age.value === "" ? null : age.valueAsNumber; if (!age.value) ageVisible.checked = false; person.ageVisible = ageVisible.checked; dirtyState(); });
    ageVisible.addEventListener("change", () => { person.ageVisible = ageVisible.checked; dirtyState(); });

    const photo = element("div", "people-photo");
    if (person.image) {
      const image = document.createElement("img");
      image.src = mediaUrl(person.image);
      image.alt = person.image.alt || "Anteprima immagine profilo";
      photo.append(image);
    } else photo.append(element("p", "people-photo-empty", "Nessuna immagine selezionata."));
    const file = document.createElement("input"); file.type = "file"; file.accept = "image/jpeg,image/png,image/webp";
    const alt = document.createElement("input"); alt.maxLength = 180; alt.value = person.image?.alt || ""; alt.required = Boolean(person.image);
    file.addEventListener("change", () => safe(async () => {
      if (!file.files?.[0]) return;
      const uploaded = await request("/api/studio/people/media", { method: "POST", file: await file.files[0].arrayBuffer() });
      person.image = { type: "media", id: uploaded.id, alt: alt.value.trim() || `Immagine del profilo ${person.name || ""}`.trim() };
      alt.value = person.image.alt;
      file.value = "";
      dirtyState("Immagine caricata in area riservata. Salva la bozza per collegarla al profilo.");
      render();
      announce("Immagine caricata. Salva la bozza per collegarla al profilo.");
    }));
    alt.addEventListener("input", () => { if (person.image) person.image.alt = alt.value; dirtyState(); });
    fields.append(field("Nome pubblico o nickname", name), field("Ruolo", role), field("Descrizione", description, "people-description"),
      field("Età facoltativa (solo numero)", age), field("Mostra l’età sul sito", ageVisible, "people-age-toggle"),
      field("Immagine profilo (JPEG, PNG o WebP)", file), field("Testo alternativo", alt));

    const socials = element("div", "people-socials");
    socials.append(element("h3", "", "Link social"));
    person.socials.forEach((_, socialIndex) => socials.append(socialEditor(person, socialIndex)));
    const addSocial = button("Aggiungi link", () => {
      if (person.socials.length >= 8) return announce("Sono ammessi al massimo 8 link per profilo.", true);
      person.socials.push({ icon: "link", label: "", url: "" });
      dirtyState(); render();
      card.querySelectorAll(".people-social-row input[type=url]").item(person.socials.length - 1)?.focus();
    });
    addSocial.disabled = person.socials.length >= 8 || busy;
    socials.append(addSocial);

    const actions = element("div", "studio-controls people-card-actions");
    if (person.online || person.retired) {
      const retire = button(person.retired ? "Ripristina bozza" : "Ritira dal sito", () => safe(async () => {
        if (!person.retired) {
        const ok = await confirmAction("Ritira dal sito", `Ritirare “${person.name || "Profilo senza nome"}” nella prossima pubblicazione? La bozza resta in Studio.`);
        if (!ok) return;
        }
        person.retired = !person.retired;
        dirtyState(person.retired ? "Ritiro in bozza. Pubblica Persone per rimuovere la scheda dal sito." : "Profilo ripristinato nella bozza.");
        render();
      }), person.retired ? "studio-button" : "studio-button danger-action");
      retire.disabled = busy;
      actions.append(retire);
    }
    card.append(heading, fields, socials, actions);
    return card;
  }

  function render() {
    list.replaceChildren(...items.map(profileCard));
    get("#people-add").disabled = busy || items.length >= 50;
  }

  function move(index, delta) {
    const to = index + delta;
    if (to < 0 || to >= items.length || busy) return;
    items.splice(to, 0, items.splice(index, 1)[0]);
    dirtyState("Ordine modificato. Salva la bozza per conservarlo.");
    render();
    list.children[to]?.querySelectorAll(".people-order button")[delta < 0 ? 0 : 1]?.focus();
  }

  async function load() {
    if (dirty && !await confirmAction("Modifiche non salvate", "Ricaricare Persone e scartare le modifiche locali?")) return;
    const state = await studio("/people");
    version = state.version;
    items = state.items;
    clean = JSON.stringify(items);
    dirty = false;
    review.hidden = true;
    get("#people-save").disabled = true;
    const current = state.latest?.status ? `Ultimo rilascio Persone: ${state.latest.status}.` : "La scheda del fondatore è mantenuta dal modello esistente.";
    announce(current);
    render();
  }

  async function save() {
    if (!dirty) return;
    busy = true;
    get("#people-save").disabled = true;
    render();
    try {
      const state = await studio("/people", { method: "PUT", data: { version, items } });
      version = state.version;
      items = state.items;
      clean = JSON.stringify(items);
      dirty = false;
      review.hidden = true;
      announce("Bozza Persone salvata. Il sito pubblico non è stato modificato.");
    } finally { busy = false; render(); get("#people-save").disabled = !dirty; }
  }

  async function openPreview() {
    if (dirty) await save();
    const result = await studio("/people/prepare", { method: "POST" });
    prepared = result;
    const preview = await studio("/people/preview", { method: "POST", data: { version: result.version, token: result.token } });
    frame.srcdoc = preview.html;
    review.hidden = false;
    get("#people-errors").textContent = result.errors.length ? result.errors.join(" ") : "Anteprima aggiornata. Nessun contenuto è stato pubblicato.";
    get("#people-errors").toggleAttribute("data-error", result.errors.length > 0);
    approved.checked = false;
    publish.disabled = result.errors.length > 0;
    review.scrollIntoView({ block: "start", behavior: "smooth" });
  }

  async function publishPeople() {
    if (!prepared || !approved.checked || publish.disabled) return;
    if (!await confirmAction("Pubblica Persone", "La pubblicazione sostituirà le sole schede Persone. Diario, categorie, Galleria e slot vengono conservati nello stesso snapshot.")) return;
    busy = true; publish.disabled = true;
    try {
      const result = await studio("/people/publish", { method: "POST", data: {
        confirm: true, version: prepared.version, release: prepared.release, token: prepared.token,
      } });
      review.hidden = true;
      announce(result.simulated ? "Pubblicazione delle Persone accodata in simulazione." : "Pubblicazione delle Persone accodata. Attendi la conferma Pages prima di considerarla online.");
      const state = await studio("/people");
      version = state.version; items = state.items; clean = JSON.stringify(items); dirty = false; render();
    } finally { busy = false; publish.disabled = !approved.checked; render(); }
  }

  get("#people-add").addEventListener("click", () => {
    items.push({ id: crypto.randomUUID(), name: "", image: null, role: "", description: "", age: null,
      ageVisible: false, socials: [], retired: false, status: "Bozza", online: false });
    dirtyState("Nuovo profilo. Completa i campi e salva la bozza.");
    render();
    list.lastElementChild?.querySelector("input")?.focus();
  });
  get("#people-save").addEventListener("click", () => safe(save));
  get("#people-preview-open").addEventListener("click", () => safe(openPreview));
  approved.addEventListener("change", () => { publish.disabled = !approved.checked || Boolean(prepared?.errors.length) || busy; });
  publish.addEventListener("click", () => safe(publishPeople));

  return {
    async onEnter() { if (!loading) await safe(async () => { await load(); loading = true; }); },
    onLeave() { review.hidden = true; },
    async beforeLeave() {
      if (!dirty) return true;
      if (!await confirmAction("Bozza Persone non salvata", "Salvare le modifiche prima di cambiare sezione?")) return false;
      await safe(save);
      return !dirty;
    },
  };
}
