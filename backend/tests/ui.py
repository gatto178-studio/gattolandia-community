import argparse
import os
import re
from pathlib import Path
from uuid import uuid4
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

BASE = os.environ.get("GATTO_TEST_BASE", "http://127.0.0.1:28780")
STATIC = os.environ.get("GATTO_TEST_STATIC", "http://127.0.0.1:8800")
PREFIX = "/gattolandia-community/"
ARTIFACTS = Path(__file__).with_name("screenshots") / "brand-scroll"
ROOT = Path(__file__).resolve().parents[2]
PAGES = ("", "mondo.html", "roadmap.html", "diario.html", "galleria.html", "chi-siamo.html", "collabora.html", "privacy.html", "segui.html")


def shot(page, name, full=False):
    page.screenshot(path=ARTIFACTS / (name + ".png"), full_page=full, animations="allow")


def fit(page):
    assert page.evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth")
    assert page.locator("main h1").count() == 1
    assert page.locator("[style], style").count() == 0


def scroll(page, top):
    page.evaluate("(top) => scrollTo({top, behavior:'instant'})", top)
    page.evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))")


def check_hero(page, label):
    start, distance = page.locator(".hero-sequence").evaluate(
        "(s) => [s.offsetTop, s.offsetHeight - s.firstElementChild.offsetHeight]")
    assert distance > 200
    image = ".hero-island img"
    results = {}
    for direction, points in (("andata", (0, 25, 50, 75, 100)), ("ritorno", (75, 50, 25, 0))):
        for point in points:
            scroll(page, start + distance * point / 100)
            page.wait_for_function(
                """([selector, target]) => Math.abs(new DOMMatrixReadOnly(
                    getComputedStyle(document.querySelector(selector)).transform).a - target) < .008""",
                arg=[image, 1 + .28 * point / 100])
            assert abs(page.locator(".hero").bounding_box()["y"]) <= 2
            before = page.locator(image).evaluate("(e) => getComputedStyle(e).transform")
            shot(page, f"{label}-{direction}-{point:03}")
            after = page.locator(image).evaluate("(e) => getComputedStyle(e).transform")
            assert before == after
            if direction == "andata":
                results[point] = before
            else:
                assert results[point] == before
            print(f"{label} {direction} {point}% {before}", flush=True)
    scroll(page, 0)


def check_widths(story):
    column, percent, pixels, preset = story.evaluate("""(e) => [
      e.clientWidth,
      ...['.measure-pct65', '.measure-px480', '.story-image.full'].map(
        selector => e.querySelector(selector).getBoundingClientRect().width)]""")
    assert abs(percent - column * .65) <= 1, (column, percent)
    assert abs(pixels - min(column, 480)) <= 1, (column, pixels)
    assert abs(preset - column) <= 1, (column, preset)
    print(f"Colonna {column}px, 65% = {percent}px, 480 px = {pixels}px, preset intero = {preset}px", flush=True)


def check_connections(page, messages, fail=True):
    page.on("pageerror", lambda error: messages.append(str(error)))
    if fail:
        page.on("console", lambda entry: messages.append(entry.text) if entry.type == "error" else None)
    page.on("request", lambda request: messages.append("Richiesta esterna: " + request.url)
            if request.url.startswith("http") and urlparse(request.url).hostname != "127.0.0.1" else None)


