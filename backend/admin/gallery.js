export function mountGallery({ studio, identity }) {
  const get = (name) => document.querySelector("#gallery-" + name);
  const dialog = get("dialog");
  const list = get("items");
  const status = get("status");
  const approval = get("approved");
  const publish = get("publish");
  let draft;
  let prepared;
  let busy = false;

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
    node.append(text + " ", control);
    return node;
  }
  function render() {
    list.replaceChildren();
    draft.items.forEach((item, index) => {
      const row = document.createElement("li");
      const preview = image(item);
      const kind = document.createElement("select");
      kind.add(new Option("Concept", "concept"));
      kind.add(new Option("Screenshot di gioco", "game"));
      kind.value = item.kind;
      const estuary = document.createElement("input");
      estuary.type = "checkbox";
      estuary.checked = item.estuary;
      estuary.disabled = item.kind !== "game";
      estuary.onchange = () => { item.estuary = estuary.checked; invalidate(); };
      kind.onchange = () => {
        item.kind = kind.value;
        estuary.disabled = item.kind !== "game";
        if (estuary.disabled) item.estuary = estuary.checked = false;
        invalidate();
      };
      const field = (name, title, maxLength) => {
        const input = document.createElement("input");
        input.maxLength = maxLength;
        input.value = item[name];
        input.oninput = () => { item[name] = input.value; preview.alt = item.alt; invalidate(); };
        return label(title, input);
      };
      row.append(preview, label("Tipo", kind), field("alt", "Testo alternativo (obbligatorio)", 180),
        field("caption", "Didascalia", 300), label("Mostra anche come prova in gioco della foce", estuary));
      for (const [title, offset] of [["Sposta su", -1], ["Sposta giù", 1], ["Rimuovi dalla bozza", 0]]) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "studio-button";
        button.textContent = title;
        button.disabled = offset !== 0 && !draft.items[index + offset];
        button.onclick = () => {
          if (offset) [draft.items[index], draft.items[index + offset]] = [draft.items[index + offset], item];
          else draft.items.splice(index, 1);
          invalidate();
          render();
          (list.children[Math.min(index + offset, list.children.length - 1)]?.querySelector("select") || get("save")).focus();
        };
        row.append(button);
      }
      list.append(row);
    });
  }
  const save = async () => {
    invalidate();
    draft = await studio("/gallery", { method: "PUT", data: { version: draft.version, items: draft.items } });
    render();
    status.textContent = "Bozza salvata.";
  };
  get("prepare").hidden = identity.role !== "owner" || !identity.publishing;
  get("open").onclick = action(async () => {
    draft = await studio("/gallery");
    invalidate();
    render();
    status.textContent = draft.release
      ? ({ pending: "Pubblicazione in corso.", online: "Ultimo rilascio confermato.", error: "Ultimo rilascio fallito. " + draft.release.note })[draft.release.status]
      : "Nessun rilascio Galleria.";
    dialog.showModal();
  });
  get("upload").onchange = action(async () => {
    const input = get("upload");
    if (!input.files.length) return;
    if (draft.items.length >= 30) throw new Error("Limite di 30 immagini raggiunto.");
    const { id } = await studio("/media", { method: "POST", file: input.files[0] });
    input.value = "";
    draft.items.push({ id, kind: "concept", alt: "", caption: "", estuary: false });
    invalidate();
    render();
  });
  get("save").onclick = action(save);
  get("prepare").onclick = action(async () => {
    await save();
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
    invalidate();
    status.textContent = "In pubblicazione. Riapri la Galleria per controllare l’esito.";
  });
}
