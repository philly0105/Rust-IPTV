import json
import time
import unittest

import catalog

LISTS = {
    "get_live_streams": [
        {"stream_id": 1, "name": "UK: BBC One HD", "category_id": "10", "num": 1, "epg_channel_id": "bbc1"},
        {"stream_id": 2, "name": "##### UK NEWS #####", "category_id": "10"},
        {"stream_id": 3, "name": "US: Batman TV", "category_id": "11"},
    ],
    "get_vod_streams": [
        {"stream_id": 20, "name": "EN - Batman Begins (2005)", "category_id": "1", "stream_icon": "http://i/1.jpg",
         "container_extension": "mkv", "plot": "dropped"},
        {"stream_id": 21, "name": "TOP - The Batman  (2022)", "category_id": "2", "category_ids": [2, 5]},
        {"stream_id": 22, "name": "4K-AR-IN - The Batman (2022)", "category_id": "3"},
        {"stream_id": 23, "name": "EN - The Lego Batman Movie (2017)", "category_id": "1"},
        {"stream_id": 24, "name": "EN - Pokémon Detective Pikachu", "category_id": "1"},
        {"name": "no id", "category_id": "1"},
    ],
    "get_series": {"0": {"series_id": 30, "name": "EN - Batman: The Animated Series (1992) (US)",
                         "category_id": "7", "cover": "http://i/s.jpg", "plot": "dropped"}},
}


def built():
    return catalog.build_index(lambda action: LISTS[action])


def names(rows):
    return [json.loads(r)["name"] for r in rows]


class FoldTests(unittest.TestCase):
    def test_fold(self):
        self.assertEqual(catalog.fold("Pokémon: Détective — Pikachu!"), "pokemon detective pikachu")
        self.assertEqual(catalog.fold("NICKELODEON ᴴᴰ"), "nickelodeon hd")
        self.assertEqual(catalog.fold("Straße"), "strasse")

    def test_title(self):
        self.assertEqual(catalog.title_of("4K-AR-IN - The Batman (2022)"), "The Batman")
        self.assertEqual(catalog.title_of("EN - Silo (2023) (US)"), "Silo")
        self.assertEqual(catalog.title_of("SPO: Palestine Sport HD"), "Palestine Sport HD")
        self.assertEqual(catalog.title_of("The Batman"), "The Batman")


class SearchTests(unittest.TestCase):
    def test_compact_rows(self):
        kinds = built()
        self.assertEqual(len(kinds["live"].rows), 2, "heading row and nothing else dropped")
        self.assertEqual(len(kinds["movie"].rows), 5, "entry without an id dropped")
        movie = json.loads(kinds["movie"].rows[0])
        self.assertNotIn("plot", movie)
        self.assertEqual(movie["container_extension"], "mkv")
        self.assertEqual(json.loads(kinds["movie"].rows[1])["category_ids"], ["2", "5"])
        self.assertEqual(json.loads(kinds["series"].rows[0])["series_id"], 30)

    def test_exact_title_first_across_prefixes(self):
        found = catalog.search_index(built(), "the batman", 10)
        self.assertEqual(names(found["movie"])[:2], ["TOP - The Batman (2022)", "4K-AR-IN - The Batman (2022)"])
        self.assertIn("EN - The Lego Batman Movie (2017)", names(found["movie"]))

    def test_every_kind_and_limit(self):
        found = catalog.search_index(built(), "batman", 2)
        self.assertEqual(len(found["movie"]), 2)
        self.assertEqual(names(found["live"]), ["US: Batman TV"])
        self.assertEqual(len(found["series"]), 1)

    def test_accents_and_prefix_words(self):
        self.assertEqual(names(catalog.search_index(built(), "pokemon", 5)["movie"]), ["EN - Pokémon Detective Pikachu"])
        self.assertEqual(names(catalog.search_index(built(), "bbc one", 5)["live"]), ["UK: BBC One HD"])

    def test_substring_fallback_only_without_word_matches(self):
        self.assertEqual(len(catalog.search_index(built(), "atman", 5)["movie"]), 4)
        # One word-prefix match anywhere drops every substring-only match.
        self.assertEqual(names(catalog.search_index(built(), "batman begins", 5)["movie"]), ["EN - Batman Begins (2005)"])
        self.assertEqual(catalog.search_index(built(), "", 5)["movie"], [])


class CatalogsTests(unittest.TestCase):
    def test_build_then_search(self):
        cats = catalog.Catalogs(lambda url: True, lambda: False, "ua", lambda msg: None)
        cats._fetch = lambda url: LISTS[url.rsplit("action=", 1)[1]]
        base = "http://panel.example/player_api.php?username=u&password=p"
        first = json.loads(cats.search(base, "batman", 5))
        self.assertIn(first["state"], ("building", "ready"))
        for _ in range(100):
            if cats.status(base)["state"] == "ready":
                break
            time.sleep(0.02)
        answer = json.loads(cats.search(base, "batman", 5))
        self.assertEqual(answer["state"], "ready")
        self.assertEqual(len(answer["results"]["movie"]), 4)

    def test_failed_build_reports(self):
        def boom(url):
            raise ValueError("no")
        cats = catalog.Catalogs(lambda url: True, lambda: False, "ua", lambda msg: None)
        cats._fetch = boom
        base = "http://panel.example/player_api.php?username=u&password=p"
        cats.status(base)
        for _ in range(100):
            if cats.status(base)["state"] == "failed":
                break
            time.sleep(0.02)
        self.assertEqual(cats.status(base), {"state": "failed", "error": "ValueError"})

    def test_action_replaced(self):
        url = catalog.with_action("http://p/player_api.php?username=a%26b&password=p&action=x", "get_series")
        self.assertTrue(url.endswith("username=a%26b&password=p&action=get_series"))


if __name__ == "__main__":
    unittest.main()