def public_ui(browser):
    errors = []
    for width in (360, 768, 1440):
        touch = width == 360
        context = browser.new_context(viewport={"width": width, "height": 920}, has_touch=touch,
                                      is_mobile=touch, reduced_motion="no-preference")
        page = context.new_page()
        check_connections(page, errors)
        for path in PAGES:
            response = page.goto(BASE + PREFIX + path, wait_until="load")
            assert response.status == 200
            fit(page)
            expect(page.locator(".brand .nav-symbol + .nav-wordmark")).to_have_count(1)
            for icon in page.locator('link[rel="icon"]').evaluate_all("(nodes) => nodes.map(n => n.href)"):
                assert page.request.get(icon).ok
            assert page.evaluate("Promise.all(Array.from(document.images, image => { image.loading = 'eager'; return image.decode(); })).then(() => true)")
        print(f"Nove pagine e immagini valide a {width}px")
        for path in PAGES:
            assert page.goto(BASE + "/" + path, wait_until="domcontentloaded").status == 200
            fit(page)
        page.goto(BASE + "/roadmap.html")
        weekly = page.locator("[data-weekly]").inner_text()
        date = page.locator("[data-weekly] time").get_attribute("datetime")
        page.goto(BASE + PREFIX)
        assert page.locator("[data-home-focus] [data-weekly]").inner_text() == weekly
        assert page.locator("[data-home-focus] time").get_attribute("datetime") == date == "2026-12-15"
        expect(page.get_by_text("© Gatto_Gamer178 2026–2027", exact=True)).to_have_count(1)
        page.goto(BASE + PREFIX)
        if touch:
            page.locator("[data-home-map] .pin-3").tap()
            expect(page.locator("[data-home-map] #tappa-3")).to_be_visible()
            expect(page.locator("[data-home-map] .pin-3")).to_have_attribute("aria-current", "location")
            page.goto(BASE + PREFIX)
            page.get_by_role("button", name="Menu", exact=True).tap()
            page.get_by_role("navigation", name="Navigazione principale").get_by_role("link", name="Roadmap").tap()
            page.locator(".pin-3").tap()
            expect(page.locator("#tappa-3")).to_be_visible()
            expect(page.locator(".pin-3")).to_have_attribute("aria-current", "location")
            shot(page, "roadmap-touch", True)
            page.goto(BASE + PREFIX)
            shot(page, "home-mobile")
        elif width == 768:
            page.keyboard.press("Tab")
            expect(page.locator(".skip")).to_be_focused()
            page.keyboard.press("Tab")
            page.keyboard.press("Tab")
            expect(page.get_by_role("button", name="Menu", exact=True)).to_be_focused()
            assert page.evaluate("getComputedStyle(document.activeElement).outlineStyle") == "solid"
            page.keyboard.press("Enter")
            page.keyboard.press("Tab")
            expect(page.get_by_role("link", name="Il mondo", exact=True)).to_be_focused()
            page.keyboard.press("Escape")
            expect(page.get_by_role("button", name="Menu", exact=True)).to_have_attribute("aria-expanded", "false")
        else:
            assert page.evaluate("CSS.supports('animation-timeline: view()')")
            check_hero(page, "chromium")
            page.locator("[data-home-map] .pin-4").focus()
            page.keyboard.press("Enter")
            expect(page.locator("[data-home-map] #tappa-4")).to_be_visible()
            expect(page.locator("[data-home-map] #tappa-4")).to_contain_text("metà 2027")
            page.locator("[data-home-map]").scroll_into_view_if_needed()
            page.locator("[data-home-map]").screenshot(path=ARTIFACTS / "home-mappa-aperta.png")
            page.goto(BASE + "/chi-siamo.html")
            expect(page.get_by_role("heading", name="Gatto_Gamer178, 21 anni · Fondatore")).to_be_visible()
            shot(page, "chi-siamo", True)
            page.goto(BASE + "/collabora.html")
            shot(page, "moduli", True)
            page.goto(BASE + "/roadmap.html")
            path = page.locator(".route-map .route")
            dash = "(el) => parseFloat(getComputedStyle(el).strokeDashoffset)"
            scroll(page, 0)
            start_dash = path.evaluate(dash)
            scroll(page, 480)
            end_dash = path.evaluate(dash)
            assert start_dash > end_dash >= 0, (start_dash, end_dash)
            scroll(page, 0)
            expect(page.locator(".pin-1")).to_have_attribute("aria-current", "location")
            page.locator(".pin-2").focus()
            page.keyboard.press("Enter")
            expect(page.locator("#tappa-2")).to_be_focused()
            expect(page.locator("#tappa-2")).to_be_visible()
            page.get_by_role("button", name="Tappa successiva").click()
            expect(page.locator("#tappa-3")).to_be_visible()
            page.locator(".stage-index").get_by_role("link", name="Rotte e spazio").click()
            expect(page.locator("#tappa-5")).to_be_visible()
            page.wait_for_timeout(225)
            shot(page, "roadmap-tappa-aperta", True)
        context.close()

    context = browser.new_context(viewport={"width": 1440, "height": 920}, reduced_motion="reduce")
    page = context.new_page()
    check_connections(page, errors)
    page.goto(BASE + "/")
    assert page.locator(".hero").evaluate("(el) => getComputedStyle(el).position") == "relative"
    assert page.locator(".hero-island img").evaluate("(el) => getComputedStyle(el).transform") == "none"
    shot(page, "hero-movimento-ridotto")
    page.goto(BASE + "/roadmap.html")
    assert page.locator(".route-map .route").evaluate("(el) => getComputedStyle(el).animationName") == "none"
    context.close()

    context = browser.new_context(viewport={"width": 360, "height": 800}, java_script_enabled=False)
    page = context.new_page()
    page.goto(BASE + PREFIX + "roadmap.html")
    assert page.locator(".stage:visible").count() == 5
    expect(page.get_by_role("navigation", name="Navigazione principale")).to_be_visible()
    page.get_by_role("navigation", name="Indice delle tappe").get_by_role("link", name="Apertura pubblica").click()
    expect(page).to_have_url(BASE + PREFIX + "roadmap.html#tappa-4")
    context.close()
    assert not errors, errors
    print("Sequenza sticky reversibile, fallback statico, menu touch e tastiera, roadmap touch e tastiera")


