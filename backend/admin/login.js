for (const button of document.querySelectorAll("[data-actor]")) {
  button.addEventListener("click", async () => {
    const status = document.querySelector("#login-status");
    try {
      const response = await fetch("/auth/local", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ actor: button.dataset.actor }),
      });
      if (response.ok) location.assign("/admin/");
      else status.textContent = (await response.json()).error;
    } catch {
      status.textContent = "Servizio locale non disponibile.";
    }
  });
}
