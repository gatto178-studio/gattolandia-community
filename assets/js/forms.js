const local = location.hostname === "127.0.0.1";
const apiBase = local ? location.origin
  : "https://api-gattolandia.gattogamer178.it";

for (const form of document.querySelectorAll("[data-form]")) {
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
    if (!response.ok) throw new Error(data.error || "Il servizio non è disponibile.");
    return data;
  }

  function startChallenge() {
    const request = fetch(endpoint, { credentials: "omit", signal: AbortSignal.timeout(6000) })
      .then(responseData).then((data) => ({ data, time: Date.now() }))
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
      status.textContent = (response.simulated ? "Invio di prova registrato. " : "Invio registrato. ") + "Riferimento " + response.reference;
      if (Object.entries(fields).every(([name, value]) => name === "age"
        ? form.elements[name].checked === value : form.elements[name].value === value)) form.reset();
      attempt = undefined;
    } catch (error) {
      const detail = error instanceof TypeError || error.name === "TimeoutError" ? "Servizio temporaneamente irraggiungibile." : error.message;
      status.textContent = "Invio non riuscito. " + detail;
    } finally {
      challenge = undefined;
      busy = false;
      button.removeAttribute("aria-disabled");
    }
  });

  ui.disabled = false;
  status.textContent = local ? "Modalità locale. Usa solo dati fittizi." : "";
}