def studio_ui(browser):
    errors = []
    context = browser.new_context(viewport={"width": 1440, "height": 980})
    page = context.new_page()
    check_connections(page, errors)
    page.goto(BASE + "/login")
    page.get_by_role("button", name="Entra come editor").click()
    expect(page.locator("#identity")).to_contain_text("Editor")
    expect(page.locator("#prepare")).to_be_hidden()
    expect(page.locator("#access-open")).to_be_hidden()
    expect(page.locator("#announcements-open")).to_be_hidden()
    page.get_by_role("button", name="Nuovo articolo").click()
    page.locator("#title").fill("Fixture UI · La valle immaginaria")
    page.get_by_label("Slug", exact=True).fill("fixture-ui-" + uuid4().hex[:8])
    page.locator("#summary").fill("Articolo fittizio di verifica locale. La valle raccontata qui è un esempio.")
    markdown = page.get_by_label("Testo Markdown, sezione 1")
    markdown.fill("## Il paesaggio della prova\n\nUna valle fittizia per verificare le sezioni, le immagini e la pubblicazione.")
    markdown.press("End")
    page.get_by_role("button", name="Grassetto").click()
    with page.expect_file_chooser() as picker:
        page.get_by_role("button", name="Scegli copertina").click()
    picker.value.set_files(ROOT / "assets" / "hero-small.webp")
    page.locator("#cover-fields").get_by_label("Testo alternativo").fill("Illustrazione concettuale dell’isola usata come fixture")
    page.locator("#cover-fields").get_by_label("Didascalia").fill("Immagine concettuale · Fixture locale")
    markdown.focus()
    markdown.press("Home")
    with page.expect_file_chooser() as picker:
        page.get_by_role("button", name="Immagine al cursore").click()
    picker.value.set_files(ROOT / "assets" / "hero-small.webp")
    first = page.locator("#sections .media-fields").first
    first.get_by_label("Testo alternativo").fill("Prima immagine interna fittizia")
    first.get_by_label("Larghezza").select_option("custom")
    first.get_by_label("Misura").fill("65")
    first.get_by_label("Allineamento").select_option("left")
    with page.expect_file_chooser() as picker:
        page.get_by_role("button", name="Inserisci immagine", exact=True).click()
    picker.value.set_files(ROOT / "assets" / "isola-small.webp")
    expect(page.locator("#sections .media-fields")).to_have_count(2)
    last = page.locator("#sections .media-fields").last
    last.get_by_label("Testo alternativo").fill("Seconda immagine interna fittizia")
    last.get_by_label("Didascalia").fill("Seconda illustrazione · Concept")
    last.get_by_label("Larghezza").select_option("custom")
    last.get_by_label("Unità").select_option("px")
    last.get_by_label("Misura").fill("480")
    last.get_by_label("Allineamento").select_option("right")
    page.get_by_role("button", name="Sposta su sezione 4").click()
    expect(page.locator("#sections > section").nth(2).get_by_label("Testo alternativo")).to_have_value("Seconda immagine interna fittizia")
    page.get_by_role("button", name="Sposta giù sezione 3").click()
    expect(page.locator("#save-status")).to_contain_text("Bozza salvata")
    for slot in ("Home · Ultimo aggiornamento", "Il mondo · Dal diario"):
        page.get_by_label(slot).check()
    expect(page.locator("#save-status")).to_contain_text("Bozza salvata")
    page.reload()
    page.locator("#draft-list").get_by_role("button", name="Fixture UI · La valle immaginaria", exact=False).first.click()
    expect(page.locator("#sections .media-fields").first.get_by_label("Misura")).to_have_value("65")
    expect(page.locator("#sections .media-fields").last.get_by_label("Misura")).to_have_value("480")
    article = page.frame_locator("#preview-frame")
    expect(article.get_by_role("heading", name="Fixture UI · La valle immaginaria")).to_be_visible()
    image = article.get_by_role("img", name="Illustrazione concettuale dell’isola usata come fixture")
    expect(image).to_be_visible()
    assert image.evaluate("(el) => el.complete && el.naturalWidth > 0")
    expect(article.get_by_role("img", name="Prima immagine interna fittizia")).to_be_attached()
    expect(article.get_by_role("img", name="Seconda immagine interna fittizia")).to_be_attached()
    assert article.locator(".story-image").evaluate_all("(nodes) => nodes.map(n => n.className)") == [
        "story-image full center", "story-image custom left measure-pct65", "story-image custom right measure-px480"]
    fit(page)
    check_widths(article.locator(".story"))
    shot(page, "studio-editor", True)
    page.get_by_role("button", name="Mobile", exact=True).click()
    page.get_by_role("button", name="Espandi", exact=True).click()
    expect(page.locator("#library")).to_be_hidden()
    expect(page.locator("#editor")).to_be_hidden()
    assert page.locator("#preview-frame").bounding_box()["width"] <= 376
    check_widths(article.locator(".story"))
    shot(page, "studio-anteprima-mobile", True)
    page.get_by_role("button", name="Comprimi", exact=True).click()
    page.get_by_role("button", name="Esci", exact=True).click()

    page.get_by_role("button", name="Entra come owner").click()
    expect(page.locator("#identity")).to_contain_text("Owner")
    page.get_by_role("button", name="Accessi Studio").click()
    access = page.get_by_role("dialog", name="Accessi Studio")
    access.get_by_label("ID Discord").fill("100000000000000006")
    access.get_by_label("Nome interno").fill("Collaboratore UI fittizio")
    access.get_by_label("Firma pubblica approvata").fill("Editor UI di prova")
    access.get_by_role("button", name="Assegna Editor").click()
    expect(access.get_by_role("status")).to_contain_text("assegnato")
    access.locator("li").filter(has_text="Collaboratore UI fittizio").get_by_role("button", name="Revoca").click()
    expect(access.get_by_role("status")).to_contain_text("revocato")
    access.get_by_role("button", name="Chiudi").click()
    page.get_by_role("button", name="Annunci", exact=True).click()
    notices = page.get_by_role("dialog", name="Annunci Discord")
    notices.get_by_label("Titolo", exact=True).fill("Annuncio UI fittizio")
    notices.get_by_label("Testo", exact=True).fill("Testo di prova per l’anteprima del messaggio.")
    notices.get_by_role("button", name="Salva annuncio").click()
    expect(notices.get_by_role("status")).to_contain_text("Bozza annuncio salvata")
    notices.get_by_role("button", name="Anteprima invio").click()
    expect(notices.get_by_text("Destinatari confermati: 0")).to_be_visible()
    expect(notices.get_by_role("button", name="Metti in coda")).to_be_disabled()
    notices.get_by_role("button", name="Chiudi").click()
    page.locator("#draft-list").get_by_role("button", name="Fixture UI · La valle immaginaria", exact=False).first.click()
    page.get_by_role("button", name="Pubblica…").click()
    expect(page.get_by_role("dialog")).to_be_visible()
    expect(page.get_by_role("button", name="Conferma pubblicazione")).to_be_disabled()
    page.get_by_label("Confermo la pubblicazione").check()
    page.get_by_role("button", name="Conferma pubblicazione").click()
    expect(page.get_by_role("dialog")).to_be_hidden()
    expect(page.locator("#draft-list").get_by_role("button", name="Fixture UI · La valle immaginaria", exact=False).first).to_contain_text("Online", timeout=12000)

    for width in (768, 360):
        page.set_viewport_size({"width": width, "height": 850})
        fit(page)
        expect(page.get_by_role("heading", name="Scrivi", exact=True)).to_be_visible()
    page.set_viewport_size({"width": 360, "height": 850})
    page.goto(BASE + PREFIX + "collabora.html")
    candidature = page.locator('[data-form="application"]')
    candidature.get_by_label("Nome utente Discord").fill("fixture_ui")
    candidature.get_by_label("Nome utente GitHub").fill("fixture-ui-" + uuid4().hex[:8])
    candidature.get_by_label("Ho almeno 14 anni").check()
    candidature.locator('select[name="interest"]').select_option("Altro")
    candidate_role = candidature.get_by_label("Specifica ruolo di interesse")
    expect(candidate_role).to_have_attribute("required", "")
    candidate_role.fill("Test UI locale")
    candidature.locator('select[name="agent"]').select_option("Altro")
    candidate_agent = candidature.get_by_label("Specifica agente ai")
    expect(candidate_agent).to_have_attribute("required", "")
    candidate_agent.fill("Agente di prova")
    candidature.get_by_label("Breve motivazione").fill("Invio fittizio per verificare il flusso della candidatura.")
    candidature.get_by_role("button", name="Invia candidatura").click()
    expect(candidature.get_by_role("status")).to_contain_text("Invio di prova registrato", timeout=15000)
    suggestion = page.locator('[data-form="suggestion"]')
    suggestion.get_by_label("Titolo", exact=True).fill("Proposta fittizia UI")
    suggestion.get_by_label("Testo", exact=True).fill("Invio fittizio per verificare il flusso dei suggerimenti.")
    suggestion.get_by_role("button", name="Invia suggerimento").click()
    expect(suggestion.get_by_role("status")).to_contain_text("Invio di prova registrato", timeout=15000)
    assert not errors, errors
    context.close()
    print("Studio con autosave, copertina, anteprima in sandbox, composizione mobile, conferma owner e moduli simulati")


