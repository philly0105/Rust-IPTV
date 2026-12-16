"""Search index for the Roku channel: one Xtream account's whole catalog, held in memory.

A large panel sends 170 MB of JSON for its three lists, more than a Roku can read, so the channel
asks the relay to search that source. The first /search or /index for an account starts a build:
get_live_streams, get_vod_streams and get_series, fetched one after the other, each entry cut down
to the fields a search card needs. Until the first build finishes /search answers "building"
with no results. A built index answers at once and is rebuilt in the background once it is older
than REFRESH, but not while a relay session is playing.

Matching follows the channel's lib/Search.brs (word-prefix match, substring fallback, the same
score tiers), scored on the title without the provider's "EN - " prefix and "(2022)" year, so
every version of a title ranks above titles that merely contain it.

Never log addresses: they hold the account's credentials.
"""

import hashlib
import heapq
import json
import os
import re
import threading
import time
from array import array
import unicodedata
import urllib.parse
import urllib.request

REFRESH = int(os.environ.get("RELAY_INDEX_REFRESH_SECONDS", str(6 * 3600)))
RETRY = 120
ACCOUNTS = 2
MAX_LIMIT = 500
FETCH_TIMEOUT = 180

# kind -> (list action, id key, the other keys a search card needs)
KINDS = {
    "live": ("get_live_streams", "stream_id",
             ("name", "num", "stream_icon", "epg_channel_id", "tv_archive", "tv_archive_duration")),
    "movie": ("get_vod_streams", "stream_id",
              ("name", "title", "stream_icon", "cover", "year", "rating", "rating_5based", "added",
               "container_extension")),
    "series": ("get_series", "series_id",
               ("name", "title", "cover", "year", "releaseDate", "release_date", "rating",
                "rating_5based", "last_modified")),
}

PREFIX = re.compile(r"^[A-Za-z0-9+/\-]{2,8}\s*[-|:]\s+")
TAIL = re.compile(r"(\s*[(\[](\d{4}|[A-Za-z]{2})[)\]])+\s*$")
SEPARATOR = re.compile(r"^\s*[#=*~_]{3,}|[#=*~_]{3,}\s*$")
PUNCT = re.compile("[\x00-\x2f\x3a-\x40\x5b-\x60\x7b-\x7f‘-‟«»‹›"
                   "–-―•·…★☆♥♦™®©°]+")
LETTERS = str.maketrans({"ß": "ss", "æ": "ae", "œ": "oe", "ø": "o", "đ": "d", "ł": "l", "ı": "i"})


def fold(text):
    """Lowercase, accents and modifier letters folded, punctuation to single spaces, trimmed."""
    s = unicodedata.normalize("NFKD", text.lower().translate(LETTERS))
    s = "".join(c for c in s if not unicodedata.combining(c)).lower()
    return " ".join(PUNCT.sub(" ", s).split())


def title_of(name):
    """The name without a leading provider tag ("EN - ", "4K-AR-IN - ") and trailing "(2022) (US)"."""
    t = PREFIX.sub("", name.strip())
    return TAIL.sub("", t).strip() or name


def parse_query(query):
    phrase = fold(query)
    words = phrase.split()[:16]
    if not words:
        return None
    return {"phrase": " ".join(words), "words": words, "probe": max(words, key=len)}


def compact(kind, r):
    """The fields of one list entry a search card needs, as a dict, or None."""
    if not isinstance(r, dict):
        return None
    _, id_key, keys = KINDS[kind]
    rid = r.get(id_key)
    if rid in (None, "") or isinstance(rid, (dict, list)):
        return None
    name = r.get("name") or r.get("title") or ""
    if not isinstance(name, str):
        name = str(name)
    name = " ".join(name.split())
    if not name or SEPARATOR.search(name):
        return None
    out = {id_key: rid}
    for k in keys:
        v = r.get(k)
        if v not in (None, "", [], {}):
            out[k] = v
    out["name"] = name
    cats = []
    for c in [r.get("category_id")] + (r.get("category_ids") if isinstance(r.get("category_ids"), list) else []):
        c = "" if c is None else str(c)
        if c and c not in cats:
            cats.append(c)
    out["category_id"] = cats[0] if cats else "0"
    if len(cats) > 1:
        out["category_ids"] = cats
    return out


