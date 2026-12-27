export function mountRoadmap({ studio, identity, confirmAction }) {
  const get = selector => document.querySelector(selector);
  const list = get("#road-list"), editor = get("#road-editor"), review = get("#road-review");
  const save = get("#road-save"), preview = get("#road-preview"), publish = get("#road-publish");
  const status = get("#road-status");
  let items, states, version, token, dirty, busy, selected = 0, library;
  const element = (tag, text = "") => {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
  };
  function button(label, action, disabled = false) {
    const node = element("button", label);
    node.className = "studio-button";
    node.disabled = disabled;
    node.onclick = action;
    return node;
  }
  function change() {
    dirty = true;
    review.hidden = true;
    token = null;
    status.textContent = "Modifiche da salvare";
  }
  function input(label, model, key, limit, type = "input") {
    const wrapper = element("label", label);
    const field = element(type);
    if (type === "select") {
      for (const [value,name] of Object.entries(states)) field.add(new Option(name, value));
    } else field.maxLength = limit;
    field.value = model[key];
    field.oninput = () => {
      model[key] = field.value;
      if (model === items[selected] && key === "title") list.children[selected].firstChild.textContent = field.value || "Nuova fase";
      change();
    };
    wrapper.append(field);
    return wrapper;
  }
  function controls(parent, collection, index) {
    for (const step of [-1,1]) {
      const next = index + step;
      const move = button(step < 0 ? "↑" : "↓", () => {
        collection.splice(next, 0, ...collection.splice(index, 1));
        if (collection === items) selected = next;
        change();
        render();
        (collection === items ? list.children[next] : editor.querySelectorAll(".road-task")[next]).querySelector("button:not(:disabled)")?.focus();
      }, next < 0 || next >= collection.length);
      move.setAttribute("aria-label", (step < 0 ? "Sposta su " : "Sposta giù ") + collection[index].title);
      parent.append(move);
    }
  }
  function coverUrl(cover) {
    if (!cover) return "";
    const id = encodeURIComponent(cover.id);
    return cover.type === "media" ? `/api/studio/roadmap/media/${id}` : `/api/studio/roadmap/assets/${id}`;
  }
  function coverEditor(phase) {
    const section = element("section");
    section.className = "road-cover-editor";
    section.setAttribute("aria-labelledby", "road-cover-title");
    const heading = element("h3", "Immagine di copertina");
    heading.id = "road-cover-title";
    section.append(heading);
    const pickerLabel = element("label", "Immagine nella libreria");
    const picker = element("select");
    picker.add(new Option("Nessuna copertina", ""));
    const assets = element("optgroup");
    assets.label = "Immagini di Gattolandia";
    for (const asset of library.assets) assets.append(new Option(asset.label, `asset:${asset.id}`));
    picker.add(assets);
    const media = element("optgroup");
    media.label = "Media caricati in Studio";
    for (const item of library.media) media.append(new Option(`Immagine ${item.id.slice(0, 8)}`, `media:${item.id}`));
    picker.add(media);
    picker.value = phase.cover ? `${phase.cover.type}:${phase.cover.id}` : "";
    pickerLabel.append(picker);
    const preview = element("img");
    preview.className = "road-cover-preview";
    preview.alt = "";
    function syncPreview() {
      const cover = phase.cover;
      preview.hidden = !cover;
      if (!cover) {
        preview.removeAttribute("src");
        preview.removeAttribute("data-crop-x");
        preview.removeAttribute("data-crop-y");
        return;
      }
      preview.src = coverUrl(cover);
      preview.alt = cover.alt || "Anteprima della copertina";
      preview.dataset.cropX = String(cover.x);
      preview.dataset.cropY = String(cover.y);
    }
    picker.onchange = () => {
      if (!picker.value) phase.cover = null;
      else {
        const [type, id] = picker.value.split(":");
        const choice = (type === "asset" ? library.assets : library.media).find(item => item.id === id);
        phase.cover = { type, id, alt: type === "asset" ? choice?.label || "" : "", x: 50, y: 50 };
      }
      syncPreview();
      change();
      render();
    };
    section.append(pickerLabel, preview);
    if (phase.cover) {
      section.append(input("Testo alternativo", phase.cover, "alt", 180));
      for (const [key, name] of [["x", "Posizione orizzontale"], ["y", "Posizione verticale"]]) {
        const label = element("label", `${name} · ${phase.cover[key]}%`);
        const range = element("input");
        range.type = "range";
        range.min = "0";
        range.max = "100";
        range.step = "1";
        range.value = String(phase.cover[key]);
        range.setAttribute("aria-label", name);
        range.oninput = () => {
          phase.cover[key] = Number(range.value);
          label.firstChild.textContent = `${name} · ${range.value}%`;
          syncPreview();
          change();
        };
        label.append(range);
        section.append(label);
      }
      section.append(button("Rimuovi copertina", () => {
        phase.cover = null;
        change();
        render();
      }));
    }
    const uploadLabel = element("label", "Carica o sostituisci con un’immagine");
    uploadLabel.className = "road-cover-upload";
    const upload = element("input");
    upload.type = "file";
    upload.accept = "image/jpeg,image/png,image/webp";
    upload.onchange = () => {
      const file = upload.files?.[0];
      if (!file) return;
      run(async () => {
        const result = await studio("/roadmap/media", { method: "POST", file });
        const item = { type: "media", id: result.id, width: result.width, height: result.height, created: Date.now() };
        library.media.unshift(item);
        phase.cover = { type: "media", id: item.id, alt: "", x: 50, y: 50 };
        change();
        render();
        status.textContent = "Immagine pronta nella bozza. Salva la roadmap per conservarla.";
      });
    };
    uploadLabel.append(upload);
    section.append(uploadLabel);
    syncPreview();
    return section;
  }
  function render() {
    list.replaceChildren();
    items.forEach((phase, index) => {
      const row = element("li");
      const open = button(phase.title || "Nuova fase", () => {
        selected = index;
        render();
        editor.querySelector("input").focus();
      });
      if (selected === index) open.setAttribute("aria-current", "true");
      row.append(open);
      controls(row, items, index);
      list.append(row);
    });
    const phase = items[selected];
    const tasks = phase.tasks;
    const count = element("h3");
    function progress() { count.textContent = "Attività completate · " + tasks.filter(task => task.done).length + " / " + tasks.length + (tasks.length ? " · " + Math.round(100 * tasks.filter(task => task.done).length/tasks.length) + "%" : ""); }
    progress();
    editor.replaceChildren(element("h2", "Fase " + (selected + 1)),
      input("Titolo pubblico", phase, "title", 90), input("Stato della fase", phase, "state", 0, "select"),
      input("Descrizione", phase, "description", 700, "textarea"), coverEditor(phase), count);
    tasks.forEach((task, index) => {
      const row = element("div");
      row.className = "road-task";
      const check = element("input");
      check.type = "checkbox";
      check.checked = task.done;
      check.setAttribute("aria-label", "Completata · attività " + (index + 1));
      check.onchange = () => { task.done = check.checked; progress(); change(); };
      row.append(check, input("Attività " + (index + 1), task, "title", 160));
      controls(row, tasks, index);
      row.append(button("Rimuovi", () => { tasks.splice(index,1); change(); render(); }));
      editor.append(row);
    });
    editor.append(button("+ Aggiungi attività", () => {
      tasks.push({ title:"", done:false });
      change();
      render();
      editor.querySelectorAll(".road-task label input")[tasks.length-1].focus();
    }, tasks.length >= 60));
    editor.append(button("Elimina fase", async () => {
      if (!await confirmAction("Elimina fase", "Rimuovere questa fase e tutte le sue attività dalla bozza?")) return;
      items.splice(selected,1);
      selected = Math.min(selected,items.length-1);
      change();
      render();
      list.children[selected].firstChild.focus();
    }, items.length === 1));
    get("#road-add").disabled = items.length >= 40;
  }
  async function run(action) {
    if (busy) return;
    busy = true;
    get(".road-work").inert = true;
    save.disabled = preview.disabled = publish.disabled = true;
    try { await action(); }
    catch (error) { status.textContent = error.message; }
    finally {
      busy = false;
      get(".road-work").inert = false;
      save.disabled = preview.disabled = publish.disabled = !items;
      get("#road-add").disabled = !items || items.length >= 40;
    }
  }
  get("#road-add").onclick = () => {
    selected = items.length;
    items.push({ title:"", description:"", state:"planned", tasks:[] });
    change();
    render();
    editor.querySelector("input").focus();
  };
  save.onclick = () => run(async () => {
    if (new Blob([JSON.stringify({ version, items })]).size > 150 * 1024) {
      throw new Error("La roadmap supera 150 KiB. Riduci i testi o le attività prima di salvare.");
    }
    ({ version, items } = await studio("/roadmap", { method:"PUT", data:{ version, items } }));
    dirty = false;
    review.hidden = true;
    render();
    status.textContent = "Bozza salvata. Il sito pubblico è invariato.";
  });
  preview.onclick = () => run(async () => {
    if (dirty) throw new Error("Salva la bozza prima di aprire l’anteprima.");
    const result = await studio("/roadmap/preview", { method:"POST", data:{ version } });
    token = result.token;
    review.querySelector("iframe").srcdoc = result.html;
    review.hidden = false;
    publish.hidden = !identity.publishing;
    review.scrollIntoView();
  });
  publish.onclick = () => run(async () => {
    if (!token || !await confirmAction("Pubblica roadmap", "Aggiornare la Home e la Roadmap con questa versione?")) return;
    await studio("/roadmap/publish", { method:"POST", data:{ version, token, confirm:true } });
    review.hidden = true;
    status.textContent = "Pubblicazione in coda.";
    status.scrollIntoView();
  });
  window.addEventListener("beforeunload", e => {
    if (dirty) { e.preventDefault(); e.returnValue = ""; }
  });
  return {
    onEnter: () => run(async () => {
      const [roadmap, images] = await Promise.all([studio("/roadmap"), studio("/roadmap/library")]);
      ({ items, states, version } = roadmap);
      library = images;
      selected = 0;
      dirty = false;
      review.hidden = true;
      status.textContent = "Bozza · versione " + version;
      render();
    }),
    beforeLeave: async () => {
      if (busy || (dirty && !await confirmAction("Lascia la roadmap", "Scartare le modifiche non salvate?"))) return false;
      dirty = false;
      return true;
    },
  };
}
