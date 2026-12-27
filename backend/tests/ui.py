import argparse
import os
import re
from pathlib import Path
from uuid import uuid4
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright
from camera_ui import check_nile, check_static_palette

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
    assert page.locator("main h1:visible").count() == 1
    assert page.locator("style, [style]:not(html, .viewport img, .spawn, .target-pin, .river, .frames img)").count() == 0


def scroll(page, top):
    page.evaluate("(top) => scrollTo({top, behavior:'instant'})", top)
    page.evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))")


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
        application_challenges = []
        page.on("request", lambda request: application_challenges.append(request.url)
                if "/api/forms/application" in request.url else None)
        for path in PAGES:
            response = page.goto(BASE + PREFIX + path, wait_until="load")
            assert response.status == 200
            if path == "segui.html": page.wait_for_url("**/diario.html#ultimo")
            fit(page)
            if path == "" and width == 1440:
                action = page.locator(".actions a").first
                action.hover()
                page.wait_for_timeout(420)
                assert action.evaluate("e => getComputedStyle(e).transform !== 'none'")
                page.keyboard.press("Tab")
                action.focus()
                assert action.evaluate("e => getComputedStyle(e).outlineStyle") == "solid"
            if path == "" and touch:
                action = page.locator(".actions a").first
                action.dispatch_event("mouseover")
                assert action.evaluate("e => getComputedStyle(e).transform") == "none"
            if path == "galleria.html" and width == 1440:
                card = page.locator(".mosaic figure").first
                card.hover()
                page.wait_for_timeout(220)
                assert card.evaluate("e => getComputedStyle(e).transform !== 'none'")
            if path == "galleria.html" and touch:
                card = page.locator(".mosaic figure").first
                expect(card).to_have_class(re.compile(r"\barrived\b"))
                page.wait_for_timeout(400)
                card.dispatch_event("mouseover")
                assert card.evaluate("e => getComputedStyle(e).transform") == "none"
            if path == "collabora.html":
                expect(page.locator("#candidatura")).to_be_visible()
                expect(page.locator(".steps li")).to_have_count(4)
                assert page.locator('[data-form="application"] fieldset').evaluate("e => e.disabled")
                assert page.locator('[data-form="application"] fieldset :disabled').count() > 0
                expect(page.locator('[data-form="application"] .form-status')).to_contain_text("Le candidature apriranno il 7 gennaio 2027.")
                assert not application_challenges, application_challenges
                if width in (360, 1440):
                    page.locator(".apply-layout").screenshot(path=ARTIFACTS / ("collabora-closed-mobile.png" if width == 360 else "collabora-closed-desktop.png"))
            expect(page.locator(".brand .nav-symbol + .nav-wordmark")).to_have_count(1)
            for icon in page.locator('link[rel="icon"]').evaluate_all("(nodes) => nodes.map(n => n.href)"):
                assert page.request.get(icon).ok
            assert page.evaluate("""Promise.all(Array.from(document.querySelectorAll('img[src]'), image => {
              image.loading = 'eager';
              return image.decode();
            })).then(() => true)""")
        print(f"Nove pagine e immagini valide a {width}px")
        for path in PAGES:
            assert page.goto(BASE + "/" + path, wait_until="domcontentloaded").status == 200
            if path == "segui.html": page.wait_for_url("**/diario.html#ultimo")
            fit(page)
        page.goto(BASE + "/roadmap.html")
        assert page.locator(".phase").count() == 9
        page.goto(BASE + PREFIX)
        expect(page.locator(".route a")).to_have_count(9)
        if touch:
            page.locator(".route a").nth(2).tap()
            expect(page.locator("#tappa-3")).to_have_attribute("open", "")
            page.get_by_role("button", name="Menu", exact=True).tap()
            page.locator(".site-nav a").first.tap()
            page.locator(".places summary").tap()
            page.get_by_role("button", name="Africa", exact=True).tap()
            expect(page.locator(".geo")).to_contain_text("Nilo")
            page.goto(BASE + PREFIX + "galleria.html")
            page.get_by_role("button", name="Biomi", exact=True).tap()
            expect(page.locator(".mosaic figure:visible")).to_have_count(2)
            page.locator(".mosaic figure:visible a").first.tap()
            picture = page.locator(".gallery-lightbox img")
            expect(picture).to_have_attribute("alt", "Foresta autunnale")
            page.keyboard.press("ArrowRight")
            expect(picture).to_have_attribute("alt", "Ciliegi in fiore")
            page.keyboard.press("Escape")
            expect(page.locator(".mosaic figure:visible a").first).to_be_focused()
        elif width == 768:
            page.keyboard.press("Tab")
            expect(page.locator(".skip")).to_be_focused()
            page.keyboard.press("Tab")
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
            check_nile(page)
            page.locator(".route a").nth(3).focus()
            page.keyboard.press("Enter")
            expect(page.locator("#tappa-4")).to_have_attribute("open", "")
            page.locator("#tappa-2 summary").focus()
            page.keyboard.press("Enter")
            expect(page.locator("#tappa-2")).to_have_attribute("open", "")
            page.goto(BASE + "/chi-siamo.html")
            expect(page.get_by_role("heading", name="Gatto_Gamer178, 21 anni · Fondatore")).to_be_visible()
        context.close()

    context = browser.new_context(viewport={"width": 1440, "height": 920}, reduced_motion="reduce")
    page = context.new_page()
    check_connections(page, errors)
    page.goto(BASE + "/")
    assert page.locator("#nilo.running").count() == 1
    page.locator(".motion").click()
    page.reload()
    assert page.locator("#nilo.running").count() == 0
    assert page.locator(".frames img").count() == 1
    context.close()

    no_observer = browser.new_page(java_script_enabled=True, viewport={"width":360,"height":800})
    no_observer.add_init_script("window.IntersectionObserver = undefined")
    no_observer.goto(BASE + PREFIX + "roadmap.html")
    assert no_observer.locator("html").get_attribute("data-reveal-ready") is None
    expect(no_observer.locator(".phase").first).to_be_visible()
    assert no_observer.locator(".phase").first.evaluate("e => getComputedStyle(e).opacity") == "1"
    no_observer.close()

    context = browser.new_context(viewport={"width": 360, "height": 800}, java_script_enabled=False)
    page = context.new_page()
    page.goto(BASE + PREFIX + "roadmap.html")
    assert page.locator(".phase:visible").count() == 9
    expect(page.get_by_role("navigation", name="Navigazione principale")).to_be_visible()
    page.locator("#tappa-4 summary").click()
    expect(page.locator("#tappa-4 ul")).to_be_visible()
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
    expect(page.locator("#roadmap-open")).to_be_hidden()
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
    for slot in ("Home · In evidenza dal Diario", "Il mondo · Dal diario"):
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
    shot(page, "studio-anteprima-mobile")
    page.get_by_role("button", name="Comprimi", exact=True).click()
    page.get_by_role("button", name="Esci", exact=True).click()

    page.get_by_role("button", name="Entra come owner").click()
    expect(page.locator("#identity")).to_contain_text("Owner")
    page.locator("#applications-open").click()
    expect(page.locator("#applications-enabled")).not_to_be_checked()
    expect(page.locator("#applications-message")).to_have_value("Le candidature apriranno il 7 gennaio 2027.")
    page.locator("#applications-enabled").check()
    expect(page.locator("#applications-message")).to_have_value("Le candidature sono aperte.")
    page.locator("#applications-save").click()
    page.locator("#action-accept").click()
    expect(page.locator("#applications-status")).to_contain_text("versione")
    assert page.evaluate("fetch('/api/public/availability').then(r=>r.json()).then(data=>data.application)")
    page.reload()
    expect(page.locator("#applications-enabled")).to_be_checked()
    shot(page, "studio-candidature-desktop")
    page.locator("#roadmap-open").click()
    for done in (True, False):
        page.locator("#road-list li").nth(1).locator("button").first.click()
        check = page.locator(".road-task input[type=checkbox]").first
        assert check.is_checked() != done
        check.set_checked(done)
        page.locator("#road-save").click()
        expect(page.locator("#road-status")).to_contain_text("Bozza salvata")
        page.reload()
    page.locator("#road-list li").nth(1).get_by_role("button").first.click()
    page.locator(".road-cover-upload input").set_input_files(ROOT / "assets" / "hero-small.webp")
    expect(page.locator("#road-status")).to_contain_text("Immagine pronta nella bozza", timeout=10000)
    expect(page.locator("#road-editor .road-cover-preview")).to_be_visible()
    page.wait_for_function("document.querySelector('#road-editor .road-cover-preview').naturalWidth > 0")
    page.locator("#road-editor").get_by_label("Testo alternativo").fill("Copertina di prova della qualificazione")
    page.locator("#road-editor").get_by_label("Posizione orizzontale").evaluate("e => { e.value='38'; e.dispatchEvent(new Event('input',{bubbles:true})); }")
    page.locator("#road-save").click()
    expect(page.locator("#road-status")).to_contain_text("Bozza salvata")
    page.reload()
    page.locator("#road-list li").nth(1).get_by_role("button").first.click()
    expect(page.locator("#road-editor").get_by_label("Testo alternativo")).to_have_value("Copertina di prova della qualificazione")
    assert page.locator("#road-cover-title").is_visible()
    shot(page, "studio-roadmap-copertina", True)
    page.locator("#road-preview").click()
    expect(page.frame_locator("#road-review iframe").locator(".phase")).to_have_count(9)
    preview_covers = page.frame_locator("#road-review iframe").locator("img[alt='Copertina di prova della qualificazione']")
    expect(preview_covers).to_have_count(2)
    assert preview_covers.evaluate_all("async imgs => { await Promise.all(imgs.map(img => { img.loading='eager'; return img.decode(); })); return imgs.every(img => img.naturalWidth > 0 && img.dataset.cropX === '38'); }")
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
    page.locator("#announcements-open").click()
    page.locator("#announcement-new").click()
    notices = page.locator("#section-annunci")
    notices.get_by_label("Titolo", exact=True).fill("Annuncio UI fittizio")
    notices.get_by_label("Testo", exact=True).fill("Testo di prova per l’anteprima del messaggio.")
    notices.get_by_role("button", name="Salva bozza").click()
    expect(notices.get_by_role("status")).to_contain_text("Bozza annuncio salvata")
    notices.get_by_role("button", name="Prepara anteprima invio").click()
    expect(notices.get_by_text("Destinatari confermati: 0")).to_be_visible()
    expect(notices.locator("#announcement-send")).to_be_disabled()
    page.locator('[data-studio-link="diario"]').click()
    page.locator("#draft-list").get_by_role("button", name="Fixture UI · La valle immaginaria", exact=False).first.click()
    page.get_by_role("button", name="Pubblica…").click()
    expect(page.get_by_role("dialog")).to_be_visible()
    expect(page.get_by_role("button", name="Conferma pubblicazione")).to_be_disabled()
    page.locator("#accept-publish").check()
    page.get_by_role("button", name="Conferma pubblicazione").click()
    expect(page.get_by_role("dialog")).to_be_hidden()
    expect(page.locator("#draft-list").get_by_role("button", name="Fixture UI · La valle immaginaria", exact=False).first).to_contain_text("Online", timeout=12000)
    article_slug = page.locator("#slug").input_value()
    assert page.goto(BASE + "/local/site/diario/" + article_slug + ".html").status == 200
    check_static_palette(page)
    fit(page)
    assert page.goto(BASE + "/admin/#diario").status == 200
    expect(page.locator("#identity")).to_contain_text("Owner")

    for width in (768, 360):
        page.set_viewport_size({"width": width, "height": 850})
        fit(page)
        if width == 360:
            page.locator("#applications-open").click()
            fit(page)
            assert page.evaluate("document.documentElement.scrollWidth === document.documentElement.clientWidth")
            shot(page, "studio-candidature-mobile")
            page.locator('[data-studio-link="diario"]').click()
        expect(page.locator("#section-diario")).to_be_visible()
        if not page.locator("#editor").is_visible():
            pane = page.locator('[data-pane="editor"]')
            if pane.is_visible(): pane.click()
        expect(page.get_by_role("heading", name="Scrivi", exact=True)).to_be_visible()
    page.set_viewport_size({"width": 360, "height": 850})
    page.goto(BASE + PREFIX + "collabora.html")
    candidature = page.locator('[data-form="application"]')
    candidature.get_by_label("Nome utente Discord").fill("fixture_ui")
    candidature.get_by_label("Nome utente GitHub").fill("fixture-ui-" + uuid4().hex[:8])
    candidature.get_by_label("Ho almeno 14 anni").check()
    candidature.get_by_role("button", name="Continua").click()
    candidature.locator('select[name="interest"]').select_option("Altro")
    candidate_role = candidature.get_by_label("Specifica ruolo di interesse")
    expect(candidate_role).to_have_attribute("required", "")
    candidate_role.fill("Test UI locale")
    candidature.get_by_role("button", name="Continua").click()
    candidature.locator('select[name="agent"]').select_option("Altro")
    candidate_agent = candidature.get_by_label("Specifica agente ai")
    expect(candidate_agent).to_have_attribute("required", "")
    candidate_agent.fill("Agente di prova")
    candidature.get_by_label("Breve motivazione").fill("Invio fittizio per verificare il flusso della candidatura.")
    candidature.get_by_role("button", name="Continua").click()
    candidature.get_by_role("button", name="Invia candidatura").click()
    expect(candidature.get_by_role("status")).to_contain_text("Richiesta di prova ricevuta", timeout=15000)
    suggestion = page.locator('[data-form="suggestion"]')
    suggestion.get_by_label("Titolo", exact=True).fill("Proposta fittizia UI")
    suggestion.get_by_label("Testo", exact=True).fill("Invio fittizio per verificare il flusso dei suggerimenti.")
    suggestion.get_by_role("button", name="Invia suggerimento").click()
    expect(suggestion.get_by_role("status")).to_contain_text("Richiesta di prova ricevuta", timeout=15000)
    page.goto(BASE + "/admin/#applications")
    expect(page.locator("#applications-enabled")).to_be_checked()
    page.locator("#applications-enabled").uncheck()
    expect(page.locator("#applications-message")).to_have_value("Le candidature apriranno il 7 gennaio 2027.")
    page.locator("#applications-save").click()
    page.locator("#action-accept").click()
    expect(page.locator("#applications-enabled")).not_to_be_checked()
    expect(page.locator("#applications-status")).to_contain_text("versione")
    assert not page.evaluate("fetch('/api/public/availability').then(r=>r.json()).then(data=>data.application)")
    assert not errors, errors
    context.close()
    print("Studio con autosave, copertina, anteprima in sandbox, composizione mobile, conferma owner e moduli simulati")


