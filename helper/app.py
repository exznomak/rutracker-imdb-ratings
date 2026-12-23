"""rutracker-helper: optional ratings server for the RuTracker IMDb Ratings Chrome extension.

  POST /api/lookup   {"items": [{"titles": [...], "year": 2007, "year_end": null, "series": false}],
                      "ids": ["tt0477348"]}  -> {"items": [match|null, ...], "ids": {tt: match}}
  POST /api/library  {"ids": [...]}           -> {tt: {"kind": "movie"|"tvshow", "watched": bool}}
  GET  /api/health                            -> {"ok", "index_ratings", "index_full", "kodi_db"}

Reads the IMDb index (build_index.py) and Kodi's video database, both read-only. Listens on this computer
only unless RTH_HOST and RTH_ALLOW say otherwise. There is no login: do not put it on the internet.
"""
import logging
import os
import time
from pathlib import Path

from aiohttp import web

import core
from access import SECURITY_HEADERS, client_allowed, host_allowed, parse_nets

HOST = os.getenv("RTH_HOST", "127.0.0.1")
PORT = int(os.getenv("RTH_PORT", "8775"))
ALLOW = parse_nets(os.getenv("RTH_ALLOW", "127.0.0.0/8,::1/128"))
INDEX = Path(os.getenv("RTH_INDEX", str(Path.home() / "rutracker-helper-data" / "imdb-index.db")))
KODI_DB_DIR = Path(os.getenv("RTH_KODI_DB", str(Path.home() / ".kodi" / "userdata" / "Database")))
MAX_ITEMS = 200


@web.middleware
async def guard(request, handler):
    if not client_allowed(request.remote, ALLOW):
        return web.Response(status=403, text="address not in RTH_ALLOW")
    if not host_allowed(request.host):
        return web.Response(status=421, text="use this computer's LAN address")
    if request.method == "POST":
        origin = request.headers.get("Origin", "")
        if origin and not origin.startswith("chrome-extension://"):
            return web.Response(status=403, text="extension only")
        if request.headers.get("X-RT-Helper") != "1" or request.content_type != "application/json":
            return web.Response(status=400, text="missing X-RT-Helper header or JSON body")
    try:
        resp = await handler(request)
    except web.HTTPException as exc:
        resp = exc
    resp.headers.update(SECURITY_HEADERS)
    resp.headers["Cache-Control"] = "no-store"
    return resp


async def body(request):
    try:
        data = await request.json()
    except ValueError:
        raise web.HTTPBadRequest(text="bad JSON")
    if not isinstance(data, dict):
        raise web.HTTPBadRequest(text="JSON object expected")
    return data


def _int(v):
    return v if isinstance(v, int) and 1870 <= v <= 2100 else None


async def handle_lookup(request):
    data = await body(request)
    items, ids = data.get("items") or [], data.get("ids") or []
    if not isinstance(items, list) or not isinstance(ids, list) or len(items) + len(ids) > MAX_ITEMS:
        raise web.HTTPBadRequest(text="items/ids: lists, %d entries at most" % MAX_ITEMS)
    if not INDEX.exists():
        raise web.HTTPServiceUnavailable(text="index not built yet")
    db = core.open_ro(INDEX)
    try:
        out = []
        for it in items:
            titles = [t for t in (it.get("titles") or []) if isinstance(t, str)][:6] if isinstance(it, dict) else []
            out.append(core.lookup(db, titles, _int(it.get("year")), _int(it.get("year_end")),
                                   bool(it.get("series"))) if titles else None)
        by_id = core.ratings_by_id(db, [i for i in ids if isinstance(i, str)])
    finally:
        db.close()
    return web.json_response({"items": out, "ids": by_id})


async def handle_library(request):
    data = await body(request)
    ids = data.get("ids") or []
    if not isinstance(ids, list) or len(ids) > MAX_ITEMS:
        raise web.HTTPBadRequest(text="ids: list, %d at most" % MAX_ITEMS)
    path = core.kodi_db(KODI_DB_DIR)
    if not path:
        raise web.HTTPServiceUnavailable(text="Kodi database not found")
    db = core.open_ro(path)
    try:
        return web.json_response(core.library(db, [i for i in ids if isinstance(i, str)]))
    finally:
        db.close()


async def handle_health(_request):
    out = {"ok": True, "index_ratings": None, "index_full": None, "kodi_db": None}
    if INDEX.exists():
        db = core.open_ro(INDEX)
        try:
            m = dict(db.execute("SELECT k, v FROM meta").fetchall())
        finally:
            db.close()
        out["index_ratings"] = time.strftime("%Y-%m-%d %H:%M", time.localtime(int(m.get("ratings", 0))))
        out["index_full"] = time.strftime("%Y-%m-%d %H:%M", time.localtime(int(m.get("full", 0))))
    path = core.kodi_db(KODI_DB_DIR)
    out["kodi_db"] = path.name if path else None
    return web.json_response(out)


def make_app():
    app = web.Application(client_max_size=4 * 1024 * 1024, middlewares=[guard])
    app.router.add_post("/api/lookup", handle_lookup)
    app.router.add_post("/api/library", handle_library)
    app.router.add_get("/api/health", handle_health)
    return app


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    web.run_app(make_app(), host=HOST, port=PORT, access_log=None, print=None)
