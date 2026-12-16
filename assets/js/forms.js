const local = location.hostname === "127.0.0.1";
const apiBase = local ? location.origin
  : "https://api-gattolandia.gattogamer178.it";

const publicOrigin = "https://gattolandia.gattogamer178.it";
const referencePattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

function enableForm(form, simulated) {
  for (const select of form.querySelectorAll("[data-other]")) {
    const field = form.elements[select.dataset.other];
    const label = field.closest("label");
    function toggle() {
      const shown = select.value === "Altro";
      label.hidden = !shown;
      field.required = shown;
      if (!shown) field.value = "";
    }
    select.addEventListener("change", toggle);
    form.addEventListener("reset", () => queueMicrotask(toggle));
    toggle();
  }
  const ui = form.querySelector("fieldset");
  const status = form.querySelector(".form-status");
  const endpoint = apiBase + "/api/forms/" + form.dataset.form;
  let challenge;
  let attempt;
  let busy = false;

  async function responseData(response) {
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 400 && typeof data.error === "string") throw new Error(data.error);
      if (response.status === 429) throw new Error("Hai fatto diversi tentativi. Aspetta qualche minuto e riprova.");
      if (response.status === 409) throw new Error("Ricarica la pagina prima di riprovare con dati diversi.");
      throw new Error("Il modulo è temporaneamente indisponibile. Riprova più tardi.");
    }
    if (data?.simulated !== simulated) throw new Error("Il modulo è temporaneamente indisponibile.");
    return data;
  }

  function startChallenge() {
    const request = fetch(endpoint, { credentials: "omit", signal: AbortSignal.timeout(6000) })
      .then(responseData).then((data) => {
        if (typeof data.challenge !== "string" || !data.challenge) throw new Error("Non è stato possibile preparare l’invio. Riprova.");
        return { data, time: Date.now() };
      })
      .catch((error) => ({ error }));
    challenge = request;
    return request;
  }

  form.addEventListener("focusin", () => { if (!challenge) startChallenge(); });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy) return;

    const fields = Object.fromEntries(new FormData(form));
    const { website } = fields;
    delete fields.website;
    if (form.dataset.form === "application") fields.age = fields.age === "on";
    const serialized = JSON.stringify(fields);
    if (attempt?.serialized !== serialized) attempt = { serialized, key: crypto.randomUUID() };

    busy = true;
    const button = form.querySelector("button");
    button.setAttribute("aria-disabled", "true");
    status.textContent = "Invio in corso…";
    try {
      let check = await (challenge || startChallenge());
      if (check.error || Date.now() - check.time > 18 * 60_000) check = await startChallenge();
      if (check.error) throw check.error;
      const wait = 1250 - (Date.now() - check.time);
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      const response = await responseData(await fetch(endpoint, {
        method: "POST", credentials: "omit", signal: AbortSignal.timeout(8000),
        headers: { "Content-Type": "application/json", "Idempotency-Key": attempt.key },
        body: JSON.stringify({ fields, website, challenge: check.data.challenge }),
      }));
      if (!referencePattern.test(response.reference || "")) {
        throw new Error("Non abbiamo potuto confermare il salvataggio. Riprova con gli stessi dati.");
      }
      status.textContent = (simulated ? "Richiesta di prova ricevuta. " : "Richiesta ricevuta e salvata. ") +
        "La consegna ai destinatari è separata. Riferimento " + response.reference;
      if (Object.entries(fields).every(([name, value]) => name === "age"
        ? form.elements[name].checked === value : form.elements[name].value === value)) form.reset();
      attempt = undefined;
    } catch (error) {
      const detail = error instanceof TypeError || error.name === "TimeoutError" ? "Servizio temporaneamente irraggiungibile." : error.message;
      status.textContent = "Ricezione non confermata. " + detail;
    } finally {
      challenge = undefined;
      busy = false;
      button.removeAttribute("aria-disabled");
    }
  });

  ui.disabled = false;
  status.textContent = simulated ? "Modalità locale. Usa solo dati fittizi." : "";
}

async function checkAvailability() {
  if (!local && location.origin !== publicOrigin) return;
  const response = await fetch(apiBase + "/api/public/availability", {
    credentials: "omit", redirect: "error", signal: AbortSignal.timeout(6000),
  });
  if (!response.ok || !response.headers.get("Content-Type")?.includes("application/json")) return;
  const state = await response.json();
  if (state?.simulated !== local ||
      !["application", "suggestion", "newsletter"].every((key) => typeof state[key] === "boolean")) return;

  for (const template of document.querySelectorAll("[data-form-template]")) {
    const kind = template.dataset.formTemplate;
    if (state[kind] !== true) continue;
    const content = template.content.cloneNode(true);
    enableForm(content.querySelector("[data-form]"), state.simulated);
    template.replaceWith(content);
    document.querySelector(`[data-flow-status="${kind}"]`).textContent =
      local ? "Modulo simulato aperto. Usa solo dati fittizi." : "Modulo aperto.";
    if (kind === "application") {
      document.querySelector("#candidatura").hidden = false;
      document.querySelector("[data-form-entry]").hidden = false;
    }
  }
  const link = document.querySelector("[data-subscribe]");
  if (link && state.newsletter) {
    link.href = apiBase + "/iscrizioni/";
    link.hidden = false;
    document.querySelector('[data-flow-status="newsletter"]').textContent =
      local ? "Iscrizione simulata. Usa un profilo fittizio." : "Iscrizioni aperte.";
  }
}
checkAvailability().catch(() => { /* Keep unavailable states and alternatives visible. */ });
