const menu = document.querySelector(".menu-toggle");

if (menu) {
  const header = menu.closest(".site-header");
  header.dataset.menuReady = "";
  menu.hidden = false;
  header.querySelectorAll("nav a").forEach(link => link.addEventListener("click", () => menu.setAttribute("aria-expanded", "false")));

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

  let opener, current, touch;
  caption.setAttribute("aria-live", "polite");
  function show(link) {
    current = link;
    picture.src = link.href;
    picture.alt = link.querySelector("img").alt;
    const label = link.closest("figure").querySelector("figcaption");
    caption.textContent = label?.innerText.replaceAll("\n", " · ") || picture.alt;
    if (!document.documentElement.hasAttribute("data-still")) {
      picture.animate?.([{opacity:.7},{opacity:1}], {duration:220,easing:"ease-out"});
    }
  }
  function move(step) {
    const links = [...galleries].flatMap(group => [...group.querySelectorAll("figure a[href]")])
      .filter(link => link.querySelector("img") && link.getClientRects().length);
    if (links.length) show(links[(links.indexOf(current) + step + links.length) % links.length]);
  }
  for (const step of [-1, 1]) {
    const button = document.createElement("button");
    button.textContent = step < 0 ? "←" : "→";
    button.setAttribute("aria-label", step < 0 ? "Precedente" : "Successiva");
    button.onclick = () => move(step);
    box.append(button);
  }
  box.addEventListener("keydown", event => {
    if (event.key === "ArrowLeft") move(-1);
    if (event.key === "ArrowRight") move(1);
  });
  box.addEventListener("touchstart", e => { touch = e.touches.length === 1 ? e.touches[0] : null; }, { passive: true });
  box.addEventListener("touchend", e => {
    if (!touch) return;
    const dx = touch.clientX - e.changedTouches[0].clientX;
    if (Math.abs(dx) > Math.max(50, Math.abs(touch.clientY - e.changedTouches[0].clientY))) move(Math.sign(dx));
  });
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
    show(link);
    box.showModal();
    close.focus();
  });
}

if (location.pathname.endsWith("/segui.html")) {
  const section = ["#avvisi-titolo", "#archivio", "#articoli"].includes(location.hash) ? location.hash : "#ultimo";
  location.replace("diario.html" + location.search + section);
}
function openPhase() {
  if (/^#tappa-\d+$/.test(location.hash)) document.getElementById(location.hash.slice(1))?.setAttribute("open", "");
}
openPhase();
window.addEventListener("hashchange", openPhase);

function filters(bar, items, category, all) {
  const values = [all, ...new Set(items.map(category))];
  for (const value of values) {
    const control = document.createElement("button");
    control.textContent = value;
    control.setAttribute("aria-pressed", String(value === all));
    control.onclick = () => {
      for (const button of bar.children) button.setAttribute("aria-pressed", String(button === control));
      for (const item of items) item.hidden = value !== all && category(item) !== value;
    };
    bar.append(control);
  }
}
const journalNav = document.querySelector("nav.filters");
if (journalNav) {
  function markSection() {
    for (const link of journalNav.children) {
      if (link.hash === (location.hash || "#ultimo")) link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
    }
  }
  window.addEventListener("hashchange", markSection);
  markSection();
}
const galleryBar = document.querySelector("[data-filters]");
if (galleryBar) {
  const groups = [...document.querySelectorAll(".mosaic figure, .mosaic ~ section")];
  for (const group of groups) if (!group.querySelector("figure") && !group.dataset.kind) group.hidden = true;
  filters(galleryBar, groups.filter(group => !group.hidden), item => item.dataset.kind || item.querySelector("h2").textContent, "Tutte");
}
const archive = document.querySelector(".diary-archive");
if (archive) {
  const bar = document.createElement("div");
  bar.className = "filters";
  archive.querySelector("ol").before(bar);
  filters(bar, [...archive.querySelectorAll("li")], item => item.querySelector(".diary-category")?.textContent || "Senza categoria", "Tutti");
}

if ("IntersectionObserver" in window) {
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) if (entry.isIntersecting) {
      entry.target.classList.add("arrived");
      observer.unobserve(entry.target);
    }
  });
  document.querySelectorAll(".band > h2, .mosaic figure, .phase").forEach(el => observer.observe(el));
}

