export function announcementOutcome(row, statuses) {
  const outcomes = statuses.filter((entry) => entry.announcement === row.id && entry.kind === "announcement");
  const count = (state) => outcomes.find((entry) => entry.state === state)?.total || 0;
  return {
    recipients: row.total,
    queued: count("queued"),
    accepted: count("accepted"),
    notDelivered: ["blocked", "error", "cancelled"].reduce((sum, state) => sum + count(state), 0),
    inVerification: count("uncertain") + count("sending"),
  };
}

export function mountOwnerPanels({ studio, safe, onAccess, confirmAction }) {
  const get = (selector) => document.querySelector(selector);
  const grant = get("#grant-form");
  const access = get("#access-dialog");
  const form = get("#announcement-form");
  const note = get("#announcement-message");
  const confirm = get("#announcement-confirmation");
  const consent = get("#announcement-consent");
  const send = get("#announcement-send");
  let list = [];
  let active;
  let creating = false;
  let approval;
  let poll;
  let filter = "all";
  let dirty = false;
  let busy = false;
  let concurrentEdit = false;
  let latestStatuses = [];

  function noticeState(row, outcomes) {
    const outcome = announcementOutcome(row, outcomes);
    const failed = outcomes.filter((entry) => ["blocked", "error", "cancelled"].includes(entry.state))
      .reduce((sum, entry) => sum + entry.total, 0);
    if (row.status === "archived") return "archived";
    if (row.status === "draft") return "draft";
    if (outcome.queued || outcome.inVerification || (row.status === "queued" && !row.total)) return "progress";
    if (failed && !outcome.accepted) return "failed";
    if (outcome.accepted || failed) return "sent";
    return "progress";
  }
  const filters = () => [...document.querySelectorAll("[data-announcement-filter]")];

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
  const noticeTime = new Intl.DateTimeFormat("it-IT", { dateStyle: "short", timeStyle: "short" });
  function appendSendSummary(li, row, outcomes) {
    const detail = document.createElement("small");
    const outcome = announcementOutcome(row, outcomes);
    detail.textContent = `Invio agli iscritti · ${outcome.recipients} destinatari · ${outcome.queued} in coda · ${outcome.accepted} accettati · ${outcome.notDelivered} non consegnati · ${outcome.inVerification} in verifica`;
    li.append(detail);
    if (outcome.accepted) {
      const meaning = document.createElement("small");
      meaning.textContent = "Accettato da Discord significa che Discord ha accettato la richiesta; non conferma che il DM sia stato letto.";
      li.append(meaning);
    }
  }
  function appendProofHistory(li, proofs) {
    if (!proofs.length) return;
    const latest = document.createElement("small");
    latest.textContent = `Ultima prova personale · ${labels[proofs[0].state] || proofs[0].state} · ${noticeTime.format(proofs[0].created)}`;
    li.append(latest);
    if (proofs.length > 1) {
      const history = document.createElement("details");
      const summary = document.createElement("summary");
      summary.textContent = `Storico prove (${proofs.length})`;
      const list = document.createElement("ul");
      for (const proof of proofs) {
        const entry = document.createElement("li");
        entry.textContent = `${noticeTime.format(proof.created)} · ${labels[proof.state] || proof.state}`;
        list.append(entry);
      }
      history.append(summary, list);
      li.append(history);
    }
  }
  function clearApproval() {
    approval = undefined;
    confirm.hidden = true;
    consent.checked = false;
    send.disabled = true;
  }
  function updateNoticeActions(row) {
    const locked = row?.status !== undefined && row.status !== "draft";
    for (const key of ["title", "body", "article"]) form.elements[key].disabled = locked;
    get("#announcement-test").disabled = locked;
    get("#announcement-preview").disabled = locked;
    form.querySelector('[type="submit"]').disabled = locked || concurrentEdit;
    get("#announcement-trash").hidden = !row || row.status !== "draft" || row.total > 0;
    const outcomes = row ? latestStatuses.filter((entry) => entry.announcement === row.id && entry.kind === "announcement") : [];
    get("#announcement-archive").hidden = !row || noticeState(row, outcomes) === "progress" ||
      row.status === "draft" || row.status === "archived";
  }
  function selectDraft(row) {
    active = row;
    creating = false;
    dirty = false;
    concurrentEdit = false;
    clearApproval();
    for (const key of ["title", "body", "article"]) form.elements[key].value = row?.[key] || "";
    updateNoticeActions(row);
  }
  async function listNotices() {
    const result = await studio("/announcements");
    const selection = form.elements.article.value;
    form.elements.article.replaceChildren(new Option("Nessun articolo", ""));
    for (const article of result.articles) form.elements.article.add(new Option(article.title, article.slug));
    form.elements.article.value = selection;
    list = result.rows;
    latestStatuses = result.status;
    const target = get("#announcement-list");
    const focused = document.activeElement?.dataset.notice;
    const visible = list.filter((row) => {
      const outcomes = result.status.filter((entry) => entry.announcement === row.id && entry.kind === "announcement");
      if (filter === "all") return true;
      if (filter === "failed") return outcomes.some((entry) => ["blocked", "error", "cancelled"].includes(entry.state));
      return noticeState(row, outcomes) === filter;
    });
    get("#announcement-count").textContent = visible.length + " annunci · " +
      list.filter((row) => row.status !== "archived").length + " attivi · " +
      list.filter((row) => row.status === "archived").length + " archiviati";
    target.replaceChildren(...visible.map((row) => {
      const li = document.createElement("li");
      const button = statusButton(`${row.title || "Senza titolo"} · ${row.status === "draft" ? "Bozza" : "Invio confermato"}`, () => selectDraft(row));
      const state = noticeState(row, result.status.filter((entry) => entry.announcement === row.id && entry.kind === "announcement"));
      button.textContent = (row.title || "Senza titolo") + " · " + ({ draft: "Bozza", progress: "In corso", sent: "Inviato", failed: "Fallito", archived: "Archiviato" }[state]);
      button.dataset.notice = row.id;
      li.append(button);
      const outcomes = result.status.filter((entry) => entry.announcement === row.id && entry.kind === "announcement");
      appendSendSummary(li, row, outcomes);
      appendProofHistory(li, result.proofs.filter((proof) => proof.announcement === row.id));
      return li;
    }));
    const empty = get("#announcement-empty");
    const hasDetail = Boolean(active || creating);
    target.hidden = visible.length === 0;
    empty.hidden = hasDetail || visible.length > 0;
    empty.textContent = list.length
      ? "Nessun annuncio in questo filtro."
      : "Nessun annuncio. Seleziona «Nuova bozza» per iniziare.";
    const detail = get("#announcement-detail");
    detail.hidden = !hasDetail && visible.length === 0;
    get("#announcement-select").hidden = hasDetail || visible.length === 0;
    form.hidden = !hasDetail;
    if (focused) [...target.querySelectorAll("button")].find((item) => item.dataset.notice === focused)?.focus();
    if (active) {
      const refreshed = list.find((row) => row.id === active.id);
      if (refreshed && active.status === "draft" && refreshed.status === "draft" &&
          refreshed.updated !== active.updated && !dirty) {
        concurrentEdit = true;
        note.textContent = "La bozza è stata modificata da un altro editor. Selezionala di nuovo prima di continuare.";
      } else if (refreshed && refreshed.status !== "draft") {
        active = refreshed;
        concurrentEdit = false;
      }
      updateNoticeActions(active);
    }
    if (!result.enabled) note.textContent = "Invio annunci disattivato.";
  }
  async function saveNotice() {
    if (concurrentEdit) throw new Error("La bozza è cambiata. Selezionala di nuovo dall’elenco.");
    const data = Object.fromEntries(new FormData(form));
    if (active) await studio("/announcements/" + active.id, { method: "PUT", data: { ...data, version: active.updated } });
    else {
      active = await studio("/announcements", { method: "POST", data });
      creating = false;
    }
    await listNotices();
    active = list.find((row) => row.id === active.id);
    concurrentEdit = false;
    dirty = false;
    note.textContent = "Bozza annuncio salvata.";
    return active.id;
  }
  function noticeAction(action) {
    return Promise.resolve().then(action).catch((error) => { note.textContent = error.message; });
  }
  form.addEventListener("input", clearApproval);
  form.addEventListener("input", () => { dirty = true; });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    noticeAction(saveNotice);
  });
  get("#announcement-new").addEventListener("click", async () => {
    if (dirty) {
      if (!await confirmAction("Bozza non salvata", "Salvare la bozza prima di crearne un’altra?")) return;
      await noticeAction(saveNotice);
      if (dirty) return;
    }
    selectDraft(undefined);
    creating = true;
    get("#announcement-detail").hidden = false;
    get("#announcement-empty").hidden = true;
  });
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
    get("#announcement-send-count").textContent = `Destinatari confermati: ${approval.count}`;
    send.textContent = `Conferma e invia a ${approval.count} iscritti`;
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
  get("#announcement-trash").addEventListener("click", () => noticeAction(async () => {
    if (!active || active.status !== "draft" || active.total > 0 || busy) return;
    if (!await confirmAction("Cestina bozza annuncio", "Rimuove la bozza “" + active.title +
      "”. Eventuali prove personali già avviate restano nel loro registro; nessun invio agli iscritti parte da questa azione.")) return;
    busy = true;
    try {
      await studio("/announcements/" + active.id + "/trash", { method: "POST", data: { version: active.updated, confirm: true } });
      active = undefined;
      dirty = false;
      form.reset();
      await listNotices();
      note.textContent = "Bozza cestinata.";
    } finally { busy = false; }
  }));
  get("#announcement-archive").addEventListener("click", () => noticeAction(async () => {
    if (!active || busy) return;
    if (!await confirmAction("Archivia annuncio", "L’annuncio “" + active.title +
      "” è concluso. I DM già consegnati restano su Discord. L’archivio conserva lo storico.")) return;
    busy = true;
    try {
      await studio("/announcements/" + active.id + "/archive", { method: "POST", data: { version: active.updated, confirm: true } });
      dirty = false;
      await listNotices();
      active = list.find((row) => row.id === active.id);
      selectDraft(active);
      note.textContent = "Annuncio archiviato. I DM già consegnati restano su Discord.";
    } finally { busy = false; }
  }));
  for (const control of filters()) control.addEventListener("click", async () => {
    if (dirty) {
      if (!await confirmAction("Bozza non salvata", "Salvare le modifiche prima di cambiare filtro?")) return;
      await noticeAction(saveNotice);
      if (dirty) return;
    }
    filter = control.dataset.announcementFilter;
    filters().forEach((item) => item.setAttribute("aria-pressed", String(item === control)));
    await listNotices();
  });
  async function onEnter() {
    await listNotices();
    clearInterval(poll);
    poll = setInterval(() => noticeAction(listNotices), 3500);
  }
  function onLeave() { clearInterval(poll); }
  async function beforeLeave() {
    if (!dirty) return true;
    if (!await confirmAction("Bozza non salvata", "Salvare le modifiche prima di cambiare sezione?")) return false;
    await noticeAction(saveNotice);
    return !dirty;
  }
  get("#announcement-send").textContent = "Conferma e invia";
  return { onEnter, onLeave, beforeLeave };
}