def follower_ui(browser):
    context = browser.new_context(viewport={"width": 360, "height": 850})
    page = context.new_page()
    page.goto(BASE + PREFIX + "segui.html")
    page.locator("[data-subscribe]").click()
    page.get_by_role("button", name="Simula iscritto").click()
    page.get_by_label("Desidero ricevere gli annunci").check()
    page.get_by_role("button", name="Mandami il DM di prova").click()
    expect(page.get_by_role("status")).to_contain_text("ha accettato", timeout=10000)
    page.get_by_role("link", name="Apri conferma nel DM simulato").click()
    page.get_by_role("button", name="Conferma iscrizione").click()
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
        expect(page.get_by_role("heading", name="Una Terra. Infinite storie.")).to_be_visible()
        check_nile(page)
        page.set_viewport_size({"width": 360, "height": 800})
        page.reload()
        fit(page)
        check_nile(page)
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
        expect(page.get_by_role("link", name="Fixture: un articolo immaginario", exact=True)).to_be_visible()
    page.goto(STATIC + PREFIX + "diario.html")
    shot(page, "diario-fixture-statica", True)
    page.close()
    page = browser.new_page()
    page.on("response", lambda response: failed_apis.append(response.url) if response.status >= 400 else None)
    page.goto(STATIC + "/collabora.html")
    expect(page.locator('[data-flow-status="suggestion"]')).to_contain_text("Non riusciamo a verificare lo stato")
    expect(page.locator('[data-form="suggestion"]')).to_have_count(0)
    assert any(url.startswith(STATIC + "/api/") for url in failed_apis)
    print("Snapshot e articoli in / e sotto il prefisso, senza JS e senza NAS, moduli non disponibili")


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
