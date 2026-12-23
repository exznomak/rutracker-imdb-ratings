import gzip
import io
import sqlite3
import unittest

import core


def gz(text):
    return io.BytesIO(gzip.compress(text.encode("utf-8")))


RATINGS = "tconst\taverageRating\tnumVotes\n" + "\n".join([
    "tt0477348\t8.2\t1100000",   # No Country for Old Men (2007)
    "tt0211915\t8.3\t800000",    # Amélie (2001)
    "tt3581920\t8.7\t600000",    # The Last of Us (2023-)
    "tt0090605\t8.4\t780000",    # Aliens (1986)
    "tt9999999\t6.0\t300",       # Aliens (2017 short film, same name)
    "tt1111111\t9.9\t3",         # too few votes: not indexed
]) + "\n"
BASICS = "tconst\ttitleType\tprimaryTitle\toriginalTitle\tisAdult\tstartYear\tendYear\truntimeMinutes\tgenres\n" + \
    "\n".join([
        "tt0477348\tmovie\tNo Country for Old Men\tNo Country for Old Men\t0\t2007\t\\N\t122\tCrime",
        "tt0211915\tmovie\tAmélie\tLe fabuleux destin d'Amélie Poulain\t0\t2001\t\\N\t122\tComedy",
        "tt3581920\ttvSeries\tThe Last of Us\tThe Last of Us\t0\t2023\t\\N\t50\tDrama",
        "tt0090605\tmovie\tAliens\tAliens\t0\t1986\t\\N\t137\tAction",
        "tt9999999\tshort\tAliens\tAliens\t0\t2017\t\\N\t5\tShort",
        "tt1111111\tmovie\tObscure\tObscure\t0\t2020\t\\N\t90\tDrama",
    ]) + "\n"
AKAS = "titleId\tordering\ttitle\tregion\tlanguage\ttypes\tattributes\tisOriginalTitle\n" + "\n".join([
    "tt0477348\t1\tСтарикам тут не место\tRU\t\\N\t\\N\t\\N\t0",
    "tt0211915\t2\tАмели\tRU\t\\N\t\\N\t\\N\t0",
    "tt0211915\t3\tAmelie aus Montmartre\tDE\t\\N\t\\N\t\\N\t0",   # German: skipped
    "tt3581920\t1\tОдни из нас\tRU\t\\N\t\\N\t\\N\t0",
]) + "\n"


def build():
    db = sqlite3.connect(":memory:")
    db.executescript(core.SCHEMA)
    keep = core.load_ratings(db, gz(RATINGS))
    loaded = core.load_basics(db, gz(BASICS), keep)
    core.load_akas(db, gz(AKAS), loaded)
    core.finish_index(db)
    db.commit()  # an open write transaction makes backup() wait forever on SQLite 3.34
    return db


class Normalize(unittest.TestCase):
    def test_accents_case_punct(self):
        self.assertEqual(core.normalize("Le fabuleux destin d'Amélie Poulain"), "le fabuleux destin d amelie poulain")
        self.assertEqual(core.normalize("Fast & Furious"), "fast and furious")
        self.assertEqual(core.normalize("Ёлки"), "елки")
        self.assertEqual(core.normalize("Мой"), "мой")  # й kept


class Index(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.db = build()

    def test_skips_few_votes_and_shorts(self):
        ids = {r[0] for r in self.db.execute("SELECT id FROM titles")}
        self.assertEqual(ids, {477348, 211915, 3581920, 90605})

    def test_english_title(self):
        m = core.lookup(self.db, ["No Country for Old Men"], 2007)
        self.assertEqual((m["id"], m["rating"], m["votes"]), ("tt0477348", 8.2, 1100000))

    def test_original_title_and_year_off_by_one(self):
        self.assertEqual(core.lookup(self.db, ["Le fabuleux destin d'Amélie Poulain"], 2002)["id"], "tt0211915")

    def test_russian_title(self):
        self.assertEqual(core.lookup(self.db, ["Амели"], 2001)["id"], "tt0211915")

    def test_wrong_year(self):
        self.assertIsNone(core.lookup(self.db, ["Aliens"], 1990))

    def test_series_range(self):
        self.assertEqual(core.lookup(self.db, ["The Last of Us"], 2025, 2025, series=True)["id"], "tt3581920")

    def test_german_aka_not_indexed(self):
        self.assertIsNone(core.lookup(self.db, ["Amelie aus Montmartre"], 2001))

    def test_ratings_by_id(self):
        r = core.ratings_by_id(self.db, ["tt0090605", "nonsense"])
        self.assertEqual(list(r), ["tt0090605"])
        self.assertEqual(r["tt0090605"]["title"], "Aliens")


class Library(unittest.TestCase):
    def test_movies_and_shows(self):
        db = sqlite3.connect(":memory:")
        db.executescript("""
            CREATE TABLE uniqueid (media_id INT, media_type TEXT, value TEXT, type TEXT);
            CREATE TABLE movie_view (idMovie INT, playCount INT);
            CREATE TABLE tvshow_view (idShow INT, watchedcount INT, totalcount INT);
            INSERT INTO uniqueid VALUES (1,'movie','tt0477348','imdb'), (2,'movie','tt0090605','imdb'),
                                        (7,'tvshow','tt3581920','imdb'), (1,'movie','603','tmdb');
            INSERT INTO movie_view VALUES (1, 2), (2, NULL);
            INSERT INTO tvshow_view VALUES (7, 3, 9);
        """)
        self.assertEqual(core.library(db, ["tt0477348", "tt0090605", "tt3581920", "tt0000001"]), {
            "tt0477348": {"kind": "movie", "watched": True},
            "tt0090605": {"kind": "movie", "watched": False},
            "tt3581920": {"kind": "tvshow", "watched": False},
        })


if __name__ == "__main__":
    unittest.main()
