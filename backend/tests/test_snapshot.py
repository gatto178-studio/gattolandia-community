import hashlib
import io
import json
import os
import sys
import unittest
import urllib.error
import urllib.request
from html.parser import HTMLParser
from xml.etree import ElementTree
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from scripts.pages_snapshot import NoRedirect, extract, main, open_checked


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
                self.assertIn("ray-fixture-123", text)
                self.assertNotIn("secret response body", text)
        self.assertIsNone(NoRedirect().redirect_request(None, None, None, None, None, None))

    def test_runner_reports_failed_package_without_digest_and_success_with_digest(self):
        class Response:
            status = 204
            headers = {"Content-Type": "application/json"}

            def __enter__(self): return self
            def __exit__(self, *_args): return False

        class Opener:
            def __init__(self): self.request = None
            def open(self, request, timeout):
                self.request = request
                return Response()

        env_keys = ("REVISION", "SNAPSHOT_DIGEST", "PACKAGE_RESULT", "DEPLOY_RESULT", "REPORT_TOKEN")
        prior = {key: os.environ.get(key) for key in env_keys}
        os.environ.update({"REVISION": "034d1d63-7c0f-47b3-9155-4099afb61d3a",
                           "SNAPSHOT_DIGEST": "", "PACKAGE_RESULT": "failure", "DEPLOY_RESULT": "skipped",
                           "REPORT_TOKEN": "fixture-report-token"})
        try:
            opener = Opener()
            main(["pages_snapshot.py", "report"], opener)
            failure = json.loads(opener.request.data)
            self.assertEqual(failure, {"result": "error"})
            self.assertTrue(opener.request.full_url.endswith("/report"))
            self.assertEqual(opener.request.get_method(), "POST")

            digest = "c" * 64
            os.environ.update({"SNAPSHOT_DIGEST": digest, "PACKAGE_RESULT": "success", "DEPLOY_RESULT": "success"})
            opener = Opener()
            main(["pages_snapshot.py", "report"], opener)
            self.assertEqual(json.loads(opener.request.data), {"result": "online", "digest": digest})

            os.environ["SNAPSHOT_DIGEST"] = "bad"
            with self.assertRaisesRegex(RuntimeError, "digest assente o non valido"):
                main(["pages_snapshot.py", "report"], Opener())
        finally:
            for key, value in prior.items():
                if value is None: os.environ.pop(key, None)
                else: os.environ[key] = value


if __name__ == "__main__":
    unittest.main()
