"""rutracker-helper core: IMDb title index (build + lookup) and Kodi library lookup. Standard library only.

Index file (SQLite, built by build_index.py from IMDb's daily datasets, personal use):
  titles(id, type, year, end_year, title)   id = number part of the IMDb ID (tt0477348 -> 477348)
  names(key, id)                             normalized primary / original / English / Russian titles
  ratings(id, rating, votes)                 all titles, refreshed daily
"""
import gzip
import io
import re
import sqlite3
import unicodedata
from pathlib import Path

TYPES = {"movie", "tvMovie", "tvSeries", "tvMiniSeries", "tvSpecial", "video"}
SERIES = {"tvSeries", "tvMiniSeries"}
AKA_REGIONS = {"RU", "SUHH", "US", "GB", "XWW"}
AKA_LANGS = {"ru", "en"}
MIN_VOTES = 25  # titles with fewer votes are left out of the name index (keeps it small)

SCHEMA = """
CREATE TABLE titles (id INTEGER PRIMARY KEY, type TEXT, year INTEGER, end_year INTEGER, title TEXT);
CREATE TABLE names (key TEXT, id INTEGER);
CREATE TABLE ratings (id INTEGER PRIMARY KEY, rating REAL, votes INTEGER);
CREATE TABLE meta (k TEXT PRIMARY KEY, v TEXT);
"""


def normalize(s):
    """'Amélie & Co.' -> 'amelie and co'; 'Ёлки' -> 'елки'. Same key for spelling variants of one title."""
    s = unicodedata.normalize("NFC", s.lower()).replace("ё", "е").replace("й", "\0")  # keep й (NFKD splits it)
    s = unicodedata.normalize("NFKD", s)
    s = "".join(c for c in s if not unicodedata.combining(c)).replace("\0", "й").replace("&", " and ")
    return re.sub(r"[\W_]+", " ", s).strip()


def tt_num(tt):
    m = re.fullmatch(r"tt(\d{5,10})", tt or "")
    return int(m.group(1)) if m else None


def tt_str(num):
    return "tt%07d" % num


def tsv_rows(stream):
    """Rows of an IMDb .tsv.gz stream (binary), header skipped. IMDb writes \\N for empty."""
    text = io.TextIOWrapper(gzip.GzipFile(fileobj=stream), encoding="utf-8", newline="\n")
    next(text, None)
    for line in text:
        yield line.rstrip("\n").split("\t")


def _int(v):
    return int(v) if v and v != "\\N" and v.isdigit() else None


def load_ratings(db, stream):
    """Replaces the ratings table. Returns the set of IDs with at least MIN_VOTES votes."""
    db.execute("DELETE FROM ratings")
    keep, batch = set(), []
    for r in tsv_rows(stream):
        num, votes = tt_num(r[0]), _int(r[2])
        if num is None or votes is None:
            continue
        batch.append((num, float(r[1]), votes))
        if votes >= MIN_VOTES:
            keep.add(num)
        if len(batch) >= 50000:
            db.executemany("INSERT OR REPLACE INTO ratings VALUES (?,?,?)", batch)
            batch = []
    db.executemany("INSERT OR REPLACE INTO ratings VALUES (?,?,?)", batch)
    return keep


def load_basics(db, stream, keep):
    """titles + primary/original names for kept films and series. Returns the set of IDs loaded."""
    loaded, tb, nb = set(), [], []
    for r in tsv_rows(stream):
        if len(r) < 7 or r[1] not in TYPES:
            continue
        num = tt_num(r[0])
        if num not in keep:
            continue
        loaded.add(num)
        tb.append((num, r[1], _int(r[5]), _int(r[6]), r[2]))
        for name in {normalize(r[2]), normalize(r[3])}:
            if name:
                nb.append((name, num))
        if len(tb) >= 50000:
            db.executemany("INSERT OR REPLACE INTO titles VALUES (?,?,?,?,?)", tb)
            db.executemany("INSERT INTO names VALUES (?,?)", nb)
            tb, nb = [], []
    db.executemany("INSERT OR REPLACE INTO titles VALUES (?,?,?,?,?)", tb)
    db.executemany("INSERT INTO names VALUES (?,?)", nb)
    return loaded


