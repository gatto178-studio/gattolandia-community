export function mountOwnerPanels({ studio, safe, onAccess }) {
  const get = (selector) => document.querySelector(selector);
  const grant = get("#grant-form");
  const access = get("#access-dialog");
  const dialog = get("#announcements-dialog");
  const form = get("#announcement-form");
  const note = get("#announcement-message");
  const confirm = get("#announcement-confirmation");
  const consent = get("#announcement-consent");
  const send = get("#announcement-send");
  let list = [];
  let active;
  let approval;
  let poll;

  function statusButton(text, callback) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "studio-button";
    button.textContent = text;
    button.addEventListener("click", callback);
    return button;
  }
  async function accessPanel() {
    const rows = await studio("/access");
    get("#access-list").replaceChildren(...rows.map((row) => {
      const item = document.createElement("li");
      item.append(document.createTextNode([row.label, row.actor, row.byline && "Firma: " + row.byline, row.active ? "Editor" : "Revocato"].filter(Boolean).join(" · ")));
      if (row.active) item.append(statusButton("Revoca", () => updateAccess(row.actor, row.label, row.byline, false)));
      return item;
    }));
  }
  async function updateAccess(actor, label, byline, active) {
    try {
      await studio("/access/" + encodeURIComponent(actor), { method: "PUT", data: { active, label, byline } });
      await onAccess();
      await accessPanel();
      get("#access-message").textContent = active ? "Accesso Editor assegnato." : "Accesso revocato, comprese le sessioni già aperte.";
      return true;
    } catch (error) {
      get("#access-message").textContent = error.message;
      return false;
    }
  }
  grant.addEventListener("submit", async (event) => {
    event.preventDefault();
    const { actor, label, byline } = Object.fromEntries(new FormData(grant));
    if (await updateAccess(actor, label, byline, true)) grant.reset();
  });

  const labels = {
    queued: "In coda", accepted: "Accettato da Discord", blocked: "Bloccato", error: "Errore",
    uncertain: "In verifica", sending: "In invio", cancelled: "Disiscritto o annullato",
  };
  function clearApproval() {
    approval = undefined;
    confirm.hidden = true;
    consent.checked = false;
    send.disabled = true;
  }
  function selectDraft(row) {
    active = row;
    clearApproval();
    for (const key of ["title", "body", "article"]) form.elements[key].value = row?.[key] || "";
    const locked = row?.status === "queued";
    for (const key of ["title", "body", "article"]) form.elements[key].disabled = locked;
    get("#announcement-test").disabled = locked;
    get("#announcement-preview").disabled = locked;
    form.querySelector('[type="submit"]').disabled = locked;
  }
  async function listNotices() {
    const result = await studio("/announcements");
    const selection = form.elements.article.value;
    form.elements.article.replaceChildren(new Option("Nessun articolo", ""));
    for (const article of result.articles) form.elements.article.add(new Option(article.title, article.slug));
    form.elements.article.value = selection;
    list = result.rows;
    const target = get("#announcement-list");
    const focused = document.activeElement?.dataset.notice;
    target.replaceChildren(...list.map((row) => {
      const li = document.createElement("li");
      const button = statusButton(`${row.title || "Senza titolo"} · ${row.status === "draft" ? "Bozza" : "Invio confermato"}`, () => selectDraft(row));
      button.dataset.notice = row.id;
      li.append(button);
      const outcomes = result.status.filter((entry) => entry.announcement === row.id);
      if (outcomes.length) {
        const detail = document.createElement("small");
        detail.textContent = outcomes.map(({ kind, state, total }) =>
          `${kind === "preview" ? "Prova: " : ""}${labels[state] || state} ${total}`).join(" · ");
        li.append(detail);
      }
      return li;
    }));
    if (focused) [...target.querySelectorAll("button")].find((item) => item.dataset.notice === focused)?.focus();
    if (!result.enabled) note.textContent = "Invio annunci disattivato.";
  }
  async function saveNotice() {
    const data = Object.fromEntries(new FormData(form));
    if (active) await studio("/announcements/" + active.id, { method: "PUT", data });
    else active = await studio("/announcements", { method: "POST", data });
    await listNotices();
    active = list.find((row) => row.id === active.id);
    note.textContent = "Bozza annuncio salvata.";
    return active.id;
  }
  function noticeAction(action) {
    return Promise.resolve().then(action).catch((error) => { note.textContent = error.message; });
  }
  form.addEventListener("input", clearApproval);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    noticeAction(saveNotice);
  });
  get("#announcement-new").addEventListener("click", () => selectDraft(undefined));
  get("#announcement-test").addEventListener("click", () => noticeAction(async () => {
    const id = await saveNotice();
    await studio(`/announcements/${id}/preview`, { method: "POST" });
    note.textContent = "Prova in coda. Controlla l’esito nell’elenco.";
    await listNotices();
  }));
  get("#announcement-preview").addEventListener("click", () => noticeAction(async () => {
    const id = await saveNotice();
    approval = await studio(`/announcements/${id}/prepare`);
    get("#announcement-dm").textContent = approval.preview;
    get("#announcement-count").textContent = `Destinatari confermati: ${approval.count}`;
    consent.checked = false;
    confirm.hidden = false;
    send.disabled = true;
    consent.focus();
  }));
  consent.addEventListener("change", () => { send.disabled = !consent.checked || !approval?.count; });
  send.addEventListener("click", () => noticeAction(async () => {
    if (!approval || !consent.checked) return;
    send.disabled = true;
    const { count } = await studio(`/announcements/${active.id}/send`, {
      method: "POST", data: { count: approval.count, token: approval.token, confirm: true },
    });
    note.textContent = `Invio registrato in coda per ${count} iscritti.`;
    await listNotices();
    selectDraft(list.find((row) => row.id === active.id));
  }));
  get("#access-open").hidden = false;
  get("#announcements-open").hidden = false;
  get("#access-open").addEventListener("click", () => safe(async () => { await accessPanel(); access.showModal(); }));
  get("#announcements-open").addEventListener("click", () => noticeAction(async () => {
    await listNotices();
    dialog.showModal();
    poll = setInterval(() => noticeAction(listNotices), 3500);
  }));
  dialog.addEventListener("close", () => clearInterval(poll));
}
