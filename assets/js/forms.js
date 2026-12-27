const local = location.hostname === "127.0.0.1";
const apiBase = local ? location.origin
  : "https://api-gattolandia.gattogamer178.it";

const publicOrigin = "https://gattolandia.gattogamer178.it";
const referencePattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

function guideApplication(form) {
  const groups = [["discord","github","age"],["interest","interestOther"],["agent","agentOther","motivation"]];
  const steps = document.querySelectorAll(".steps li");
  const heading = document.querySelector("#step-count");
  const submit = form.querySelector("[type=submit]");
  const back = document.createElement("button");
  const review = document.createElement("dl");
  back.type = "button";
  back.className = "button outline";
  back.textContent = "Indietro";
  submit.before(review, back);
  let current = 0;
  form.noValidate = true;
  function show(index, focus = true) {
    current = index;
    review.replaceChildren();
    review.hidden = index !== 3;
    groups.forEach((names,i) => names.forEach(name => {
      const field = form.elements[name];
      const label = field.closest("label");
      const extra = name.endsWith("Other") && !field.required;
      label.hidden = i !== index || extra;
      if (!review.hidden && !extra) {
        const term = document.createElement("dt"), value = document.createElement("dd");
        term.textContent = Array.from(label.childNodes).filter(node => node.nodeType === Node.TEXT_NODE).map(node => node.textContent).join("").trim();
        value.textContent = field.type === "checkbox" ? "Confermato" : field.value;
        review.append(term, value);
      }
    }));
    form.querySelector("#motivazione-esempio").hidden = index !== 2;
    steps.forEach((step,i) => step.toggleAttribute("data-selected",index === i));
    heading.textContent = "Passo " + (index + 1) + " di 4";
    heading.nextElementSibling.textContent = steps[index].textContent;
    back.hidden = !index;
    submit.textContent = index === 3 ? "Invia candidatura" : "Continua →";
    if (focus) heading.nextElementSibling.focus();
  }
  back.onclick = () => show(current-1);
  form.addEventListener("reset", () => queueMicrotask(() => show(0,false)));
  form.addEventListener("submit", event => {
    const invalid = groups.findIndex(names => names.some(name => !form.elements[name].validity.valid));
    if (invalid >= 0 && invalid <= current) {
      if (current !== invalid) show(invalid);
      form.reportValidity();
    } else if (current === 3) return;
    else show(current+1);
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  show(0,false);
}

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
  let bugOutcomeUnknown = false;
  let bugPostStarted = false;
  const bugUnknownKey = "gattolandia-public-bug-outcome-unknown";

  function showPublicIssuesLink() {
    const link = document.createElement("a");
    link.href = "https://github.com/gatto178-studio/gattolandia-community/issues";
    link.textContent = "Controlla le issue pubbliche";
    link.rel = "noreferrer";
    status.append(" ", link);
  }

  async function responseData(response) {
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (form.dataset.form === "application" && response.status === 503 && typeof data.error === "string") {
        throw new Error(data.error);
      }
      if (form.dataset.form === "bug" && response.status === 503) {
        throw new Error("Il modulo non è disponibile al momento. Riprova più tardi.");
      }
      if (response.status === 400 && typeof data.error === "string") throw new Error(data.error);
      if (response.status === 429) throw new Error("Hai fatto diversi tentativi. Aspetta qualche minuto e riprova.");
      if (response.status === 409 && form.dataset.form === "bug") {
        const error = new Error(typeof data.error === "string" ? data.error : "Esito non confermato.");
        error.uncertain = true;
        throw error;
      }
      if (response.status === 409) throw new Error("Ricarica la pagina prima di riprovare con dati diversi.");
      const error = new Error(form.dataset.form === "bug" && response.status !== 404 && typeof data.error === "string"
        ? data.error : "Il modulo è temporaneamente indisponibile. Riprova più tardi.");
      error.uncertain = data.uncertain === true;
      throw error;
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
    if (busy || bugOutcomeUnknown) return;
    bugPostStarted = false;

    const fields = Object.fromEntries(new FormData(form));
    const { website } = fields;
    delete fields.website;
    if (form.dataset.form === "application") fields.age = fields.age === "on";
    if (form.dataset.form === "bug") fields.publicAcknowledged = fields.publicAcknowledged === "on";
    const serialized = JSON.stringify(fields);
    if (attempt?.serialized !== serialized) attempt = { serialized, key: crypto.randomUUID() };

    busy = true;
    const button = form.querySelector("[type=submit]");
    button.setAttribute("aria-disabled", "true");
    status.textContent = "Invio in corso…";
    try {
      let check = await (challenge || startChallenge());
      if (check.error || Date.now() - check.time > 18 * 60_000) check = await startChallenge();
      if (check.error) throw check.error;
      const wait = 1250 - (Date.now() - check.time);
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      bugPostStarted = form.dataset.form === "bug";
      if (bugPostStarted) {
        try { sessionStorage.setItem(bugUnknownKey, "1"); } catch { /* in-memory guard remains active */ }
      }
      const response = await responseData(await fetch(endpoint, {
        method: "POST", credentials: "omit", signal: AbortSignal.timeout(8000),
        headers: { "Content-Type": "application/json", "Idempotency-Key": attempt.key },
        body: JSON.stringify({ fields, website, challenge: check.data.challenge }),
      }));
      if (form.dataset.form === "bug") {
        if (typeof response.issue !== "string" ||
            !/^https:\/\/github\.com\/gatto178-studio\/gattolandia-community\/issues\/[1-9]\d*$/.test(response.issue)) {
          const error = new Error("La segnalazione non è confermata. Controlla le issue pubbliche prima di riprovare.");
          error.uncertain = true;
          throw error;
        }
        status.textContent = response.simulated ? "Issue simulata: " : "Issue pubblica creata: ";
        const issue = document.createElement("a");
        issue.href = response.issue;
        issue.textContent = "Apri la segnalazione";
        issue.rel = "noreferrer";
        status.append(issue);
        try { sessionStorage.removeItem(bugUnknownKey); } catch { /* storage may be unavailable */ }
      } else {
        if (!referencePattern.test(response.reference || "")) {
          throw new Error("Non abbiamo potuto confermare il salvataggio. Riprova con gli stessi dati.");
        }
        status.textContent = (simulated ? "Richiesta di prova ricevuta. " : "Richiesta ricevuta e salvata. ") +
          "L’invio ai destinatari è in coda e la consegna non è ancora confermata. Riferimento " + response.reference;
      }
      if (Object.entries(fields).every(([name, value]) => typeof value === "boolean"
        ? form.elements[name].checked === value : form.elements[name].value === value)) form.reset();
      attempt = undefined;
    } catch (error) {
      const detail = error instanceof TypeError || error.name === "TimeoutError" ? "Servizio temporaneamente irraggiungibile." : error.message;
      const applicationClosed = form.dataset.form === "application" && detail.startsWith("Le candidature");
      if (applicationClosed) form.querySelector("fieldset").disabled = true;
      status.textContent = form.dataset.form === "bug" && !bugPostStarted &&
        (error instanceof TypeError || error.name === "TimeoutError")
        ? "Invio non avviato: il servizio non risponde. Riprova più tardi."
        : applicationClosed
          ? detail + " Nessun dato è stato salvato."
        : "Ricezione non confermata. " + detail;
      if (form.dataset.form === "bug" && bugPostStarted && (error.uncertain || error instanceof TypeError || error.name === "TimeoutError")) {
        bugOutcomeUnknown = true;
        button.disabled = true;
        status.textContent = "Esito non confermato. Per evitare un doppio invio, non riprovare da questo modulo; controlla le issue pubbliche oppure usa il percorso GitHub manuale.";
        try { sessionStorage.setItem(bugUnknownKey, "1"); } catch { /* in-memory guard remains active */ }
        showPublicIssuesLink();
      } else if (form.dataset.form === "bug" && bugPostStarted) {
        try { sessionStorage.removeItem(bugUnknownKey); } catch { /* storage may be unavailable */ }
      }
    } finally {
      challenge = undefined;
      busy = false;
      button.removeAttribute("aria-disabled");
    }
  });

  if (form.dataset.form === "application") guideApplication(form);
  ui.disabled = false;
  status.textContent = simulated ? "Modalità locale. Usa solo dati fittizi." : "";
  if (form.dataset.form === "bug") {
    try { bugOutcomeUnknown = sessionStorage.getItem(bugUnknownKey) === "1"; } catch { /* session storage may be unavailable */ }
    if (bugOutcomeUnknown) {
      const button = form.querySelector("[type=submit]");
      button.disabled = true;
      status.textContent = "Un invio precedente non ha avuto conferma. Non inviare di nuovo; controlla prima le issue pubbliche.";
      showPublicIssuesLink();
    }
  }
}

