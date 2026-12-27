// Riferimenti cartografici 0.0.9, Dati/vette.json e LEGGIMI.json.
const landmarks = {"Irberg": [0, 0], "Jabal Marrah": [1561, 31626], "Tahat": [-14477, 22287], "Jebel Toubkal": [-26000, 14788], "Kenya": [12757, 42950], "Kilimanjaro": [12803, 45459], "Fuji": [96998, 4385], "Everest": [52555, 11824], "Cerro Aconcagua": [-81928, 66464]};

for (const atlas of document.querySelectorAll(".atlas")) {
  const view = atlas.querySelector(".viewport");
  const map = view.querySelector(".base-map");
  const layer = view.querySelector(".tiles");
  const pin = view.querySelector(".spawn");
  const target = view.querySelector(".target-pin");
  const coords = atlas.querySelector(".coords");
  const places = [...atlas.querySelectorAll("[data-view]")];
  const [plus, minus, reset] = atlas.querySelectorAll(".zoom button");
  const search = atlas.querySelector(".lookup");
  const info = atlas.querySelector(".geo");
  const tiles = new Map(), touches = new Map();
  const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
  let width, height, fit, scale = 1, cx = 6400, cy = 5600, frame, tween, point;
  let left, top, unit, bounds, visible = false;

  // All positions use pixels of the clean 12800 × 11200 raster.
  const blocks = (x, y) => [Math.round(x * 25 - 182000), Math.round(y * 25 - 120000)];
  const label = ([x,z]) => "X " + x + " · Z " + z;
  function place(el, x, y, w, h) {
    el.style.transform = "translate(" + x + "px," + y + "px)";
    if (w) {
      el.style.width = w + "px";
      el.style.height = h + "px";
    }
  }

  function draw() {
    frame = 0;
    unit = fit * scale;
    const halfX = Math.min(6400, width / (2 * unit));
    const halfY = Math.min(5600, height / (2 * unit));
    cx = clamp(cx, halfX, 12800-halfX);
    cy = clamp(cy, halfY, 11200-halfY);
    left = width/2 - cx * unit;
    top = height/2 - cy * unit;
    place(map, left, top, unit*12800, unit*11200);
    place(pin, left+7280*unit, top+4800*unit);
    pin.hidden = false;
    target.hidden = !point;
    if (point) place(target, left+point[0]*unit, top+point[1]*unit);
    coords.textContent = label(blocks(cx,cy));
    atlas.querySelector(".islet img").hidden = scale > 2;
    plus.disabled = scale >= 96;
    minus.disabled = scale <= 1;
    const wanted = new Set();
    function paintTiles(level, factor, ox, oy, w, h) {
      const px = unit / factor;
      const x0 = left + unit * ox, y0 = top + unit * oy;
      const startX = Math.max(0, Math.floor(-x0 / (800*px)));
      const startY = Math.max(0, Math.floor(-y0 / (800*px)));
      const endX = Math.min(w, (width-x0)/px);
      const endY = Math.min(h, (height-y0)/px);
      for (let y = startY; y*800 < endY; y++) {
        for (let x = startX; x*800 < endX; x++) {
          const key = level + "-" + x + "-" + y;
          wanted.add(key);
          let tile = tiles.get(key);
          if (!tile) {
            tile = new Image();
            tile.alt = "";
            tile.draggable = false;
            tile.decoding = "async";
            tile.style.zIndex = level === "g" ? 2 : 1;
            tile.onerror = () => { tile.hidden = true; info.textContent = "Dettaglio non disponibile. Resta visibile la carta di base."; };
            tile.src = "assets/carta/" + key + ".webp";
            tiles.set(key, tile);
            layer.append(tile);
          }
          const x1 = Math.round(x0+x*800*px), y1 = Math.round(y0+y*800*px);
          place(tile, x1, y1, Math.round(x0+Math.min(w,x*800+800)*px)-x1,
            Math.round(y0+Math.min(h,y*800+800)*px)-y1);
        }
      }
    }
    const density = unit * Math.min(devicePixelRatio, 2);
    if (visible && !tween && density > .125) {
      if (density > 1 && cx-halfX >= 6760 && cx+halfX <= 7380 && cy-halfY >= 4520 && cy+halfY <= 5180) {
        // The entire viewport is covered by the local raster.
      } else if (density <= .25) paintTiles(1,.25,0,0,3200,2800);
      else if (density <= .5) paintTiles(2,.5,0,0,6400,5600);
      else paintTiles(3,1,0,0,12800,11200);
      if (density > 1 || scale >= 16) paintTiles("g",5,6760,4520,3100,3300);
    }
    for (const [key,tile] of tiles) if (!wanted.has(key)) {
      tile.remove();
      tiles.delete(key);
    }
  }
  function queue() { frame ||= requestAnimationFrame(draw); }
  function measure() {
    width = view.clientWidth; height = view.clientHeight;
    fit = Math.min(width/12800,height/11200);
    queue();
  }
  new ResizeObserver(measure).observe(view);
  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; queue(); }).observe(view);
  measure();

  function go(x,y,z) {
    cancelAnimationFrame(tween);
    const start = performance.now(), old = [cx,cy,scale];
    function tick(now) {
      const u = document.documentElement.hasAttribute("data-still") ? 1 : Math.min(1, (now-start)/280);
      const t = 1 - (1-u)**3;
      cx = old[0]+(x-old[0])*t; cy = old[1]+(y-old[1])*t; scale = old[2]+(z-old[2])*t;
      tween = u === 1 ? 0 : requestAnimationFrame(tick);
      queue();
    }
    tween = requestAnimationFrame(tick);
  }
  function select(place) {
    point = null;
    places.forEach(item => item.setAttribute("aria-pressed", String(item === place)));
    if (search) atlas.querySelector(".map-error").textContent = "";
    info.textContent = place ? place.textContent + " · " + place.dataset.info : "";
  }
  function island() {
    select(places[1]);
    info.textContent = "Gattolandia · Irberg / Spawn · X 0 · Z 0";
    go(7070,4850,16);
  }
  atlas.querySelector(".islet").onclick = island;
  reset.onclick = () => { select(places[0]); go(6400,5600,1); };
  plus.onclick = () => go(cx,cy,Math.min(96,scale*1.6));
  minus.onclick = () => scale <= 1.6 ? reset.click() : go(cx,cy,scale/1.6);
  places.forEach((place,i) => {
    place.onclick = () => {
      if (i===1) island();
      else {
        select(place);
        const [x,y,z] = place.dataset.view.split(",").map(Number);
        go(x*128,y*112,z);
      }
      if (matchMedia("(max-width: 800px)").matches) place.closest("details").open = false;
    };
  });
  if (search) {
    const panel = atlas.querySelector("details");
    const small = matchMedia("(max-width: 800px)");
    panel.open = !small.matches;
    small.addEventListener("change", () => { panel.open = !small.matches; });
    const input = search.querySelector("input");
    const list = search.querySelector("datalist");
    const names = [...Object.keys(landmarks), ...places.map(item => item.textContent)];
    for (const value of names) list.append(new Option(value,value));
    search.onsubmit = e => {
      e.preventDefault();
      const query = input.value.trim().toLowerCase();
      const name = names.find(value => value.toLowerCase() === query);
      const region = places.find(item => item.textContent === name);
      if (region) return region.click();
      const match = query.match(/^x?\s*([+-]?\d+)(?:\s*[,;·/]\s*|\s+)z?\s*([+-]?\d+)$/);
      const [x,z] = landmarks[name] || (match ? match.slice(1).map(Number) : []);
      if (!(x>=-182000 && x<138000 && z>=-120000 && z<160000)) {
        atlas.querySelector(".map-error").textContent = "Luogo o coordinate fuori carta. Prova Irberg oppure X 0 Z 0.";
        return;
      }
      select();
      const px = 7280+x/25, py = 4800+z/25;
      if (x || z) point = [px,py];
      go(px,py,x || z ? 12 : Math.max(32, 1.2/fit));
      info.textContent = (name || "Posizione cercata") + " · " + label([x,z]);
    };
  }
  view.onkeydown = e => {
    const moves = { ArrowRight:[1,0],ArrowLeft:[-1,0],ArrowDown:[0,1],ArrowUp:[0,-1] };
    if (e.key==="Home") reset.click();
    else if (e.key==="+") plus.click();
    else if (e.key==="-") minus.click();
    else if (Object.hasOwn(moves,e.key)) {
      const [x,y] = moves[e.key];
      go(cx+x*80/unit,cy+y*80/unit,scale);
    } else return;
    e.preventDefault();
  };
  function gesture() {
    const [a,b=a] = touches.values();
    return [(a.clientX+b.clientX)/2-bounds.left, (a.clientY+b.clientY)/2-bounds.top,
      Math.max(1,Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY))];
  }
  function move([x,y,d],[nx,ny,nd]) {
    cancelAnimationFrame(tween);
    tween = 0;
    const updated = clamp(scale*nd/d,1,96);
    cx += ((x-width/2)/scale-(nx-width/2)/updated)/fit;
    cy += ((y-height/2)/scale-(ny-height/2)/updated)/fit;
    scale = updated;
    queue();
  }
  view.onpointerdown = e => {
    bounds = view.getBoundingClientRect();
    view.setPointerCapture(e.pointerId);
    touches.set(e.pointerId,e);
  };
  view.onlostpointercapture = e => touches.delete(e.pointerId);
  view.onpointermove = e => {
    if (!touches.has(e.pointerId)) {
      const p = blocks((e.offsetX-left)/unit,(e.offsetY-top)/unit);
      if (p[0]>=-182000 && p[0]<138000 && p[1]>=-120000 && p[1]<160000) coords.textContent = label(p);
      return;
    }
    const old = gesture();
    touches.set(e.pointerId,e);
    move(old,gesture());
  };
  view.onwheel = e => {
    if (!e.ctrlKey && document.activeElement !== view) return;
    e.preventDefault();
    move([e.offsetX,e.offsetY,1],[e.offsetX,e.offsetY,Math.exp(-e.deltaY*.002)]);
  };
}
