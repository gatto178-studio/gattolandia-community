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
  const cutaway = [...section.querySelectorAll(".hero-cutaway-art img")];
  let cutawayReady = false;
  let cutawayStarted = false;
  let cutawayArmed = false;
  let desired = first;
  let visible = first;
  let direction = reverse ? -1 : 1;

  section.classList.add("camera-ready");
  section.dataset.frame = String(first);
  section.dataset.requested = String(first);

  function frameURL(index) {
    return poster.replace(/-\d{3}\.webp$/, "-" + String(index).padStart(3, "0") + ".webp");
  }

  function updateHeroCutaway(index) {
    if (!cutawayArmed) return;
    if (index < 12) delete section.dataset.cutaway;
    else if (index < 15) section.dataset.cutaway = "entry-" + (index - 11);
    else if (index < 32) section.dataset.cutaway = "surface";
    else if (index < 43) section.dataset.cutaway = "blend-" + (index - 31);
    else section.dataset.cutaway = "cave";
  }

  function loadCutaway() {
    cutawayStarted = true;
    Promise.all(cutaway.map(async (layer) => {
      layer.sizes = "(max-width: 688px) 80vw, 52vw";
      layer.srcset = layer.dataset.small + " 800w, " + layer.dataset.src + " " + layer.getAttribute("width") + "w";
      layer.src = layer.dataset.src;
      await layer.decode();
    })).then(() => {
      cutawayReady = true;
      // The first scroll gesture may skip past the surface. Arm while
      // still at the start, but never replace a frame mid-section on load.
      if (Number(section.dataset.requested) < 12) cutawayArmed = true;
    }).catch(() => { /* Retain the loaded surface frames. */ });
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
    if (cutaway.length && cutawayArmed && desired >= 15) return;
    if (desired === first) show(first, poster);
    else if (decoded.has(desired)) show(desired, decoded.get(desired).src);

    const wanted = [];
    for (let offset = 0; offset <= 4; offset += 1) {
      const index = desired + direction * offset;
      if (index >= 0 && index <= last && (!cutaway.length || index < (cutawayArmed ? 15 : 12))) wanted.push(index);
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
    if (cutaway.length && !cutawayStarted) loadCutaway();
    if (cutawayReady && index < 12) cutawayArmed = true;
    const target = cutaway.length && !cutawayArmed ? Math.min(index, 11) : index;
    const next = reverse ? last - target : target;
    if (next !== desired) direction = Math.sign(next - desired);
    desired = next;
    section.dataset.requested = String(reverse ? last - index : index);
    updateHeroCutaway(desired);
    schedule();
  };
});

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