// The explicit site preference takes precedence on machines reporting reduced motion.
const contents = document.querySelector(".contents");
if (contents && matchMedia("(max-width:76rem)").matches) contents.open = false;
const root = document.documentElement;
const motionButton = document.querySelector(".motion");
const homeScene = document.querySelector("#nilo");
const skies = [
  [0,[235,235,216],[255,250,231],[255,192,128]],
  [8,[211,195,162],[239,220,184],[236,165,99]],
  [11,[68,51,48],[86,64,58],[255,194,132]],
  [15,[6,21,34],[16,39,57],[162,226,217]],
  [18,[9,25,39],[19,41,57],[177,224,220]],
  [24,[40,55,49],[55,73,62],[255,193,128]],
  [27,[8,26,30],[19,45,48],[255,192,128]],
];
let lastTone;
function setAtmosphere(position) {
  const phase = root.hasAttribute("data-still") ? 27 : Math.round(position*8)/8;
  if (lastTone === phase) return;
  lastTone = phase;
  const i = skies.findIndex(sky => sky[0] >= phase);
  const a = skies[Math.max(0,i-1)], b = skies[i];
  const weight = (phase-a[0])/(b[0]-a[0] || 1);
  function mix(column) {
    return a[column].map((v,j) => Math.round(v+(b[column][j]-v)*weight));
  }
  const ground = mix(1);
  const bright = ground[1] >= 118;
  root.toggleAttribute("data-day",bright);
  root.toggleAttribute("data-twilight",ground[1] >= 80 && ground[1] <= 170);
  for (const [key,value] of [["night",ground],["surface",mix(2)],["action",mix(3)]]) {
    root.style.setProperty("--"+key,"rgb("+value.join(",")+")");
  }
}

let pageLength = 1, themeFrame;
function syncTheme() {
  themeFrame = 0;
  if (!homeScene) {
    const fraction = Math.min(1, Math.max(0,scrollY/pageLength));
    // Cover, copper dusk, deep night, then the dawn palette in the footer.
    setAtmosphere(fraction < .3 ? 27 - fraction * (16/.3) : 11 + (fraction-.3) * (16/.7));
  }
}
function preference(still) {
  root.toggleAttribute("data-still",still);
  motionButton.setAttribute("aria-pressed",String(still));
  motionButton.firstElementChild.textContent = still ? "▶" : "Ⅱ";
  motionButton.lastElementChild.textContent = still ? "Attiva animazioni" : "Riduci animazioni";
  motionButton.setAttribute("aria-label",motionButton.lastElementChild.textContent);
  motionButton.title = motionButton.lastElementChild.textContent;
  setAtmosphere(homeScene ? 0 : 27);
  syncTheme();
  window.dispatchEvent(new Event("motionchange"));
}
if (motionButton) {
  let still = false;
  try { still = localStorage.getItem("gatto-motion") === "still"; } catch { /* storage unavailable */ }
  motionButton.hidden = false;
  preference(still);
  motionButton.onclick = () => {
    const off = !root.hasAttribute("data-still");
    const start = homeScene?.offsetTop;
    const before = homeScene?.offsetHeight;
    preference(off);
    if (homeScene && scrollY > start) {
      const after = homeScene.offsetHeight;
      window.scrollTo({top: scrollY >= start+before ? scrollY+after-before : 0, behavior:"instant"});
    }
    try { localStorage.setItem("gatto-motion", off ? "still" : "full"); } catch { /* session only */ }
  };
  if (!homeScene) {
    new ResizeObserver(() => {
      pageLength = Math.max(1,document.body.offsetHeight-innerHeight);
      syncTheme();
    }).observe(document.body);
    window.addEventListener("scroll", () => { themeFrame ||= requestAnimationFrame(syncTheme); }, { passive:true });
  }
}
