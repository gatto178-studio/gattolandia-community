export function mountApplications({ studio, confirmAction }) {
  const get = selector => document.querySelector(selector);
  const enabled = get("#applications-enabled");
  const message = get("#applications-message");
  const save = get("#applications-save");
  const status = get("#applications-status");
  let state;
  let clean = "";
  let busy = false;

  const values = () => ({ enabled: enabled.checked, message: message.value });
  const serialized = () => JSON.stringify(values());
  function dirty() {
    const changed = Boolean(state) && serialized() !== clean;
    save.disabled = busy || !changed;
    if (changed) status.textContent = "Modifiche da salvare.";
    else if (status.textContent === "Modifiche da salvare.") status.textContent = "";
  }
  function apply(next) {
    state = next;
    enabled.checked = next.enabled;
    enabled.disabled = !next.configured && !next.enabled;
    message.value = next.message;
    clean = serialized();
    get("#applications-effective").textContent = next.effective
      ? "Stato effettivo: aperte. Gli invii arrivano alla coda configurata."
      : next.configured ? "Stato effettivo: chiuse." : "Stato effettivo: chiuse. L’integrazione applicazioni non è configurata.";
    get("#applications-updated").textContent = next.updated
      ? `Ultima modifica: ${new Intl.DateTimeFormat("it-IT", { dateStyle:"medium", timeStyle:"short" }).format(next.updated)} · ${next.updatedBy}`
      : "Nessuna modifica manuale registrata.";
    status.textContent = "Impostazioni caricate · versione " + next.version;
    dirty();
  }
  enabled.addEventListener("change", () => {
    if (enabled.checked && !state?.configured) {
      enabled.checked = false;
      status.textContent = "L’integrazione applicazioni deve essere configurata prima dell’apertura.";
    }
    if (enabled.checked && message.value === "Le candidature apriranno il 7 gennaio 2027.") {
      message.value = "Le candidature sono aperte.";
    } else if (!enabled.checked && message.value === "Le candidature sono aperte.") {
      message.value = "Le candidature apriranno il 7 gennaio 2027.";
    }
    enabled.disabled = !state?.configured && !enabled.checked;
    dirty();
  });
  message.addEventListener("input", dirty);
  save.addEventListener("click", async () => {
    if (busy || !state || serialized() === clean) return;
    const opening = enabled.checked && !state.enabled;
    const title = opening ? "Apri le candidature" : "Aggiorna le candidature";
    const detail = opening
      ? "Il modulo pubblico e l’accettazione degli invii si attiveranno subito. Confermi l’apertura?"
      : "Aggiorna lo stato e il messaggio pubblico delle candidature. Confermi?";
    if (!await confirmAction(title, detail)) return;
    busy = true;
    dirty();
    try {
      apply(await studio("/applications", { method:"PUT", data:{ ...values(), version:state.version } }));
    } catch (error) {
      status.textContent = error.message;
    } finally {
      busy = false;
      dirty();
    }
  });
  return {
    onEnter: async () => {
      busy = true;
      dirty();
      try { apply(await studio("/applications")); }
      finally { busy = false; dirty(); }
    },
    beforeLeave: async () => {
      if (busy) return false;
      if (serialized() === clean) return true;
      if (!await confirmAction("Lascia le candidature", "Scartare le modifiche non salvate?")) return false;
      return true;
    },
  };
}
