const cameras = [...document.querySelectorAll("[data-camera]")].map((section) => {
  const view = section.querySelector("[data-camera-view]");
  const image = section.querySelector("[data-camera-image]");
  const poster = image.src;
  const last = Number(section.dataset.frames) - 1;
  const reverse = section.hasAttribute("data-reverse");
  const first = reverse ? last : 0;
  const decoded = new Map();
  const unavailable = new Set();
  const loading = new Map();
  let desired = first;
  let visible = first;
  let direction = reverse ? -1 : 1;

  section.classList.add("camera-ready");
  section.dataset.frame = String(first);
  section.dataset.requested = String(first);

  function frameURL(index) {
    return poster.replace(/-\d{3}\.webp$/, "-" + String(index).padStart(3, "0") + ".webp");
  }

  function show(index, url) {
    if (desired !== index || visible === index) return;
    image.src = url;
    visible = index;
    section.dataset.frame = String(index);
  }

  function remember(index, frame) {
    decoded.delete(index);
    decoded.set(index, frame);
    while (decoded.size > 12) {
      const oldest = decoded.keys().next().value;
      if (oldest === desired || oldest === visible) {
        const keep = decoded.get(oldest);
        decoded.delete(oldest);
        decoded.set(oldest, keep);
      } else decoded.delete(oldest);
    }
  }

  async function load(index) {
    const frame = new Image();
    loading.set(index, frame);
    try {
      await new Promise((resolve, reject) => {
        frame.onload = resolve;
        frame.onerror = reject;
        frame.src = frameURL(index);
      });
      // Some WebKit versions reject decode() for a loaded off-screen image.
      if (frame.decode) await frame.decode().catch(() => {});
      if (frame.cancelled) return;
      remember(index, frame);
      show(index, frame.src);
    } catch {
      if (!frame.cancelled) unavailable.add(index);
    } finally {
      if (loading.get(index) === frame) loading.delete(index);
      schedule();
    }
  }

  function schedule() {
    if (desired === first) show(first, poster);
    else if (decoded.has(desired)) show(desired, decoded.get(desired).src);

    const wanted = [];
    for (let offset = 0; offset <= 4; offset += 1) {
      const index = desired + direction * offset;
      if (index >= 0 && index <= last) wanted.push(index);
    }
    const nearby = new Set(wanted);
    for (const [index, frame] of loading) {
      if (!nearby.has(index)) {
        frame.cancelled = true;
        frame.onload = null;
        frame.onerror = null;
        frame.removeAttribute("src");
        loading.delete(index);
      }
    }
    for (const index of wanted) {
      if (loading.size >= 5) break;
      if (!decoded.has(index) && !unavailable.has(index) && !loading.has(index)) {
        void load(index);
      }
    }
  }

  return () => {
    const bounds = section.getBoundingClientRect();
    const top = Number.parseFloat(getComputedStyle(view).top) || 0;
    const distance = bounds.height - view.offsetHeight;
    if (distance <= 0 || bounds.bottom < 0 || bounds.top >= innerHeight) return;
    const progress = (top - bounds.top) / distance;
    const index = Math.max(0, Math.min(last, Math.round(progress * last)));
    const next = reverse ? last - index : index;
    if (next !== desired) direction = Math.sign(next - desired);
    desired = next;
    section.dataset.requested = String(reverse ? last - index : index);
    schedule();
  };
});

const hero = document.querySelector("[data-hero-camera]");
if (hero) {
  const view = hero.querySelector("[data-camera-view]");
  const cave = hero.querySelector("[data-cutaway-cave]");
  const art = hero.querySelector(".hero-cutaway-art");
  let started = false;
  let ready = false;
  let revealStart = .47;

  hero.classList.add("camera-ready");
  const motion = () => art.getAnimations?.().find((animation) => animation.animationName === "hero-surface-advance");
  if (!motion()) hero.classList.remove("camera-ready");

  cameras.push(() => {
    const animation = motion();
    if (!animation) return;
    const bounds = hero.getBoundingClientRect();
    const distance = bounds.height - view.offsetHeight;
    if (distance <= 0 || bounds.bottom < 0 || bounds.top >= innerHeight) return;
    const top = Number.parseFloat(getComputedStyle(view).top) || 0;
    const progress = Math.max(0, Math.min(1, (top - bounds.top) / distance));
    animation.currentTime = Math.min(1, progress / .47) * 1000;

    if (!started) {
      started = true;
      cave.sizes = "(max-width: 688px) 85vw, 55vw";
      cave.srcset = cave.dataset.small + " 800w, " + cave.dataset.src + " 1402w";
      cave.src = cave.dataset.src;
      const available = () => {
        const current = hero.getBoundingClientRect();
        // Keep the frame still at decode time. A delayed image reveals from
        // the next available part of the scroll, or on the return journey.
        revealStart = Math.max(.47, Math.min(1, (top - current.top) / distance));
        ready = true;
        hero.classList.remove("camera-cave-unavailable");
      };
      cave.decode().then(available, () => hero.classList.add("camera-cave-unavailable"));
    }

    if (!ready) return;
    const index = Math.floor((progress - revealStart) * 55);
    if (progress <= .47) revealStart = .47;
    if (index <= 0) delete hero.dataset.cutaway;
    else hero.dataset.cutaway = index >= 12 ? "cave" : "blend-" + index;
  });
}

if (cameras.length) {
  let scheduled = false;
  function refreshCameras() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      cameras.forEach((update) => update());
    });
  }
  window.addEventListener("scroll", refreshCameras, { passive: true });
  window.addEventListener("resize", refreshCameras, { passive: true });
  window.visualViewport?.addEventListener("resize", refreshCameras, { passive: true });
  window.addEventListener("pageshow", refreshCameras);
  refreshCameras();
}