class KindIndex:
    """One kind's entries: rows (compact JSON), names and titles as " folded text "."""

    def __init__(self, entries):
        self.rows, self.names, self.titles = [], [], []
        # The positions of the names holding a word that starts with these one or two letters.
        self.starts = {}
        for i, e in enumerate(entries):
            name = e["name"]
            folded = fold(name)
            self.rows.append(json.dumps(e, separators=(",", ":"), ensure_ascii=False))
            self.names.append(" " + folded + " ")
            self.titles.append(" " + fold(title_of(name)) + " ")
            for key in {w[:n] for w in folded.split() for n in (1, 2)}:
                post = self.starts.get(key)
                if post is None:
                    post = self.starts[key] = array("I")
                post.append(i)

    def hits(self, q, loose):
        """[(score, title length, position)] of the matches: word-prefix ones (score 40+), or with
        `loose` the ones that only hold every word somewhere (score 1)."""
        words = q["words"]
        starts = [" " + w for w in words]
        spaced = " " + q["phrase"]
        exact = spaced + " "
        names, titles = self.names, self.titles
        if loose:
            probe = q["probe"]
            candidates = [i for i, n in enumerate(names) if probe in n]
        else:
            # The words' shortest list of names with a word starting the same way.
            candidates = min((self.starts.get(w[:2], ()) for w in words), key=len)
        out = []
        for i in candidates:
            n = names[i]
            if loose:
                if all(w in n for w in words):
                    out.append((1, len(titles[i]), i))
                continue
            if not all(w in n for w in starts):
                continue
            t = titles[i]
            if all(w in t for w in starts):
                s = _tier(t, words, spaced, exact)
            else:
                # A match that needs the provider tag ranks just under the same match on a title.
                s = _tier(n, words, spaced, exact) - 2
            out.append((s, len(t), i))
        return out


def _tier(name, words, spaced, exact):
    """The score of a name where every query word starts a word (lib/Search.brs srch_score):
    100 the name is the query; 85 it starts with the query and holds every word whole; 75 it
    starts with the query; 65 / 55 it holds the query as a phrase (every word whole / not); 50
    every word is a whole word; 40 every word starts a word. Substring-only matches score 1."""
    if name == exact:
        return 100
    s = 50 if all(" " + w + " " in name for w in words) else 40
    if name.startswith(spaced):
        return s + 35
    if spaced in name:
        return s + 15
    return s


def build_index(fetch):
    """{kind: KindIndex} from fetch(action) -> parsed list. Each list is dropped once indexed."""
    kinds = {}
    for kind, (action, _, _) in KINDS.items():
        rows = fetch(action)
        if isinstance(rows, dict):
            rows = list(rows.values())
        if not isinstance(rows, list):
            raise ValueError("%s: not a list" % action)
        entries = [e for e in (compact(kind, r) for r in rows) if e]
        rows = None
        kinds[kind] = KindIndex(entries)
    return kinds


def search_index(kinds, query, limit):
    """{kind: [row JSON]}, best first, at most `limit` per kind. Substring-only matches count
    only when no kind has a word-prefix match (the channel's fallback)."""
    q = parse_query(query)
    if q is None or limit <= 0:
        return {k: [] for k in KINDS}
    found = {k: idx.hits(q, False) for k, idx in kinds.items()}
    if not any(found.values()):
        found = {k: idx.hits(q, True) for k, idx in kinds.items()}
    out = {}
    for kind, hits in found.items():
        best = heapq.nsmallest(limit, hits, key=lambda h: (-h[0], h[1], h[2]))
        out[kind] = [kinds[kind].rows[i] for _, _, i in best]
    return out


def with_action(base, action):
    parts = urllib.parse.urlsplit(base)
    query = urllib.parse.parse_qsl(parts.query, keep_blank_values=True)
    query = [(k, v) for k, v in query if k != "action"] + [("action", action)]
    return urllib.parse.urlunsplit(parts._replace(query=urllib.parse.urlencode(query)))