def load_akas(db, stream, loaded):
    """Adds Russian / English / worldwide alternative titles for loaded IDs."""
    batch = []
    for r in tsv_rows(stream):
        if len(r) < 8:
            continue
        num = tt_num(r[0])
        if num not in loaded:
            continue
        if r[3] in AKA_REGIONS or r[4] in AKA_LANGS or r[7] == "1":
            name = normalize(r[2])
            if name:
                batch.append((name, num))
        if len(batch) >= 50000:
            db.executemany("INSERT INTO names VALUES (?,?)", batch)
            batch = []
    db.executemany("INSERT INTO names VALUES (?,?)", batch)


def finish_index(db):
    """Removes duplicate names and adds the lookup index."""
    db.execute("CREATE TABLE names2 AS SELECT DISTINCT key, id FROM names")
    db.execute("DROP TABLE names")
    db.execute("ALTER TABLE names2 RENAME TO names")
    db.execute("CREATE INDEX names_key ON names(key)")


def open_ro(path):
    return sqlite3.connect("file:%s?mode=ro" % path, uri=True)


def _year_gap(row_type, start, end, year, year_end):
    """0 = year fits; n = years off. A series fits when the release years fall inside its run."""
    if start is None:
        return 99
    if row_type in SERIES:
        last = end or 9999
        lo, hi = year, year_end or year
        if hi >= start and lo <= last:
            return 0
        return min(abs(start - hi), abs(lo - last))
    return abs(start - year)


def lookup(db, titles, year, year_end=None, series=False):
    """Best IMDb match for a rutracker release: any of its titles (English or Russian) and its year
    (±1). Prefers the right kind (series / film), then the most votes. None if nothing fits."""
    keys = list(dict.fromkeys(k for k in (normalize(t) for t in titles) if k))
    if not keys or not year:
        return None
    rows = db.execute(
        "SELECT t.id, t.type, t.year, t.end_year, t.title, r.rating, r.votes FROM names n "
        "JOIN titles t ON t.id = n.id LEFT JOIN ratings r ON r.id = t.id "
        "WHERE n.key IN (%s)" % ",".join("?" * len(keys)), keys).fetchall()
    best = None
    for num, typ, start, end, title, rating, votes in rows:
        gap = _year_gap(typ, start, end, year, year_end)
        if gap > 1 or rating is None:
            continue
        score = (gap, (typ in SERIES) != series, -(votes or 0))
        if best is None or score < best[0]:
            best = (score, {"id": tt_str(num), "rating": rating, "votes": votes, "title": title,
                            "year": start, "type": typ})
    return best[1] if best else None


def ratings_by_id(db, ids):
    nums = {tt_num(i): i for i in ids if tt_num(i)}
    if not nums:
        return {}
    rows = db.execute("SELECT r.id, r.rating, r.votes, t.title, t.year, t.type FROM ratings r "
                      "LEFT JOIN titles t ON t.id = r.id WHERE r.id IN (%s)" % ",".join("?" * len(nums)),
                      list(nums)).fetchall()
    return {nums[n]: {"id": nums[n], "rating": rt, "votes": v, "title": ti, "year": y, "type": ty}
            for n, rt, v, ti, y, ty in rows}


def kodi_db(folder):
    """Newest MyVideos*.db in Kodi's Database folder (the number changes with Kodi versions)."""
    dbs = sorted(Path(folder).glob("MyVideos*.db"), key=lambda p: int(re.sub(r"\D", "", p.stem) or 0))
    return dbs[-1] if dbs else None


def library(db, ids):
    """{imdb_id: {"kind": "movie"|"tvshow", "watched": bool}} for IDs in the Kodi library."""
    ids = [i for i in dict.fromkeys(ids) if tt_num(i)]
    if not ids:
        return {}
    q = ",".join("?" * len(ids))
    out = {}
    for imdb, plays in db.execute(
            "SELECT u.value, MAX(COALESCE(m.playCount, 0)) FROM uniqueid u JOIN movie_view m "
            "ON m.idMovie = u.media_id WHERE u.media_type = 'movie' AND u.type = 'imdb' "
            "AND u.value IN (%s) GROUP BY u.value" % q, ids):
        out[imdb] = {"kind": "movie", "watched": plays > 0}
    for imdb, watched, total in db.execute(
            "SELECT u.value, s.watchedcount, s.totalcount FROM uniqueid u JOIN tvshow_view s "
            "ON s.idShow = u.media_id WHERE u.media_type = 'tvshow' AND u.type = 'imdb' "
            "AND u.value IN (%s)" % q, ids):
        out.setdefault(imdb, {"kind": "tvshow", "watched": bool(total) and watched == total})
    return out
