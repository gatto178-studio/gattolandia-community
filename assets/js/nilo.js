// The poster stays underneath until a complete pair can be displayed.
const section = document.querySelector("#nilo");
const river = section.querySelector(".river");
const frames = river.querySelector(".frames");
const poster = frames.firstElementChild;
const hours = section.querySelectorAll(".hours span");
const pinned = section.firstElementChild;
const light = navigator.connection?.saveData || /2g/.test(navigator.connection?.effectiveType) || navigator.deviceMemory <= 2;
const cache = new Map();
const failed = new Set();
section.dataset.frame = "0";
let source, riverHeight, start, distance, pending, position = 0, target = 0, active = 0;

function request() {
  pending ||= requestAnimationFrame(paint);
}

function measure() {
  section.classList.toggle("running", !document.documentElement.hasAttribute("data-still"));
  start = Math.max(0, Math.round(section.getBoundingClientRect().top + scrollY - parseFloat(getComputedStyle(pinned).top)));
  riverHeight = pinned.offsetHeight;
  distance = section.offsetHeight - riverHeight;
  if (!distance) {
    river.style.removeProperty("--progress");
    hours.forEach(hour => hour.removeAttribute("data-current"));
    poster.style.removeProperty("opacity");
    frames.replaceChildren(poster);
    section.dataset.frame = "0";
    cache.clear();
    position = 0;
  }
  request();
}

function loadFrame(index) {
  if (active >= 2 || index < 0 || index > 27 || cache.has(index) || failed.has(index)) return;
  if (index === 0 && poster.naturalWidth) {
    cache.set(index, { image: poster, ready: true });
    return;
  }
  const image = new Image();
  image.alt = "";
  image.src = source.replace(/0(-m)?\.webp$/, index + "$1.webp");
  const entry = { image, ready: false };
  cache.set(index, entry);
  active++;
  image.decode().then(() => { entry.ready = true; }, () => {
    failed.add(index);
    cache.delete(index);
  }).finally(() => { active--; request(); });
}

function paint() {
  pending = 0;
  source ||= light ? poster.src.replace("0.webp","0-m.webp") : poster.currentSrc;
  if (!distance || !source) return;
  target = Math.max(0, Math.min(27, (scrollY - start) * 27 / distance));
  if (!target && !position && !cache.size) return;
  // A direct jump to a later section must not queue the entire sequence.
  if (scrollY > start + distance + riverHeight) {
    setAtmosphere(27);
    return;
  }
  const delta = target - position;
  const next = Math.abs(delta) < .02 || Math.abs(delta) > 5 ? target : position + Math.sign(delta) * Math.min(.72, Math.abs(delta) * .32);
  const a = Math.min(26, Math.floor(next));
  const b = a + 1;
  for (const key of cache.keys()) if (key < a - 1 || key > b + 1) cache.delete(key);
  for (const index of [a, b, delta < 0 ? a - 1 : b + 1, delta < 0 ? b + 1 : a - 1]) loadFrame(index);
  if (![a,b].every(i => cache.get(i)?.ready || failed.has(i))) return;
  const bottom = cache.get(a)?.image;
  const top = cache.get(b)?.image;
  if (bottom || top) {
    const pair = [bottom, top].filter(Boolean);
    if (frames.firstChild !== pair[0] || frames.lastChild !== pair.at(-1)) frames.replaceChildren(...pair);
    pair[0].style.opacity = 1;
    if (top && bottom) top.style.opacity = next - a;
  }
  position = next;
  setAtmosphere(position);
  section.dataset.frame = Math.round(next);
  const phase = next < 10 ? 0 : next < 13 ? 1 : next < 18 ? 2 : 3;
  hours.forEach((hour, i) => hour.toggleAttribute("data-current", i === phase));
  river.style.setProperty("--progress", position / 27);
  if (position !== target) request();
}
poster.addEventListener("load", request);
window.addEventListener("motionchange", measure);
new ResizeObserver(measure).observe(pinned);
window.addEventListener("resize", measure);
window.addEventListener("scroll", request, { passive: true });
measure();