def follower_ui(browser):
    context = browser.new_context(viewport={"width": 360, "height": 850})
    page = context.new_page()
    page.goto(BASE + PREFIX + "segui.html")
    page.get_by_role("link", name="Iscriviti", exact=True).click()
    page.get_by_role("button", name="Simula iscritto").click()
    page.get_by_label("Desidero ricevere gli annunci").check()
    page.get_by_role("button", name="Mandami il DM di prova").click()
    expect(page.get_by_role("status")).to_contain_text("ha accettato", timeout=10000)
    page.get_by_role("link", name="Apri conferma nel DM simulato").click()
    page.get_by_role("button", name="Conferma ricezione").click()
    expect(page.get_by_text("Ricezione confermata. Iscrizione attiva.")).to_be_visible()
    page.get_by_role("link", name="Torna agli aggiornamenti").click()
    expect(page.get_by_role("status")).to_contain_text("Iscrizione attiva")
    page.on("dialog", lambda dialog: dialog.accept())
    page.get_by_role("button", name="Disiscrivimi").click()
    expect(page.get_by_role("status")).to_contain_text("Disiscrizione confermata")
    page.get_by_role("button", name="Simula DM bloccato").click()
    expect(page.get_by_role("status")).to_contain_text(re.compile("Nessuna iscrizione attiva|Discord ha bloccato"))
    page.get_by_label("Desidero ricevere gli annunci").check()
    page.get_by_role("button", name="Mandami il DM di prova").click()
    expect(page.get_by_role("status")).to_contain_text("ha bloccato il DM", timeout=10000)
    context.close()
    print("Iscrizione, conferma monouso, disiscrizione e DM bloccato nel browser")


