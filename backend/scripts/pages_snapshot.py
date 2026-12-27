"""Pages runner: reads one private S3 object and extracts the public allowlist."""
import hashlib
import hmac
import io
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from zipfile import ZipFile

MAX_BYTES = 80 * 1024 * 1024
PAGES = {
    "index.html", "mondo.html", "roadmap.html", "diario.html", "galleria.html",
    "chi-siamo.html", "collabora.html", "privacy.html", "segui.html", ".nojekyll", "robots.txt", "sitemap.xml",
    "assets/css/site.css", "assets/js/site.js", "assets/js/forms.js",
    "assets/gattolandia-simbolo.webp", "assets/gattolandia-icon-16.png", "assets/gattolandia-icon-32.png", "assets/icons.svg", "assets/LICENSE-Lucide.txt", "assets/hero.webp",
    "assets/wordmark.webp",
    "assets/gatto-personale.webp", "assets/studio.webp",
    "assets/fonts/Sora.ttf", "assets/fonts/Manrope.ttf", "assets/fonts/OFL-Sora.txt", "assets/fonts/OFL-Manrope.txt",
    "assets/js/atlante.js", "assets/atlante/01-isola-oro.webp", "assets/atlante/02-sezione-carsica.webp",
    "assets/js/nilo.js", "assets/js/carta.js", "assets/carta/mondo.webp", "assets/carta/isola.webp",
}
for level, cols, rows in [(1, 4, 4), (2, 8, 7), (3, 16, 14), ("g", 4, 5)]:
    PAGES.update(f"assets/carta/{level}-{x}-{y}.webp" for x in range(cols) for y in range(rows))
for name in ["prato", "neve", "fortezza", "autunno", "ciliegi", "ghiaccio", "oceano", "tramonto", "cratere", *range(28)]:
    PAGES.update(f"assets/viaggio/{name}{size}.webp" for size in ("", "-m"))
PAGES.update(f"assets/atlante/mondo-{frame:03}.webp" for frame in range(24))

REVISION = r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}"
GENERATED = re.compile(r"(diario/[a-z0-9]+(?:-[a-z0-9]+)*\.html|assets/diario/misure\.css|assets/(?:diario|galleria|persone|roadmap)/" + REVISION + r"\.webp)")
CONTENT_TYPE = re.compile(r"[A-Za-z0-9!#$&^_.+-]+/[A-Za-z0-9!#$&^_.+-]+")


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def write_diagnostic(phase, status=0, content_type="unknown"):
    output = os.environ.get("GITHUB_OUTPUT")
    if not output:
        return
    safe_phase = phase if re.fullmatch(r"[a-z][a-z0-9-]{0,40}", phase) else "runner"
    safe_type = content_type if CONTENT_TYPE.fullmatch(content_type) else "unknown"
    with open(output, "a", encoding="utf-8") as file:
        file.write(f"failure_phase={safe_phase}\n")
        file.write(f"failure_http={status if isinstance(status, int) and 100 <= status <= 599 else 'n/a'}\n")
        file.write(f"failure_type={safe_type}\n")


def response_error(phase, error):
    status = getattr(error, "code", 0) or 0
    headers = getattr(error, "headers", {}) or {}
    raw_type = headers.get("Content-Type", "")
    content_type = raw_type if CONTENT_TYPE.fullmatch(raw_type) else "unknown"
    return RuntimeError(f"{phase}: HTTP {status}, risposta {content_type}")


def open_checked(opener, request, timeout, phase):
    try:
        return opener.open(request, timeout=timeout)
    except urllib.error.HTTPError as error:
        headers = getattr(error, "headers", {}) or {}
        raw_type = headers.get("Content-Type", "")
        content_type = raw_type if CONTENT_TYPE.fullmatch(raw_type) else "unknown"
        write_diagnostic(phase, getattr(error, "code", 0) or 0, content_type)
        raise response_error(phase, error) from None
    except (urllib.error.URLError, TimeoutError, OSError):
        write_diagnostic(phase)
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
            target = output / member.filename
            target.parent.mkdir(parents=True, exist_ok=True)
            with target.open("xb") as file:
                file.write(bundle.read(member))