class Catalogs:
    """The index of the last few accounts searched, keyed by a hash of their API address.

    allowed(url) says whether an address (the first or a redirect) may be fetched; busy() is true
    while a relay session plays, which postpones a refresh.
    """

    def __init__(self, allowed, busy, user_agent, log):
        self.allowed, self.busy, self.ua, self.log = allowed, busy, user_agent, log
        self.lock = threading.Lock()
        self.accounts = {}  # key -> {"kinds", "built", "building", "failed", "error", "used"}

    def _account(self, base):
        key = hashlib.sha256(base.encode()).hexdigest()
        with self.lock:
            acc = self.accounts.get(key)
            if acc is None:
                acc = {"kinds": None, "built": 0, "building": False, "failed": 0, "error": ""}
                self.accounts[key] = acc
                while len(self.accounts) > ACCOUNTS:
                    oldest = min(self.accounts, key=lambda k: self.accounts[k]["used"] if k != key else float("inf"))
                    del self.accounts[oldest]
            acc["used"] = time.monotonic()
            now = time.monotonic()
            if not acc["building"]:
                stale = acc["kinds"] is not None and now - acc["built"] > REFRESH and not self.busy()
                missing = acc["kinds"] is None and now - acc["failed"] > RETRY
                if stale or missing:
                    acc["building"] = True
                    threading.Thread(target=self._build, args=(acc, base), daemon=True).start()
            return acc

    def _fetch(self, url):
        if not self.allowed(url):
            raise ValueError("address not allowed")
        allowed = self.allowed

        class Redirects(urllib.request.HTTPRedirectHandler):
            def redirect_request(self, req, fp, code, msg, headers, newurl):
                if not allowed(newurl):
                    raise ValueError("redirect not allowed")
                return super().redirect_request(req, fp, code, msg, headers, newurl)

        opener = urllib.request.build_opener(Redirects)
        req = urllib.request.Request(url, headers={"User-Agent": self.ua, "Accept": "application/json"})
        with opener.open(req, timeout=FETCH_TIMEOUT) as resp:
            body = resp.read()
        text = body.decode("utf-8", "replace").lstrip("﻿").strip()
        body = None
        if not text or text[0] not in "[{":
            raise ValueError("not JSON")
        return json.loads(text)

    def _build(self, acc, base):
        started = time.monotonic()
        try:
            kinds = build_index(lambda action: self._fetch(with_action(base, action)))
        except Exception as e:  # noqa: BLE001 - any failure leaves the old index in place
            with self.lock:
                acc["building"] = False
                acc["failed"] = time.monotonic()
                acc["error"] = type(e).__name__
            self.log("index build failed (%s)" % type(e).__name__)
            return
        with self.lock:
            acc["kinds"] = kinds
            acc["built"] = time.monotonic()
            acc["building"] = False
            acc["error"] = ""
        self.log("index built: %d live, %d movies, %d series in %ds" % (
            len(kinds["live"].rows), len(kinds["movie"].rows), len(kinds["series"].rows),
            time.monotonic() - started))

    def status(self, base):
        return self._status(self._account(base))

    def _status(self, acc):
        if acc["kinds"] is not None:
            return {"state": "ready", "age": int(time.monotonic() - acc["built"]),
                    "refreshing": acc["building"]}
        if acc["building"]:
            return {"state": "building"}
        return {"state": "failed", "error": acc["error"]}

    def search(self, base, query, limit):
        """The /search answer as JSON text (rows are stored as JSON already)."""
        acc = self._account(base)
        st = self._status(acc)
        kinds = acc["kinds"]
        if kinds is None:
            return json.dumps(st)
        found = search_index(kinds, query, max(1, min(MAX_LIMIT, limit)))
        head = json.dumps(st)[:-1]
        parts = ['"%s":[%s]' % (k, ",".join(rows)) for k, rows in found.items()]
        return head + ',"results":{' + ",".join(parts) + "}}"