const flowStatuses = [...document.querySelectorAll("[data-flow-status]")];

function reportAvailability(message) {
  for (const status of flowStatuses) {
    // Preserve the alternative contact link, where present.
    const alternative = status.querySelector("a");
    status.textContent = message;
    if (alternative) status.append(" Contatto: ", alternative, ".");
  }
  const form = document.querySelector('[data-form="application"]');
  const formStatus = form?.querySelector(".form-status");
  if (form) form.querySelector("fieldset").disabled = true;
  if (formStatus) formStatus.textContent = message;
}

async function checkAvailability() {
  if (!flowStatuses.length || (!local && location.origin !== publicOrigin)) return;
  reportAvailability("Stiamo verificando la disponibilità.");
  let response;
  try {
    response = await fetch(apiBase + "/api/public/availability", {
      credentials: "omit", redirect: "error", signal: AbortSignal.timeout(6000),
    });
  } catch {
    reportAvailability("Il servizio non risponde. Riprova più tardi.");
    return;
  }
  if (!response.ok || !response.headers.get("Content-Type")?.includes("application/json")) {
    reportAvailability("Non riusciamo a verificare lo stato. Riprova più tardi.");
    return;
  }
  const state = await response.json().catch(() => null);
  if (state?.simulated !== local ||
      !["application", "suggestion", "newsletter", "bug"].every((key) => typeof state[key] === "boolean") ||
      typeof state.applicationMessage !== "string") {
    reportAvailability("Non riusciamo a verificare lo stato. Riprova più tardi.");
    return;
  }

  for (const status of flowStatuses) {
    const kind = status.dataset.flowStatus;
    if (kind === "application") {
      const applicationForm = document.querySelector('[data-form="application"]');
      const publicMessage = state.applicationMessage || "Le candidature apriranno il 7 gennaio 2027.";
      if (!state.application) {
        const alternative = status.querySelector("a");
        status.textContent = publicMessage;
        if (alternative) status.append(" Contatto: ", alternative, ".");
        applicationForm.querySelector("fieldset").disabled = true;
        applicationForm.querySelector(".form-status").textContent = publicMessage;
        continue;
      }
      enableForm(applicationForm, state.simulated);
      const alternative = status.querySelector("a");
      status.textContent = state.simulated ? "Modalità di prova. Usa solo dati fittizi." : state.applicationMessage;
      if (alternative) status.append(" Contatto: ", alternative, ".");
      document.querySelector("#candidatura").hidden = false;
      document.querySelector("[data-form-entry]").hidden = false;
      continue;
    }
    if (!state[kind]) {
      const alternative = status.querySelector("a");
      status.textContent = kind === "newsletter" ? "Le iscrizioni sono chiuse al momento." :
        "Il modulo è chiuso al momento.";
      if (alternative) status.append(" Contatto: ", alternative, ".");
      continue;
    }
    const template = document.querySelector(`[data-form-template="${kind}"]`);
    if (template) {
      const content = template.content.cloneNode(true);
      enableForm(content.querySelector("[data-form]"), state.simulated);
      template.replaceWith(content);
    }
    status.textContent = local ? "Modalità di prova. Usa solo dati fittizi." :
      kind === "newsletter" ? "Iscrizioni aperte." : "Modulo aperto.";
    if (kind === "application") {
      document.querySelector("#candidatura").hidden = false;
      document.querySelector("[data-form-entry]").hidden = false;
    } else if (kind === "newsletter") {
      const link = document.querySelector("[data-subscribe]");
      link.href = apiBase + "/iscrizioni/";
      link.hidden = false;
      if (!local) link.textContent = "Iscriviti con Discord";
    }
  }
}

checkAvailability().catch(() => reportAvailability("Non riusciamo a verificare lo stato. Riprova più tardi."));
