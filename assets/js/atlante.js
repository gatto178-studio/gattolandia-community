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
    if (!cutawayReady) return;
    if (index < 12) delete section.dataset.cutaway;
    else if (index < 15) section.dataset.cutaway = "entry-" + (index - 11);
    else if (index < 34) section.dataset.cutaway = "surface";
    else if (index < 41) section.dataset.cutaway = "blend-" + (index - 33);
    else section.dataset.cutaway = "cave";
  }

  if (cutaway.length) {
    Promise.all(cutaway.map(async (layer) => {
      layer.src = layer.dataset.src;
      await layer.decode();
    })).then(() => {
      cutawayReady = true;
      updateHeroCutaway(desired);
    }).catch(() => { /* Keep the original frame sequence if either concept fails. */ });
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
    section.dataset.requested = String(desired);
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
