"""Runner Pages. The URL and the only archive members are defined in this checkout."""
import hashlib
import io
import os
import re
import sys
import urllib.error
import urllib.request
from pathlib import Path
from zipfile import ZipFile

ORIGIN = "https://api-gattolandia.gattogamer178.it"
MAX_BYTES = 80 * 1024 * 1024
PAGES = {
    "index.html", "mondo.html", "roadmap.html", "diario.html", "galleria.html",
    "chi-siamo.html", "collabora.html", "privacy.html", "segui.html", ".nojekyll", "robots.txt", "sitemap.xml",
    "assets/css/site.css", "assets/js/site.js", "assets/js/forms.js",
    "assets/gattolandia-simbolo.webp", "assets/gattolandia-icon-16.png", "assets/gattolandia-icon-32.png", "assets/icons.svg", "assets/LICENSE-Lucide.txt", "assets/hero.webp", "assets/hero-small.webp",
    "assets/isola.webp", "assets/isola-small.webp", "assets/isola-marchio.webp", "assets/wordmark.webp",
    "assets/gatto-personale.webp", "assets/studio.webp",
    "assets/fonts/Sora.ttf", "assets/fonts/Manrope.ttf", "assets/fonts/OFL-Sora.txt", "assets/fonts/OFL-Manrope.txt",
}
PAGES.update({"assets/js/atlante.js", "assets/atlante/01-isola-oro.webp", "assets/atlante/02-sezione-carsica.webp",
              "assets/atlante/01-isola-oro-800.webp", "assets/atlante/02-sezione-carsica-800.webp"})
for shot, count in (("isola", 64), ("mondo", 24)):
    PAGES.update(f"assets/atlante/{shot}-{frame:03}.webp" for frame in range(count))

REVISION = r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}"
GENERATED = re.compile(r"(diario/[a-z0-9]+(?:-[a-z0-9]+)*\.html|assets/diario/misure\.css|assets/diario/" + REVISION + r"\.webp)")


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def extract(archive, digest, output):
    if not re.fullmatch(r"[a-f0-9]{64}", digest) or hashlib.sha256(archive).hexdigest() != digest:
        raise ValueError("Impronta dello snapshot non valida")
    with ZipFile(io.BytesIO(archive)) as bundle:
        members = bundle.infolist()
        names = {member.filename for member in members}
        if len(names) != len(members) or not PAGES <= names:
            raise ValueError("Snapshot incompleto o con voci duplicate")
        if any(name not in PAGES and not GENERATED.fullmatch(name) for name in names):
            raise ValueError("File non pubblico nell’archivio")
        if sum(member.file_size for member in members) > MAX_BYTES or len(members) > 4000:
            raise ValueError("Snapshot troppo grande")
        output.mkdir()
        for member in members:
            # Write only regular files to explicit, checked paths. Never honor ZIP file modes.
            target = output / member.filename
            target.parent.mkdir(parents=True, exist_ok=True)
            with target.open("xb") as file:
                file.write(bundle.read(member))


def main():
    revision = os.environ.get("REVISION", "")
    if not re.fullmatch(REVISION, revision):
        raise SystemExit("ID revisione non valido")
    opener = urllib.request.build_opener(NoRedirect)
    url = f"{ORIGIN}/internal/snapshots/{revision}"
    if sys.argv[1] == "download":
        request = urllib.request.Request(url, headers={"Authorization": "Bearer " + os.environ["DOWNLOAD_TOKEN"]})
        with opener.open(request, timeout=30) as response:
            digest = response.headers.get("X-Snapshot-SHA256", "")
            archive = response.read(MAX_BYTES + 1)
        if len(archive) > MAX_BYTES:
            raise ValueError("Archivio troppo grande")
        extract(archive, digest, Path("pages-artifact"))
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as file:
            file.write(f"digest={digest}\n")
    else:
        import json
        digest = os.environ["SNAPSHOT_DIGEST"]
        result = os.environ["DEPLOY_RESULT"]
        if not re.fullmatch(r"[a-f0-9]{64}", digest) or result not in {"success", "failure", "cancelled", "skipped"}:
            raise ValueError("Esito privo di revisione verificata")
        data = json.dumps({"digest": digest, "result": "online" if result == "success" else "error"}).encode()
        request = urllib.request.Request(url + "/report", data=data, method="POST", headers={
            "Authorization": "Bearer " + os.environ["REPORT_TOKEN"], "Content-Type": "application/json",
        })
        with opener.open(request, timeout=12):
            pass


if __name__ == "__main__":
    main()
