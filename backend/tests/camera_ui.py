"""Run against the static export so the same camera is exercised without NAS."""
import argparse
import ctypes
import os
from pathlib import Path
import re
import subprocess

from playwright.sync_api import expect, sync_playwright

BASE = os.environ.get("GATTO_TEST_STATIC", "http://127.0.0.1:39880")
BRAVE = os.environ.get("GATTO_BROWSER", "C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe")
OUT = Path(__file__).with_name("screenshots") / "atlante-camera"
VIEW = ("#nilo", ".world-camera")


def travel(page, selector, point):
    scene = page.locator(selector)
    if selector == VIEW[0]:
        scene.evaluate("""(e,p) => scrollTo({top:e.getBoundingClientRect().top+scrollY-parseFloat(getComputedStyle(e.firstElementChild).top)+(e.offsetHeight-e.firstElementChild.offsetHeight)*p,behavior:'instant'})""", point)
        page.wait_for_function("""p => { const raw=document.querySelector('.river').style.getPropertyValue('--progress'); return Math.abs((raw ? Number(raw) : 0)-p)<.002; }""",arg=point)
        assert abs(page.locator(".river").bounding_box()["y"] - page.locator(".site-header").bounding_box()["height"]) <= 2
        if point:
            expect(page.locator(".frames img")).to_have_count(2)
            page.locator(".frames img").last.evaluate("img=>img.decode()")
        return round(point*27), page.locator(".frames img").first.evaluate("img=>img.currentSrc")
    y, limit, sticky, count = scene.evaluate("""section => {
      const view = section.querySelector('[data-camera-view]');
      const box = section.getBoundingClientRect();
      return [box.top + scrollY, box.height - view.offsetHeight,
        parseFloat(getComputedStyle(view).top), Number(section.dataset.frames)];
    }""")
    assert limit > 100, limit
    position = y - sticky + limit * point
    page.evaluate("(top) => scrollTo({top, behavior:'instant'})", position)
    # Chromium snaps scroll positions to whole CSS pixels.
    actual = page.evaluate("scrollY")
    frame = min(count - 1, max(0, int((actual - y + sticky) / limit * (count - 1) + .5)))
    if scene.get_attribute("data-reverse") is not None:
        frame = count - 1 - frame
    expect(scene).to_have_attribute("data-frame", str(frame))
    image = scene.locator("[data-camera-image]")
    expect(image).to_have_attribute("src", re.compile(f"-{frame:03}\\.webp$"))
    image.evaluate("(e) => e.decode()")
    assert abs(scene.locator("[data-camera-view]").bounding_box()["y"] - sticky) <= 2
    return frame, image.evaluate("(e) => e.src")


def check_nile(page):
    for point in (0, .25, .5, .75, 1, .75, .5, .25, 0):
        travel(page, VIEW[0], point)
        if point == .5:
            assert .45 < page.locator(".frames img").last.evaluate("img=>Number(img.style.opacity)") < .55


def check_static_palette(page):
    def signature():
        return page.evaluate("""() => {
          const root = document.documentElement;
          const css = getComputedStyle(root);
          return [root.style.getPropertyValue('--night'), root.style.getPropertyValue('--surface'),
            root.style.getPropertyValue('--action'), root.hasAttribute('data-day'), root.hasAttribute('data-twilight'),
            css.getPropertyValue('--night').trim(), getComputedStyle(document.body).backgroundColor];
        }""")
    baseline = signature()
    assert baseline[0:3] == ["", "", ""] and baseline[3:5] == [False, False], baseline
    for point in (0, .5, 1, .5, 0):
        page.evaluate("fraction => scrollTo({top:(document.documentElement.scrollHeight-innerHeight)*fraction,behavior:'instant'})", point)
        page.wait_for_timeout(35)
        assert signature() == baseline, (page.url, point, baseline, signature())


