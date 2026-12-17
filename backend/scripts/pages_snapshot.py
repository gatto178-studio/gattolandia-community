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


def response_error(phase, error):
    status = getattr(error, "code", 0) or 0
    headers = getattr(error, "headers", {}) or {}
    raw_type = headers.get("Content-Type", "")
    content_type = raw_type if re.fullmatch(r"[A-Za-z0-9!#$&^_.+-]+/[A-Za-z0-9!#$&^_.+-]+", raw_type) else "unknown"
    ray = headers.get("CF-Ray", "")
    suffix = f", Ray ID {ray}" if re.fullmatch(r"[A-Za-z0-9-]{1,100}", ray) else ""
    return RuntimeError(f"{phase}: HTTP {status}, risposta {content_type}{suffix}")


def open_checked(opener, request, timeout, phase):
    try:
        return opener.open(request, timeout=timeout)
    except urllib.error.HTTPError as error:
        raise response_error(phase, error) from None
    except (urllib.error.URLError, TimeoutError, OSError):
        raise RuntimeError(f"{phase}: errore di rete o timeout") from None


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


def main(argv=None, opener=None):
    argv = argv or sys.argv
    revision = os.environ.get("REVISION", "")
    if not re.fullmatch(REVISION, revision):
        raise SystemExit("ID revisione non valido")
    opener = opener or urllib.request.build_opener(NoRedirect)
    url = f"{ORIGIN}/internal/snapshots/{revision}"
    if argv[1] == "download":
        request = urllib.request.Request(url, headers={"Authorization": "Bearer " + os.environ["DOWNLOAD_TOKEN"]})
        with open_checked(opener, request, 30, "download snapshot") as response:
            digest = response.headers.get("X-Snapshot-SHA256", "")
            archive = response.read(MAX_BYTES + 1)
        if len(archive) > MAX_BYTES:
            raise ValueError("Archivio troppo grande")
        try:
            extract(archive, digest, Path("pages-artifact"))
        except (ValueError, OSError) as error:
            raise RuntimeError(f"validazione snapshot: {error}") from None
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as file:
            file.write(f"digest={digest}\n")
    else:
        import json
        digest = os.environ.get("SNAPSHOT_DIGEST", "")
        package = os.environ.get("PACKAGE_RESULT", "failure")
        deploy = os.environ.get("DEPLOY_RESULT", "failure")
        succeeded = package == "success" and deploy == "success"
        if succeeded and not re.fullmatch(r"[a-f0-9]{64}", digest):
            raise RuntimeError("report esito: digest assente o non valido dopo il deploy")
        result = "online" if succeeded else "error"
        data = {"result": result}
        if digest:
            if not re.fullmatch(r"[a-f0-9]{64}", digest):
                raise RuntimeError("report esito: digest non valido")
            data["digest"] = digest
        data = json.dumps(data).encode()
        request = urllib.request.Request(url + "/report", data=data, method="POST", headers={
            "Authorization": "Bearer " + os.environ["REPORT_TOKEN"], "Content-Type": "application/json",
        })
        with open_checked(opener, request, 12, "report esito") as response:
            if response.status not in {200, 202, 204}:
                raise RuntimeError(f"report esito: HTTP {response.status}, risposta {response.headers.get('Content-Type', 'unknown')}")
            pass


if __name__ == "__main__":
    try:
        main()
    except RuntimeError as error:
        print(str(error), file=sys.stderr)
        raise SystemExit(1)