def gpu_ui(chromium, options):
    with_gpu_off = chromium.launch(**options, args=["--disable-gpu"])
    try:
        page = with_gpu_off.new_page(viewport={"width": 1440, "height": 920}, reduced_motion="no-preference")
        page.goto(BASE + PREFIX)
        expect(page.get_by_role("heading", name="Un mondo da costruire insieme")).to_be_visible()
        check_hero(page, "gpu-disabilitata")
        page.set_viewport_size({"width": 360, "height": 800})
        page.reload()
        fit(page)
        assert page.locator(".hero").evaluate("(e) => getComputedStyle(e).position") == "relative"
        image = page.locator(".hero-island img")
        before = image.evaluate("(e) => getComputedStyle(e).transform")
        scroll(page, 220)
        page.wait_for_function("(before) => getComputedStyle(document.querySelector('.hero-island img')).transform !== before", arg=before)
        shot(page, "home-mobile-gpu-disabilitata")
        print("Sequenza verificata in Chromium con --disable-gpu")
    finally:
        with_gpu_off.close()


def offline_ui(browser):
    failed_apis = []
    page = browser.new_page(viewport={"width": 1440, "height": 1000}, java_script_enabled=False)
    for prefix in ("/", PREFIX):
        response = page.goto(STATIC + prefix + "diario.html")
        assert response.status == 200
        expect(page.get_by_role("heading", name="Fixture: un articolo immaginario")).to_be_visible()
        expect(page.get_by_role("link", name="Leggi l’articolo")).to_have_attribute("href", "diario/fixture-immaginaria.html")
        page.get_by_role("link", name="Leggi l’articolo").click()
        expect(page.get_by_role("heading", name="Fixture: un articolo immaginario")).to_be_visible()
        expect(page.get_by_role("img", name="Rettangolo verde di prova")).to_be_visible()
        assert page.get_by_role("img", name="Rettangolo verde di prova").evaluate("(el) => el.naturalWidth > 0")
        check_widths(page.locator(".story"))
        assert page.locator(".story-image.medium").evaluate("(e) => e.clientWidth > 0")
        expect(page.locator(".nav-symbol")).to_be_visible()
        for icon in page.locator('link[rel="icon"]').evaluate_all("(nodes) => nodes.map(n => n.href)"):
            assert page.request.get(icon).ok
        page.set_viewport_size({"width": 360, "height": 800})
        check_widths(page.locator(".story"))
        fit(page)
        page.set_viewport_size({"width": 1440, "height": 1000})
        page.goto(STATIC + prefix)
        expect(page.get_by_role("link", name="Ultimo articolo: Fixture: un articolo immaginario", exact=True)).to_be_visible()
    page.goto(STATIC + PREFIX + "diario.html")
    shot(page, "diario-fixture-statica", True)
    page.close()
    page = browser.new_page()
    page.on("response", lambda response: failed_apis.append(response.url) if response.status >= 400 else None)
    page.goto(STATIC + "/collabora.html")
    proposal = page.locator('[data-form="suggestion"]')
    proposal.get_by_label("Titolo", exact=True).fill("Prova con NAS spento")
    proposal.get_by_label("Testo", exact=True).fill("Questo invio fittizio deve dichiarare il guasto.")
    proposal.get_by_role("button", name="Invia suggerimento").click()
    expect(proposal.get_by_role("status")).to_contain_text("Invio non riuscito", timeout=15000)
    assert any(url.startswith(STATIC + "/api/forms/") for url in failed_apis)
    print("Snapshot e articoli in / e sotto il prefisso, senza JS e senza NAS; errore chiaro all’invio")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--offline", action="store_true")
    args = parser.parse_args()
    ARTIFACTS.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as playwright:
        options = {"headless": True}
        if os.environ.get("GATTO_BROWSER"):
            options["executable_path"] = os.environ["GATTO_BROWSER"]
        browser = playwright.chromium.launch(**options)
        try:
            if args.offline:
                offline_ui(browser)
            else:
                public_ui(browser)
                studio_ui(browser)
                follower_ui(browser)
                gpu_ui(playwright.chromium, options)
        finally:
            browser.close()
