import tempfile
import unittest
import sqlite3
from pathlib import Path

from aiohttp.test_utils import AioHTTPTestCase

import app
from tests.test_core import build

H = {"X-RT-Helper": "1", "Host": "192.168.1.10:8775"}


class Api(AioHTTPTestCase):
    async def get_application(self):
        self.tmp = tempfile.TemporaryDirectory()
        app.INDEX = Path(self.tmp.name) / "imdb-index.db"
        app.KODI_DB_DIR = Path(self.tmp.name)
        disk = sqlite3.connect(app.INDEX)
        build().backup(disk)
        disk.execute("INSERT INTO meta VALUES ('full', '1765000000'), ('ratings', '1765000000')")
        disk.commit()
        disk.close()
        return app.make_app()

    async def asyncTearDown(self):
        await super().asyncTearDown()
        self.tmp.cleanup()

    async def test_lookup(self):
        r = await self.client.post("/api/lookup", headers=H, json={
            "items": [{"titles": ["Старикам тут не место", "No Country for Old Men"], "year": 2007},
                      {"titles": ["Nothing"], "year": 2000}], "ids": ["tt0090605"]})
        self.assertEqual(r.status, 200)
        d = await r.json()
        self.assertEqual(d["items"][0]["id"], "tt0477348")
        self.assertIsNone(d["items"][1])
        self.assertEqual(d["ids"]["tt0090605"]["rating"], 8.4)

    async def test_health(self):
        r = await self.client.get("/api/health", headers=H)
        d = await r.json()
        self.assertTrue(d["ok"] and d["index_ratings"])
        self.assertIsNone(d["kodi_db"])

    async def test_refuses_web_pages(self):
        for headers, status in (({"Host": H["Host"]}, 400), ({**H, "Origin": "https://example.com"}, 403),
                                ({**H, "Host": "example.com"}, 421)):
            r = await self.client.post("/api/lookup", headers=headers, json={"items": []})
            self.assertEqual(r.status, status)
        r = await self.client.post("/api/lookup", headers={**H, "Origin": "chrome-extension://abc"}, json={"items": []})
        self.assertEqual(r.status, 200)

    async def test_refuses_other_networks(self):
        allow, app.ALLOW = app.ALLOW, app.parse_nets("10.9.9.0/24")
        try:
            self.assertEqual((await self.client.get("/api/health", headers=H)).status, 403)
        finally:
            app.ALLOW = allow


if __name__ == "__main__":
    unittest.main()
