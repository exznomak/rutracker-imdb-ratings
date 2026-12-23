"""Builds or refreshes the IMDb title index for rutracker-helper (run it daily if you like).

Ratings (about 9 MB) are refreshed on every run. The title files (basics + akas, several hundred MB) are
streamed again only when the index is older than FULL_DAYS. Streams straight from IMDb (nothing big is
written to disk), builds into a temp file, then swaps it in, so a failed run leaves the old index in place.

Usage: build_index.py [--full] [--db PATH]
"""
import argparse
import logging
import os
import shutil
import sqlite3
import sys
import time
import urllib.request
from pathlib import Path

import core

LOG = logging.getLogger("rutracker-index")
BASE = os.getenv("IMDB_DATASETS", "https://datasets.imdbws.com/")
DB = Path(os.getenv("RTH_INDEX", str(Path.home() / "rutracker-helper-data" / "imdb-index.db")))
FULL_DAYS = 7


def fetch(name):
    req = urllib.request.Request(BASE + name, headers={"User-Agent": "rutracker-helper/1"})
    return urllib.request.urlopen(req, timeout=120)


def meta(db, k):
    row = db.execute("SELECT v FROM meta WHERE k = ?", (k,)).fetchone()
    return row[0] if row else None


def full_build(path):
    tmp = path.with_suffix(".tmp")
    tmp.unlink(missing_ok=True)
    db = sqlite3.connect(tmp)
    db.executescript("PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF;" + core.SCHEMA)
    t = time.time()
    with fetch("title.ratings.tsv.gz") as s:
        keep = core.load_ratings(db, s)
    LOG.info("ratings: %d titles, %d with >= %d votes", db.execute("SELECT COUNT(*) FROM ratings").fetchone()[0],
             len(keep), core.MIN_VOTES)
    with fetch("title.basics.tsv.gz") as s:
        loaded = core.load_basics(db, s, keep)
    LOG.info("basics: %d films/series", len(loaded))
    del keep
    with fetch("title.akas.tsv.gz") as s:
        core.load_akas(db, s, loaded)
    core.finish_index(db)
    now = str(int(time.time()))
    db.executemany("INSERT OR REPLACE INTO meta VALUES (?,?)", [("full", now), ("ratings", now)])
    db.commit()
    LOG.info("names: %d, built in %d s", db.execute("SELECT COUNT(*) FROM names").fetchone()[0], time.time() - t)
    db.close()
    os.replace(tmp, path)


def ratings_only(path):
    tmp = path.with_suffix(".tmp")
    shutil.copyfile(path, tmp)
    db = sqlite3.connect(tmp)
    with fetch("title.ratings.tsv.gz") as s:
        core.load_ratings(db, s)
    db.execute("INSERT OR REPLACE INTO meta VALUES ('ratings', ?)", (str(int(time.time())),))
    db.commit()
    db.close()
    os.replace(tmp, path)
    LOG.info("ratings refreshed")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--full", action="store_true", help="rebuild titles even if the index is fresh")
    ap.add_argument("--db", type=Path, default=DB)
    a = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    a.db.parent.mkdir(parents=True, exist_ok=True)
    full = a.full or not a.db.exists()
    if not full:
        with core.open_ro(a.db) as db:
            full = time.time() - int(meta(db, "full") or 0) > FULL_DAYS * 86400
    (full_build if full else ratings_only)(a.db)


if __name__ == "__main__":
    sys.exit(main())
