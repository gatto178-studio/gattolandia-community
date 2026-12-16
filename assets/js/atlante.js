const cameras = [...document.querySelectorAll("[data-camera]")].map((section) => {
  const view = section.querySelector("[data-camera-view]");
  const image = section.querySelector("[data-camera-image]");
  const poster = image.src;
  const last = Number(section.dataset.frames) - 1;
  const reverse = section.hasAttribute("data-reverse");
  const first = reverse ? last : 0;
  const decoded = new Map();
  const unavailable = new Set();
  let active;
  let desired = first;
  let visible = first;

  section.classList.add("camera-ready");
  section.dataset.frame = String(first);

  function frameURL(index) {
    return poster.replace(/-\d{3}\.webp$/, "-" + String(index).padStart(3, "0") + ".webp");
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
    try {
      await new Promise((resolve, reject) => {
        frame.onload = resolve;
        frame.onerror = reject;
        frame.src = frameURL(index);
      });
      // Some WebKit versions reject decode() for a loaded off-screen image.
      if (frame.decode) await frame.decode().catch(() => {});
      decoded.set(index, frame);
      if (decoded.size > 12) decoded.delete(decoded.keys().next().value);
      show(index, frame.src);
    } catch {
      unavailable.add(index);
    } finally {
      active = undefined;
      requestFrame();
    }
  }

  function requestFrame() {
    if (desired === visible || unavailable.has(desired)) return;
    if (desired === first) show(first, poster);
    else if (decoded.has(desired)) show(desired, decoded.get(desired).src);
    else if (active === undefined) void load(desired);
  }

  return () => {
    const bounds = section.getBoundingClientRect();
    const top = Number.parseFloat(getComputedStyle(view).top) || 0;
    const distance = bounds.height - view.offsetHeight;
    if (distance <= 0 || bounds.bottom < 0 || bounds.top >= innerHeight) return;
    const progress = (top - bounds.top) / distance;
    const index = Math.max(0, Math.min(last, Math.round(progress * last)));
    desired = reverse ? last - index : index;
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
  window.visualViewport?.addEventListener("resize", refreshCameras, { passive: true });
  window.addEventListener("pageshow", refreshCameras);
  refreshCameras();
}
