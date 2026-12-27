import hashlib
import io
import os
import shutil
import sys
import unittest
import urllib.error
import urllib.request
from html.parser import HTMLParser
from xml.etree import ElementTree
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from scripts.pages_snapshot import GENERATED, PAGES, NoRedirect, download_snapshot, extract, open_checked


class SnapshotVerifier(unittest.TestCase):
    def setUp(self):
        self.data = Path(os.environ.get("GATTO_TEST_WORK", "data/community-verifications"))

    def test_exact_hash_and_only_public_files(self):
        original = (self.data / "snapshot-fixture.zip").read_bytes()
        digest = hashlib.sha256(original).hexdigest()
        with TemporaryDirectory(dir=self.data) as area:
            output = Path(area) / "site"
            extract(original, digest, output)
            self.assertTrue((output / ".nojekyll").is_file())
            self.assertTrue((output / "diario/fixture-immaginaria.html").is_file())
            self.assertFalse((output / "backend").exists())
            with self.assertRaisesRegex(ValueError, "Impronta"):
                extract(original + b"alterato", digest, Path(area) / "bad-hash")
            self.assertFalse((Path(area) / "bad-hash").exists())

    def test_generated_media_accept_only_uuid_webp_alongside_old_snapshot(self):
        with TemporaryDirectory(dir=self.data) as area:
            source = (self.data / "snapshot-fixture.zip").read_bytes()
            valid = [
                "assets/galleria/034d1d63-7c0f-47b3-9155-4099afb61d3a.webp",
                "assets/diario/134d1d63-7c0f-47b3-9155-4099afb61d3a.webp",
                "assets/persone/234d1d63-7c0f-47b3-9155-4099afb61d3a.webp",
                "assets/roadmap/334d1d63-7c0f-47b3-9155-4099afb61d3a.webp",
            ]
            invalid = ["assets/galleria/upload.html", "assets/galleria/../../config.yml", "assets/diario/not-an-id.webp",
                       "assets/persone/upload.webp", "assets/persone/234d1d63-7c0f-47b3-9155-4099afb61d3a.png"]
            invalid.extend(["assets/roadmap/upload.webp", "assets/roadmap/../../private.sqlite",
                            "assets/roadmap/334d1d63-7c0f-47b3-9155-4099afb61d3a.png"])
            for name in (*valid, *invalid):
                bundle = io.BytesIO()
                with ZipFile(io.BytesIO(source)) as old, ZipFile(bundle, "w") as new:
                    for member in old.namelist():
                        new.writestr(member, old.read(member))
                    new.writestr(name, b"fixture")
                archive = bundle.getvalue()
                target = Path(area) / name.split("/")[1]
                if name in valid:
                    extract(archive, hashlib.sha256(archive).hexdigest(), target)
                    self.assertTrue((target / name).is_file())
                else:
                    with self.assertRaisesRegex(ValueError, "non pubblico"):
                        extract(archive, hashlib.sha256(archive).hexdigest(), target)

    def test_canonicals_open_graph_and_sitemap(self):
        class Metadata(HTMLParser):
            def __init__(self):
                super().__init__()
                self.values = {}
                self.in_title = False

            def handle_starttag(self, tag, attrs):
                attrs = dict(attrs)
                self.in_title = tag == "title"
                if tag == "link" and attrs.get("rel") == "canonical":
                    self.values["canonical"] = attrs["href"]
                if tag == "meta":
                    self.values[attrs.get("name", attrs.get("property"))] = attrs.get("content")

            def handle_data(self, data):
                if self.in_title:
                    self.values["title"] = data

            def handle_endtag(self, tag):
                if tag == "title":
                    self.in_title = False

        with ZipFile(self.data / "snapshot-fixture.zip") as archive:
            locations = {item.text for item in ElementTree.fromstring(archive.read("sitemap.xml")).findall(".//{*}loc")}
            self.assertEqual(len(locations), 10)
            titles, descriptions = set(), set()
            for path in (name for name in archive.namelist() if name.endswith(".html")):
                parser = Metadata()
                parser.feed(archive.read(path).decode())
                meta = parser.values
                canonical = "https://gattolandia.gattogamer178.it/" + ("" if path == "index.html" else path)
                self.assertIn(canonical, locations)
                self.assertEqual(meta["canonical"], canonical)
                self.assertEqual(meta["og:url"], canonical)
                self.assertEqual(meta["og:description"], meta["description"])
                self.assertTrue(meta["og:image:alt"])
                self.assertNotIn(meta.get("robots"), {"noindex", "noindex,nofollow"})
                titles.add(meta["title"])
                descriptions.add(meta["description"])
            self.assertEqual(len(titles), 10)
            self.assertEqual(len(descriptions), 10)
            self.assertIn(b"Sitemap: https://gattolandia.gattogamer178.it/sitemap.xml", archive.read("robots.txt"))

    def test_root_export_never_extracts_excluded_files(self):
        invalid = (self.data / "snapshot-invalid.zip").read_bytes()
        with TemporaryDirectory(dir=self.data) as area:
            with self.assertRaisesRegex(ValueError, "non pubblico"):
                extract(invalid, hashlib.sha256(invalid).hexdigest(), Path(area) / "invalid")
            self.assertFalse((Path(area) / "invalid").exists())
            archive = Path(area) / "traversal.zip"
            with ZipFile(archive, "w") as bundle:
                with ZipFile(self.data / "snapshot-fixture.zip") as original:
                    for member in original.infolist():
                        bundle.writestr(member.filename, original.read(member.filename))
                bundle.writestr("../fuori.txt", "fixture")
            contents = archive.read_bytes()
            with self.assertRaisesRegex(ValueError, "non pubblico"):
                extract(contents, hashlib.sha256(contents).hexdigest(), Path(area) / "traversal")

    def test_runner_reports_download_failures_without_leaking_body_or_headers(self):
        class Opener:
            def __init__(self, status):
                self.status = status

            def open(self, request, timeout):
                raise urllib.error.HTTPError(request.full_url, self.status, "fixture", {
                    "Content-Type": "application/json", "CF-Ray": "ray-fixture-123",
                }, io.BytesIO(b"secret response body"))

        for status in (401, 403, 404):
            with self.subTest(status=status):
                with self.assertRaises(RuntimeError) as error:
                    open_checked(Opener(status), urllib.request.Request("https://api.example.invalid/snapshot"), 1, "download snapshot")
                text = str(error.exception)
                self.assertIn(f"HTTP {status}", text)
                self.assertIn("application/json", text)
                self.assertNotIn("secret response body", text)
        self.assertIsNone(NoRedirect().redirect_request(None, None, None, None, None, None))

    def test_runner_exports_only_filtered_failure_metadata(self):
        class Opener:
            def open(self, request, timeout):
                raise urllib.error.HTTPError(request.full_url, 403, "fixture", {
                    "Content-Type": "application/json", "CF-Ray": "a6b27dcd1e46eb63-SEA",
                }, io.BytesIO(b"never expose this body"))

        with TemporaryDirectory(dir=self.data) as area:
            output = Path(area) / "github-output"
            previous = os.environ.get("GITHUB_OUTPUT")
            os.environ["GITHUB_OUTPUT"] = str(output)
            try:
                with self.assertRaises(RuntimeError):
                    open_checked(Opener(), urllib.request.Request("https://api.example.invalid/internal"), 1, "download-snapshot")
            finally:
                if previous is None: os.environ.pop("GITHUB_OUTPUT", None)
                else: os.environ["GITHUB_OUTPUT"] = previous
            data = output.read_text(encoding="utf-8")
            self.assertIn("failure_phase=download-snapshot", data)
            self.assertIn("failure_http=403", data)
            self.assertIn("failure_type=application/json", data)
            self.assertNotIn("never expose", data)

    def test_storage_privato_download_digest_allowlist_e_nessun_richiami_al_nas(self):
        archive = (self.data / "snapshot-fixture.zip").read_bytes()
        digest = hashlib.sha256(archive).hexdigest()
        revision = "034d1d63-7c0f-47b3-9155-4099afb61d3a"
        env_keys = ("PAGES_S3_ENDPOINT", "PAGES_S3_BUCKET", "PAGES_S3_REGION", "PAGES_S3_PREFIX",
                    "PAGES_S3_READ_ACCESS_KEY_ID", "PAGES_S3_READ_SECRET_ACCESS_KEY", "GITHUB_OUTPUT")
        prior = {key: os.environ.get(key) for key in env_keys}
        try:
            with TemporaryDirectory(dir=self.data) as area:
                output_file = (Path(area) / "github-output").resolve()
                os.environ.update({"PAGES_S3_ENDPOINT": "https://account.r2.cloudflarestorage.com",
                    "PAGES_S3_BUCKET": "private-pages", "PAGES_S3_REGION": "auto", "PAGES_S3_PREFIX": "pages-snapshots",
                    "PAGES_S3_READ_ACCESS_KEY_ID": "fixture-read-id", "PAGES_S3_READ_SECRET_ACCESS_KEY": "fixture-read-secret",
                    "GITHUB_OUTPUT": str(output_file)})
                class Response:
                    def __init__(self, body): self.body = io.BytesIO(body)
                    def __enter__(self): return self
                    def __exit__(self, *_args): return False
                    def read(self, size=-1): return self.body.read(size)
                class Opener:
                    def __init__(self, status=200, body=archive): self.request = None; self.status = status; self.body = body
                    def open(self, request, timeout):
                        self.request = request
                        if self.status != 200:
                            raise urllib.error.HTTPError(request.full_url, self.status, "fixture", {"Content-Type": "application/json"}, io.BytesIO(b"not logged"))
                        return Response(self.body)
                opener = Opener()
                previous = os.getcwd()
                os.chdir(area)
                try:
                    download_snapshot(opener, revision, digest)
                    self.assertTrue((Path("pages-artifact") / "index.html").is_file())
                    names = {path.relative_to("pages-artifact").as_posix() for path in Path("pages-artifact").rglob("*") if path.is_file()}
                    self.assertTrue(all(name in PAGES or GENERATED.fullmatch(name) for name in names))
                    self.assertTrue(opener.request.full_url.startswith("https://account.r2.cloudflarestorage.com/private-pages/pages-snapshots/"))
                    self.assertNotIn("api-gattolandia", opener.request.full_url)
                    self.assertEqual(opener.request.get_method(), "GET")
                    self.assertIn("AWS4-HMAC-SHA256", opener.request.get_header("Authorization"))
                    self.assertIn(f"digest={digest}", output_file.read_text(encoding="utf-8"))
                    shutil.rmtree("pages-artifact")
                    with self.assertRaisesRegex(ValueError, "Impronta"):
                        download_snapshot(Opener(body=archive + b"x"), revision, digest)
                    self.assertFalse(Path("pages-artifact").exists())
                    with self.assertRaisesRegex(RuntimeError, "HTTP 404"):
                        download_snapshot(Opener(status=404), revision, digest)
                finally:
                    os.chdir(previous)
        finally:
            for key, value in prior.items():
                if value is None: os.environ.pop(key, None)
                else: os.environ[key] = value


if __name__ == "__main__":
    unittest.main()