def check_scene(page, label, selector=VIEW[0], capture=False):
    if selector == VIEW[0]:
        return check_nile(page)
    forward = {}
    for point in (0, .25, .50, .75, 1):
        forward[point] = travel(page, selector, point)
        if capture:
            page.screenshot(path=OUT / f"{label}-{int(point*100):03}.png")
    assert len(set(forward.values())) == 5
    halfway = travel(page, selector, .5)
    page.wait_for_timeout(250)
    assert halfway == (int(page.locator(selector).get_attribute("data-frame")),
                       page.locator(selector + " [data-camera-image]").evaluate("(e) => e.src"))
    for point in (.75, .50, .25, 0):
        assert travel(page, selector, point) == forward[point]
    result = "/".join(str(frame) for frame, _ in forward.values())
    print(f"{label} {selector}: {result}; pausa stabile; ritorno identico", flush=True)


def real_inputs(page, touch):
    travel(page, VIEW[0], 0)
    scene = page.locator(VIEW[0])
    expect(scene).to_have_attribute("data-frame", "0")
    if touch:
        cdp = page.context.new_cdp_session(page)
        x, start = 180, 680
        cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": x, "y": start}]})
        for y in range(start - 15, 370, -15):
            cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": x, "y": y}]})
            page.wait_for_timeout(12)
        cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        page.wait_for_timeout(350)
    else:
        page.mouse.move(900, 600)
        page.mouse.wheel(0, 245)
    expect(scene).not_to_have_attribute("data-frame", "0")
    travel(page, VIEW[0], 0)
    expect(scene).to_have_attribute("data-frame", "0")
    page.keyboard.press("ArrowDown")
    # Use repeated native key presses to pass the header before entering the run.
    for _ in range(5):
        page.keyboard.press("ArrowDown")
        page.wait_for_timeout(40)
    expect(scene).not_to_have_attribute("data-frame", "0")


def full_matrix(chromium):
    for gpu in ("default", "off"):
        browser = chromium.launch(executable_path=BRAVE, args=["--disable-gpu"] if gpu == "off" else [])
        for motion in ("no-preference", "reduce"):
            for width in (1440, 360):
                mobile = width == 360
                context = browser.new_context(viewport={"width": width, "height": 900 if not mobile else 800},
                                              has_touch=mobile, is_mobile=mobile, reduced_motion=motion)
                for prefix in ("/", "/gattolandia-community/"):
                    page = context.new_page()
                    requests, errors = [], []
                    page.on("request", lambda r: requests.append(r.url))
                    page.on("pageerror", lambda e: errors.append(str(e)))
                    assert page.goto(BASE + prefix, wait_until="load").ok
                    initial = [url for url in requests if re.search(r"/viaggio/\d+(-m)?\.webp$", url)]
                    assert 1 <= len(initial) <= 2 and all(re.search(r"/viaggio/0(-m)?\.webp$", url) for url in initial), initial
                    check_nile(page)
                    if gpu == "off" and motion == "reduce" and not mobile and prefix == "/":
                        assert page.locator("#nilo.running").count() == 1
                        page.locator(".motion").click()
                        assert page.evaluate("localStorage.getItem('gatto-motion')") == "still"
                        page.reload(wait_until="load")
                        assert page.locator("#nilo.running").count() == 0
                        page.locator(".motion").click()
                        assert page.evaluate("localStorage.getItem('gatto-motion')") == "full"
                        assert page.locator("#nilo.running").count() == 1
                        check_nile(page)
                    if prefix != "/":
                        real_inputs(page, mobile)
                    page.goto(BASE + prefix + "mondo.html")
                    check_scene(page, gpu + motion, VIEW[1])
                    if not mobile and prefix == "/":
                        for path in ("roadmap.html", "diario.html", "galleria.html", "collabora.html"):
                            assert page.goto(BASE + prefix + path, wait_until="load").ok
                            check_static_palette(page)
                    assert not errors, errors
                    page.close()
                context.close()
        browser.close()