def signed_get(endpoint, bucket, region, prefix, revision, access_key, secret_key, now=None):
    parsed = urllib.parse.urlsplit(endpoint)
    if parsed.scheme != "https" or not parsed.netloc or parsed.path not in ("", "/") or parsed.query or parsed.fragment or parsed.username:
        raise ValueError("Endpoint storage privato non valido")
    if not re.fullmatch(r"[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]", bucket):
        raise ValueError("Bucket storage non valido")
    if not re.fullmatch(r"[a-z0-9-]{1,32}", region) or not re.fullmatch(r"[A-Za-z0-9_-]+(?:/[A-Za-z0-9_-]+)*", prefix):
        raise ValueError("Percorso storage non valido")
    if not re.fullmatch(REVISION, revision):
        raise ValueError("ID revisione non valido")
    key = f"{prefix}/{revision}.zip"
    path = urllib.parse.quote(f"/{bucket}/{key}", safe="/-_.~")
    url = urllib.parse.urlunsplit((parsed.scheme, parsed.netloc, path, "", ""))
    moment = now or datetime.now(timezone.utc)
    amz_date = moment.strftime("%Y%m%dT%H%M%SZ")
    date = amz_date[:8]
    payload_hash = hashlib.sha256(b"").hexdigest()
    host = parsed.netloc.lower()
    canonical_headers = f"host:{host}\nx-amz-content-sha256:{payload_hash}\nx-amz-date:{amz_date}\n"
    signed_headers = "host;x-amz-content-sha256;x-amz-date"
    canonical = "\n".join(("GET", path, "", canonical_headers, signed_headers, payload_hash))
    scope = f"{date}/{region}/s3/aws4_request"
    string_to_sign = "\n".join(("AWS4-HMAC-SHA256", amz_date, scope,
                                 hashlib.sha256(canonical.encode()).hexdigest()))
    def key_hmac(key_bytes, value):
        return hmac.new(key_bytes, value.encode(), hashlib.sha256).digest()
    signing_key = key_hmac(key_hmac(key_hmac(key_hmac(("AWS4" + secret_key).encode(), date), region), "s3"), "aws4_request")
    signature = hmac.new(signing_key, string_to_sign.encode(), hashlib.sha256).hexdigest()
    authorization = (f"AWS4-HMAC-SHA256 Credential={access_key}/{scope}, "
                     f"SignedHeaders={signed_headers}, Signature={signature}")
    return urllib.request.Request(url, headers={
        "x-amz-content-sha256": payload_hash, "x-amz-date": amz_date, "Authorization": authorization,
    })


def download_snapshot(opener, revision, expected_digest):
    if not re.fullmatch(r"[a-f0-9]{64}", expected_digest):
        raise ValueError("Digest workflow non valido")
    required = ("PAGES_S3_ENDPOINT", "PAGES_S3_BUCKET", "PAGES_S3_REGION", "PAGES_S3_PREFIX",
                "PAGES_S3_READ_ACCESS_KEY_ID", "PAGES_S3_READ_SECRET_ACCESS_KEY")
    if any(not os.environ.get(key) for key in required):
        raise RuntimeError("Configurazione storage privato incompleta")
    request = signed_get(os.environ[required[0]], os.environ[required[1]], os.environ[required[2]],
                         os.environ[required[3]], revision, os.environ[required[4]], os.environ[required[5]])
    with open_checked(opener, request, 30, "download-snapshot") as response:
        archive = response.read(MAX_BYTES + 1)
    if len(archive) > MAX_BYTES:
        write_diagnostic("validate-snapshot")
        raise ValueError("Archivio troppo grande")
    actual = hashlib.sha256(archive).hexdigest()
    if actual != expected_digest:
        write_diagnostic("verify-digest")
        raise ValueError("Impronta dello snapshot non valida")
    try:
        extract(archive, expected_digest, Path("pages-artifact"))
    except (ValueError, OSError) as error:
        write_diagnostic("validate-snapshot")
        raise RuntimeError(f"validazione snapshot: {error}") from None
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as file:
        file.write(f"digest={expected_digest}\n")


def main(argv=None, opener=None):
    argv = argv or sys.argv
    if len(argv) != 2 or argv[1] != "download":
        raise SystemExit("Comando runner non valido")
    revision = os.environ.get("REVISION", "")
    if not re.fullmatch(REVISION, revision):
        raise SystemExit("ID revisione non valido")
    opener = opener or urllib.request.build_opener(NoRedirect)
    download_snapshot(opener, revision, os.environ.get("SNAPSHOT_DIGEST", ""))


if __name__ == "__main__":
    try:
        main()
    except RuntimeError as error:
        print(str(error), file=sys.stderr)
        raise SystemExit(1)
