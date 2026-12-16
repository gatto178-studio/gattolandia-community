const cameras = [...document.querySelectorAll("[data-camera]")].map((section) => {
  const view = section.querySelector("[data-camera-view]");
  const image = section.querySelector("[data-camera-image]");
  const poster = image.src;
  const last = Number(section.dataset.frames) - 1;
  const decoded = new Map();
  let active;
  let desired = 0;
  let visible = 0;
  let failed = false;

  section.classList.add("camera-ready");
  section.dataset.frame = "0";

  function frameURL(index) {
    return poster.replace(/-000\.webp$/, "-" + String(index).padStart(3, "0") + ".webp");
  }

  function show(index, url) {
    if (desired !== index || visible === index) return;
    image.src = url;
    visible = index;
    section.dataset.frame = String(index);
  }

  async function load(index) {
    active = index;
    const frame = new Image();
    frame.src = frameURL(index);
    try {
      await frame.decode();
      decoded.set(index, frame);
      // A short rewind is instant without retaining the whole film in memory.
      if (decoded.size > 12) decoded.delete(decoded.keys().next().value);
      show(index, frame.src);
    } catch {
      failed = true;
      desired = 0;
      show(0, poster);
      section.classList.remove("camera-ready");
    } finally {
      active = undefined;
      if (!failed && desired !== visible) requestFrame();
    }
  }

  function requestFrame() {
    if (desired === visible) return;
    if (desired === 0) show(0, poster);
    else if (decoded.has(desired)) show(desired, decoded.get(desired).src);
    else if (active === undefined) void load(desired);
  }

  return () => {
    if (failed) return;
    const bounds = section.getBoundingClientRect();
    const top = Number.parseFloat(getComputedStyle(view).top) || 0;
    const distance = bounds.height - view.offsetHeight;
    if (distance <= 0 || bounds.bottom < 0 || bounds.top >= innerHeight) return;
    const progress = (top - bounds.top) / distance;
    desired = Math.max(0, Math.min(last, Math.round(progress * last)));
    requestFrame();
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
  window.addEventListener("pageshow", refreshCameras);
  refreshCameras();
}
