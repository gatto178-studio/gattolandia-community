const menu = document.querySelector(".menu-toggle");

if (menu) {
  const header = menu.closest(".site-header");
  header.dataset.menuReady = "";
  menu.hidden = false;

  menu.addEventListener("click", () => {
    const expanded = menu.getAttribute("aria-expanded") === "true";
    menu.setAttribute("aria-expanded", String(!expanded));
  });

  header.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && menu.getAttribute("aria-expanded") === "true" && menu.offsetWidth) {
      menu.setAttribute("aria-expanded", "false");
      menu.focus();
    }
  });
}

function enableRoadmap(roadmap) {
  const stages = Array.from(roadmap.querySelectorAll(".stage"));
  const links = Array.from(roadmap.querySelectorAll('a[href^="#tappa-"]'));
  const toolbar = roadmap.querySelector(".stage-toolbar");
  const controls = Array.from(toolbar.querySelectorAll("button"));
  const counter = toolbar.querySelector("[data-counter]");
  const status = roadmap.querySelector("[data-stage-status]");
  const map = roadmap.querySelector(".route-map");
  const overview = roadmap.querySelector("[data-map-overview]");
  let selected = 0;

  function mapPoint(index) {
    if (index < 0) delete map.dataset.mapPoint;
    else map.dataset.mapPoint = String(index + 1);
    overview.setAttribute("aria-disabled", String(index < 0));
  }

  overview.hidden = false;
  overview.addEventListener("click", () => {
    if (overview.getAttribute("aria-disabled") === "true") return;
    if (stages.some((stage) => "#" + stage.id === location.hash)) {
      history.pushState(null, "", location.pathname + location.search);
    }
    syncHash();
  });
  map.addEventListener("focusin", (event) => {
    if (!map.dataset.mapPoint || !event.target.matches(".pin:focus-visible")) return;
    const pin = event.target.getBoundingClientRect();
    const area = map.getBoundingClientRect();
    if (pin.left < area.left || pin.right > area.right || pin.top < area.top || pin.bottom > area.bottom) {
      mapPoint(stages.findIndex((stage) => "#" + stage.id === event.target.hash));
    }
  });

  function select(index, announce = false) {
    selected = index;
    const stage = stages[index];
    const current = "#" + stage.id;
    stages.forEach((item) => { item.hidden = item !== stage; });
    links.forEach((link) => {
      if (link.hash === current) {
        link.setAttribute("aria-current", "location");
      } else {
        link.removeAttribute("aria-current");
      }
    });
    controls[0].setAttribute("aria-disabled", String(index === 0));
    controls[1].setAttribute("aria-disabled", String(index === stages.length - 1));
    counter.textContent = String(index + 1).padStart(2, "0");
    const title = stage.querySelector("h2").textContent;
    const label = location.hash === current ? "Selezionata" : "In evidenza";
    const message = label + " · " + title;
    if (announce || status.textContent !== message) status.textContent = message;
  }

  function syncHash() {
    const index = stages.findIndex((stage) => "#" + stage.id === location.hash);
    select(Math.max(index, 0), roadmap.hasAttribute("data-ready"));
    mapPoint(index);
  }

  function openStage(index) {
    const hash = "#" + stages[index].id;
    if (location.hash !== hash) {
      history.pushState(null, "", hash);
    }
    select(index, true);
    mapPoint(index);
  }

  links.forEach((link) => {
    link.addEventListener("click", (event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) {
        return;
      }
      event.preventDefault();
      openStage(stages.findIndex((stage) => "#" + stage.id === link.hash));
      const detail = stages[selected];
      detail.focus({ preventScroll: true });
      const title = detail.querySelector("h2");
      const firstLine = title.nextElementSibling;
      const bounds = title.getBoundingClientRect();
      if (bounds.top < 0 || firstLine.getBoundingClientRect().bottom > innerHeight) {
        title.scrollIntoView({ block: "center" });
      }
    });
  });

  controls.forEach((button) => {
    button.addEventListener("click", () => {
      if (button.getAttribute("aria-disabled") !== "true") {
        openStage(selected + Number(button.dataset.step));
      }
    });
  });

  syncHash();
  roadmap.dataset.ready = "";
  toolbar.hidden = false;
  window.addEventListener("hashchange", syncHash);
  window.addEventListener("popstate", syncHash);
}

const roadmap = document.querySelector("[data-roadmap]");
const homeMap = document.querySelector("[data-home-map]");
if (roadmap) enableRoadmap(roadmap);
else if (homeMap && /^https?:$/.test(location.protocol)) {
  fetch("roadmap.html", { mode: "same-origin", credentials: "omit" }).then(async (response) => {
    if (!response.ok) return;
    const template = document.createElement("template");
    template.innerHTML = await response.text();
    const map = template.content.querySelector("[data-roadmap]");
    const focus = template.content.querySelector("[data-weekly]");
    if (map) {
      homeMap.replaceChildren(map);
      enableRoadmap(map);
    }
    if (focus) {
      focus.removeAttribute("id");
      document.querySelector("[data-home-focus]").replaceChildren(focus);
    }
  }).catch(() => { /* Keep the fallback links reachable. */ });
}
const latest = document.querySelector("[data-latest-update]");
if (latest?.firstElementChild?.matches("a") && /^https?:$/.test(location.protocol)) {
  fetch("roadmap.html", { mode: "same-origin", credentials: "omit" }).then(async (response) => {
    if (!response.ok) return;
    const source = new DOMParser().parseFromString(await response.text(), "text/html");
    const focus = source.querySelector("[data-weekly]");
    if (!focus) return;
    focus.querySelector(".eyebrow")?.remove();
    const title = document.createElement("h3");
    title.textContent = focus.querySelector("h2").textContent;
    focus.querySelector("h2").replaceWith(title);
    latest.replaceChildren(...focus.children);
  }).catch(() => { /* Keep the fallback link. */ });
}

const galleries = document.querySelectorAll(".concept-gallery, [data-gallery-estuary], [data-gallery-diary]");
if (galleries.length && typeof HTMLDialogElement !== "undefined" && HTMLDialogElement.prototype.showModal) {
  const box = document.createElement("dialog");
  box.className = "gallery-lightbox";
  box.setAttribute("aria-label", "Immagine della Galleria");
  const form = document.createElement("form");
  form.method = "dialog";
  const close = document.createElement("button");
  close.setAttribute("aria-label", "Chiudi immagine");
  close.type = "submit";
  close.textContent = "×";
  form.append(close);
  const figure = document.createElement("figure");
  const picture = document.createElement("img");
  const caption = document.createElement("figcaption");
  figure.append(picture, caption);
  box.append(form, figure);
  document.body.append(box);

  let opener;
  box.addEventListener("close", () => {
    picture.removeAttribute("src");
    opener?.focus({ preventScroll: true });
  });

  for (const gallery of galleries) gallery.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest("figure a[href]");
    const thumb = link?.querySelector("img");
    if (!thumb) return;
    event.preventDefault();
    opener = link;
    picture.src = link.href;
    picture.alt = thumb.alt;
    caption.textContent = link.closest("figure").querySelector("figcaption")?.textContent || "";
    box.showModal();
    close.focus();
  });
}
