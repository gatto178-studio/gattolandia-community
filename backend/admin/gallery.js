export function mountGallery({ studio, identity, confirmAction }) {
  const get = (name) => document.querySelector("#gallery-" + name);
  const list = get("items");
  const status = get("status");
  const approval = get("approved");
  const publish = get("publish");
  let draft;
  let prepared;
  let busy = false;
  let dirty = false;
  let loaded = false;
  let filter = "all";
  let kindFilter = "all";

  function action(handler) {
    return async () => {
      if (busy) return;
      busy = true;
      try { await handler(); }
      catch (error) { status.textContent = error.message; }
      finally { busy = false; }
    };
  }
  function invalidate() {
    prepared = undefined;
    get("confirm").hidden = true;
    approval.checked = false;
    publish.disabled = true;
  }
  function image(item) {
    const img = document.createElement("img");
    img.src = "/api/studio/media/" + item.id;
    img.alt = item.alt;
    img.width = 220;
    return img;
  }
  function label(text, control) {
    const node = document.createElement("label");
    const caption = document.createElement("span");
    caption.textContent = text;
    if (control.type === "checkbox") {
      node.className = "gallery-toggle";
      node.append(control, caption);
    } else node.append(caption, control);
    return node;
  }
  function render() {
    list.replaceChildren();
    const liveIds = new Set(draft.liveItems.map((item) => item.id));
    const usedIds = new Set(draft.used);
    const liveById = new Map(draft.liveItems.map((item) => [item.id, item]));
    const draftIds = new Set(draft.items.map((item) => item.id));
    const entries = [
      ...draft.items.map((item, index) => ({ item, index, inDraft: true })),
      ...draft.liveItems.filter((item) => !draftIds.has(item.id)).map((item) => ({ item, inDraft: false })),
    ];
    const visible = entries.filter(({ item, inDraft }) => {
      const online = liveIds.has(item.id);
      const hasDraftChanges = inDraft && (!online || JSON.stringify(liveById.get(item.id)) !== JSON.stringify(item));
      return (filter === "all" || (filter === "online" ? online : hasDraftChanges)) &&
        (kindFilter === "all" || item.kind === kindFilter);
    });
    get("count").textContent = visible.length + " elementi · " + draft.items.length + " in bozza · " + liveIds.size + " online";
    visible.forEach(({ item, index, inDraft }) => {
      const row = document.createElement("li");
      const preview = image(item);
      const state = document.createElement("small");
      state.className = "gallery-item-state";
      state.textContent = liveIds.has(item.id) ? "Online" +
        (inDraft && JSON.stringify(liveById.get(item.id)) !== JSON.stringify(item) ? " · Modifiche in bozza" : "") : "Bozza";
      const identityCard = document.createElement("div");
      identityCard.className = "gallery-item-identity";
      identityCard.append(preview, state);
      if (!inDraft) {
        const restore = document.createElement("button");
        restore.type = "button";
        restore.className = "studio-button";
        restore.textContent = "Ripristina nella bozza";
        restore.onclick = () => {
          draft.items.push({ ...item });
          dirty = true;
          invalidate();
          render();
        };
        const detail = document.createElement("p");
        detail.className = "gallery-live-detail";
        detail.textContent = (item.kind === "game" ? "Screenshot di gioco" : "Concept") +
          (item.caption ? " · " + item.caption : "");
        const actions = document.createElement("div");
        actions.className = "gallery-item-actions";
        actions.append(restore);
        row.append(identityCard, detail, actions);
        list.append(row);
        return;
      }
      const kind = document.createElement("select");
      kind.add(new Option("Concept", "concept"));
      kind.add(new Option("Screenshot di gioco", "game"));
      kind.value = item.kind;
      const estuary = document.createElement("input");
      estuary.type = "checkbox";
      estuary.checked = item.estuary;
      estuary.disabled = item.kind !== "game";
      estuary.onchange = () => { item.estuary = estuary.checked; dirty = true; invalidate(); };
      kind.onchange = () => {
        item.kind = kind.value;
        dirty = true;
        estuary.disabled = item.kind !== "game";
        if (estuary.disabled) item.estuary = estuary.checked = false;
        invalidate();
      };
      const field = (name, title, maxLength) => {
        const input = document.createElement("input");
        input.maxLength = maxLength;
        input.value = item[name];
        input.oninput = () => { item[name] = input.value; preview.alt = item.alt; dirty = true; invalidate(); };
        return label(title, input);
      };
      const fields = document.createElement("div");
      fields.className = "gallery-item-fields";
      fields.append(label("Tipo", kind), field("alt", "Testo alternativo (obbligatorio)", 180),
        field("caption", "Didascalia", 300), label("Mostra anche come prova in gioco della foce", estuary));
      const actions = document.createElement("div");
      actions.className = "gallery-item-actions";
      for (const [title, offset] of [["Sposta su", -1], ["Sposta giù", 1], ["Rimuovi dalla bozza", 0]]) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "studio-button";
        button.textContent = title;
        button.disabled = offset !== 0 && !draft.items[index + offset];
        button.onclick = () => {
          if (offset) [draft.items[index], draft.items[index + offset]] = [draft.items[index + offset], item];
          else draft.items.splice(index, 1);
          dirty = true;
          invalidate();
          render();
          (list.children[Math.min(index + offset, list.children.length - 1)]?.querySelector("select") || get("save")).focus();
        };
        actions.append(button);
      }
      if (identity.role === "owner" && !liveIds.has(item.id) && !usedIds.has(item.id)) {
        const trash = document.createElement("button");
        trash.type = "button";
        trash.className = "studio-button danger-action";
        trash.textContent = "Cestina elemento in bozza";
        trash.setAttribute("aria-label", "Cestina " + (item.alt || "immagine senza descrizione"));
        trash.onclick = async () => {
          if (busy) return;
          if (dirty) { await action(save)(); if (dirty) return; }
          const labelText = item.alt || item.caption || item.id;
          if (!await confirmAction("Cestina elemento Galleria", "Rimuove “" + labelText +
              "” dalla bozza Galleria. Il file immagine resta conservato e non parte alcuna pubblicazione.")) return;
          await action(async () => {
            await studio("/gallery/" + encodeURIComponent(item.id) + "/trash", {
              method: "POST", data: { version: draft.version, confirm: true },
            });
            await load();
            status.textContent = "Elemento rimosso dalla bozza. Il file è conservato.";
          })();
        };
        actions.append(trash);
      }
      row.append(identityCard, fields, actions);
      list.append(row);
    });
    if (!visible.length) {
      const empty = document.createElement("li");
      empty.textContent = "Nessun elemento in questa vista. Prova un altro filtro o aggiungi un’immagine.";
      list.append(empty);
    }
  }
  const save = async () => {
    if (!dirty) {
      status.textContent = "La bozza Galleria è già aggiornata.";
      return;
    }
    invalidate();
    draft = await studio("/gallery", { method: "PUT", data: { version: draft.version, items: draft.items } });
    dirty = false;
    render();
    status.textContent = "Bozza salvata.";
  };
  get("prepare").hidden = identity.role !== "owner" || !identity.publishing;
  async function load() {
    draft = await studio("/gallery");
    loaded = true;
    dirty = false;
    invalidate();
    render();
    status.textContent = draft.release
      ? ({ pending: "Pubblicazione in corso.", online: "Ultimo rilascio confermato.", error: "Ultimo rilascio fallito. " + draft.release.note })[draft.release.status]
      : "Nessun rilascio Galleria.";
  }
  get("upload").onchange = action(async () => {
    const input = get("upload");
    if (!input.files.length) return;
    if (draft.items.length >= 30) throw new Error("Limite di 30 immagini raggiunto.");
    const { id } = await studio("/media", { method: "POST", file: input.files[0] });
    input.value = "";
    draft.items.push({ id, kind: "concept", alt: "", caption: "", estuary: false });
    dirty = true;
    invalidate();
    render();
  });
  get("save").onclick = action(save);
  for (const control of document.querySelectorAll("[data-gallery-filter]")) control.addEventListener("click", async () => {
    if (busy) return;
    if (dirty) { await action(save)(); if (dirty) return; }
    filter = control.dataset.galleryFilter;
    document.querySelectorAll("[data-gallery-filter]").forEach((item) => item.setAttribute("aria-pressed", String(item === control)));
    render();
  });
  for (const control of document.querySelectorAll("[data-gallery-kind]")) control.addEventListener("click", async () => {
    if (busy) return;
    if (dirty) { await action(save)(); if (dirty) return; }
    kindFilter = control.dataset.galleryKind;
    document.querySelectorAll("[data-gallery-kind]").forEach((item) => item.setAttribute("aria-pressed", String(item === control)));
    render();
  });
  get("prepare").onclick = action(async () => {
    invalidate();
    if (dirty) await save();
    else {
      draft = await studio("/gallery");
      render();
    }
    prepared = await studio("/gallery/prepare", { method: "POST" });
    get("preview").replaceChildren(...prepared.items.map((item) => {
      const figure = document.createElement("figure");
      const caption = document.createElement("figcaption");
      caption.textContent = (item.kind === "game" ? "Screenshot di gioco" : "Concept") + (item.caption ? " · " + item.caption : "");
      figure.append(image(item), caption);
      return figure;
    }));
    get("confirm").hidden = false;
    approval.focus();
  });
  approval.onchange = () => { publish.disabled = !approval.checked; };
  publish.onclick = action(async () => {
    if (!prepared || !approval.checked) return;
    await studio("/gallery/publish", { method: "POST", data: { version: prepared.version, token: prepared.token, confirm: true } });
    dirty = false;
    invalidate();
    status.textContent = "In pubblicazione. Riapri la Galleria per controllare l’esito.";
  });
  return {
    async onEnter() { if (!loaded || !dirty) await load(); },
    async beforeLeave() {
      if (!dirty) return true;
      const saveFirst = await confirmAction("Modifiche alla Galleria", "Salvare le modifiche della bozza prima di cambiare sezione?");
      if (!saveFirst) return false;
      await action(save)();
      return !dirty;
    },
  };
}