def fallbacks(chromium):
    browser = chromium.launch(executable_path=BRAVE)
    for js in (True, False):
        page = browser.new_page(java_script_enabled=js, viewport={"width": 360, "height": 800})
        if js:
            page.route(re.compile(r"/viaggio/[1-9]\d*(-m)?\.webp$"), lambda route: route.abort())
        page.goto(BASE + "/gattolandia-community/")
        if js:
            page.locator(VIEW[0]).evaluate("e => scrollTo({top:e.getBoundingClientRect().top+scrollY+180,behavior:'instant'})")
        page.wait_for_timeout(350)
        expect(page.locator(".frames img").first).to_be_visible()
        assert page.locator(".frames img").first.evaluate("img=>img.naturalWidth>0")
        page.locator(".actions a").last.click()
        expect(page).to_have_url(BASE + "/gattolandia-community/collabora.html")
        page.close()
    print("Poster, contenuti e link disponibili senza JS o senza fotogrammi.")
    browser.close()


def record(chromium):
    browser = chromium.launch(executable_path=BRAVE, args=["--disable-gpu"])
    page = browser.new_page(viewport={"width": 1200, "height": 820}, reduced_motion="no-preference")
    page.goto(BASE + "/gattolandia-community/")
    frames = OUT / "clip-frames"
    frames.mkdir(exist_ok=True)
    sequence = [i/30 for i in range(31)] + [1]*18 + [i/30 for i in reversed(range(30))] + [0]*8
    for i, point in enumerate(sequence):
        travel(page, VIEW[0], point)
        page.screenshot(path=frames / f"{i:04}.png")
    browser.close()
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-framerate", "20",
                    "-i", str(frames / "%04d.png"), "-c:v", "libx264", "-pix_fmt", "yuv420p",
                    "-movflags", "+faststart", str(OUT / "atlante-andata-pausa-ritorno.mp4")], check=True)


def windows_check(chromium):
    value = ctypes.c_int()
    found = ctypes.windll.user32.SystemParametersInfoW(0x1042, 0, ctypes.byref(value), 0)
    browser = chromium.launch(executable_path=BRAVE, headless=False, args=["--disable-gpu"])
    page = browser.new_page(viewport={"width": 1440, "height": 900})
    page.goto(BASE + "/")
    reduced = page.evaluate("matchMedia('(prefers-reduced-motion: reduce)').matches")
    print(f"Brave desktop visibile {browser.version}; --disable-gpu; ascolto OS senza emulazione;"
          f" SPI_GETCLIENTAREAANIMATION={value.value if found else 'sconosciuto'}; prefers-reduced-motion={reduced}", flush=True)
    check_scene(page, "brave-windows", capture=True)
    browser.close()


def approved(playwright):
    configs = [
        ("webkit-iphone", playwright.webkit.launch(), playwright.devices["iPhone 13"]),
        ("chromium-gpu-off-reduce", playwright.chromium.launch(executable_path=BRAVE, args=["--disable-gpu"]),
         {"viewport": {"width": 1440, "height": 900}, "reduced_motion": "reduce"}),
    ]
    for name, browser, options in configs:
        context = browser.new_context(**options)
        phone = name.startswith("webkit")
        page = context.new_page()
        for prefix in ("/", "/gattolandia-community/"):
            for path, key, selector in (("", "home", VIEW[0]), ("mondo.html", "mondo", VIEW[1])):
                assert page.goto(BASE + prefix + path).ok
                if phone and prefix != "/":
                    page.set_viewport_size({"width": 390, "height": 600})
                scene = page.locator(selector)
                check_scene(page, name, selector)
                assert page.evaluate("document.documentElement.scrollWidth === document.documentElement.clientWidth")
            page.goto(BASE + prefix + "roadmap.html#tappa-2")
            expect(page.locator("#tappa-2 ul")).to_be_visible()
            page.locator("#tappa-3 summary").click()
            expect(page.locator("#tappa-3 ul")).to_be_visible()
        page.close()
        browser.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--clip", action="store_true")
    parser.add_argument("--windows", action="store_true")
    parser.add_argument("--approved", action="store_true")
    opts = parser.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        if opts.approved:
            approved(p)
        elif opts.clip:
            record(p.chromium)
        elif opts.windows:
            windows_check(p.chromium)
        else:
            full_matrix(p.chromium)
            fallbacks(p.chromium)
