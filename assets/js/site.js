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
  let selected = 0;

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
    if (announce) {
      status.textContent = stage.querySelector("h2").textContent + ". " + stage.querySelector(".eyebrow").textContent;
    }
  }

  function syncHash() {
    const index = stages.findIndex((stage) => "#" + stage.id === location.hash);
    select(Math.max(index, 0), roadmap.hasAttribute("data-ready"));
  }

  function openStage(index) {
    const hash = "#" + stages[index].id;
    if (location.hash !== hash) {
      history.pushState(null, "", hash);
    }
    select(index, true);
  }

  links.forEach((link) => {
    link.addEventListener("click", (event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) {
        return;
      }
      event.preventDefault();
      openStage(stages.findIndex((stage) => "#" + stage.id === link.hash));
      stages[selected].focus({ preventScroll: true });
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
if (location.hostname === "127.0.0.1") {
  for (const link of document.querySelectorAll("[data-subscribe]")) link.href = "/iscrizioni/";
}

const scene = document.querySelector(".hero-sequence");
if (scene && !CSS.supports("(animation-timeline: view()) and (animation-range: contain 0px contain 1px)")) {
  const bands = ["scene-quarter", "scene-half", "scene-three-quarters", "scene-end"];
  scene.classList.add("scene-banded");
  let previous = -1;
  function updateSceneBand() {
    const distance = scene.offsetHeight - scene.firstElementChild.offsetHeight;
    const progress = distance > 0 ? -scene.getBoundingClientRect().top / distance : 0;
    const band = Math.max(0, Math.min(4, Math.round(progress * 4)));
    if (previous === band) return;
    if (previous > 0) scene.classList.remove(bands[previous - 1]);
    if (band > 0) scene.classList.add(bands[band - 1]);
    previous = band;
  }
  window.addEventListener("scroll", updateSceneBand, { passive: true });
  window.addEventListener("resize", updateSceneBand, { passive: true });
  updateSceneBand();
}
