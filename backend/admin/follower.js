const status = document.querySelector("#follow-status");
const controls = document.querySelector("#follower-actions");
const consent = document.querySelector("#opt-in");
const send = document.querySelector("#test-dm");
const leave = document.querySelector("#leave-news");
const link = document.querySelector("#simulated-confirm");
let session;
let polling;
let lookup = 0;
const states = {
  none: "Nessuna iscrizione attiva.",
  pending: "DM di prova in coda.",
  accepted: "Discord ha accettato il DM. Aprilo e conferma la ricezione.",
  active: "Ricezione confermata. Iscrizione attiva.",
  blocked: "Discord ha bloccato il DM. Controlla le impostazioni e riprova.",
  error: "Non è stato possibile verificare l’invio. Puoi provare di nuovo.",
  expired: "Il link è scaduto. Richiedi un nuovo DM.",
  revoked: "Disiscrizione confermata.",
};

async function call(path, data) {
  const response = await fetch(path, data ? {
    method: "POST", headers: { "Content-Type": "application/json", "X-CSRF-Token": session?.csrf || "" },
    body: JSON.stringify(data),
  } : {});
  if (response.status === 401 && !data) return null;
  if (!response.ok) throw new Error((await response.json()).error);
  if (response.status === 200) return response.json();
}

function controlsState() {
  const current = session?.state || "none";
  send.disabled = !consent.checked || ["pending", "accepted", "active"].includes(current);
  leave.disabled = !["pending", "accepted", "active"].includes(current);
}

async function refresh() {
  const id = ++lookup;
  const current = await call("/api/follower");
  if (!current || id !== lookup) return;
  session = current;
  controls.hidden = false;
  status.textContent = states[session.state];
  link.hidden = !session.link;
  if (session.link) link.href = session.link;
  controlsState();
  clearTimeout(polling);
  if (session.state === "pending") polling = setTimeout(() => safe(refresh), 1200);
}

async function safe(action) {
  try { await action(); }
  catch (error) { status.textContent = error.message || "Servizio temporaneamente non disponibile."; }
}

consent.addEventListener("change", controlsState);
send.addEventListener("click", () => safe(async () => {
  send.disabled = true;
  try { await call("/api/follower/opt-in", { consent: consent.checked }); await refresh(); }
  finally { controlsState(); }
}));
leave.addEventListener("click", () => safe(async () => {
  if (!confirm("Confermi la disiscrizione dagli aggiornamenti Discord?")) return;
  await call("/api/follower/unsubscribe", { confirm: true });
  consent.checked = false;
  await refresh();
}));
for (const item of document.querySelectorAll("[data-login]")) {
  item.addEventListener("click", () => safe(async () => {
    lookup++;
    clearTimeout(polling);
    controls.hidden = true;
    session = undefined;
    status.textContent = "Accesso simulato…";
    await call("/auth/local/follower", { actor: item.dataset.login });
    consent.checked = false;
    await refresh();
  }));
}
safe(refresh);
