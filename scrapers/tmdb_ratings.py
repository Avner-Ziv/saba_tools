"""Add rated, exact IMDb matches to a generated Pages copy (not the Git data)."""
import json
import math
import os
from pathlib import Path
import re
import sys
import time
from datetime import datetime, timezone

import requests

ENDPOINT = "https://api.themoviedb.org/3/find/"
IMDB_ID = re.compile(r"tt[0-9]{7,10}")
USER_AGENT = "SabaTools/1.0 (+https://avner-ziv.github.io/saba_tools/)"


def known_id(screening, catalog):
    item = catalog.get(screening.get("event_id"))
    if not isinstance(item, dict) or item.get("title") != screening.get("title"):
        return None
    imdb_id = item.get("id")
    return imdb_id if isinstance(imdb_id, str) and IMDB_ID.fullmatch(imdb_id) else None


def get_score(session, imdb_id):
    try:
        response = session.get(ENDPOINT + imdb_id, params={"external_source": "imdb_id"},
                               allow_redirects=False, timeout=(3, 5))
        if response.status_code in (401, 403, 429):
            return None, True  # bad credential, denied or rate limited: stop this batch
        if response.status_code != 200:
            return None, False
        data = response.json()
    except (requests.RequestException, ValueError):
        return None, False  # do not print response bodies, headers, or exceptions
    results = data.get("movie_results") if isinstance(data, dict) else None
    if not isinstance(results, list) or len(results) != 1 or not isinstance(results[0], dict):
        return None, False
    movie = results[0]
    score, votes = movie.get("vote_average"), movie.get("vote_count")
    if (type(votes) is not int or votes < 1 or type(score) not in (int, float)
            or not 0.5 <= score <= 10 or not math.isfinite(score)):
        return None, False
    return score, False


def enrich(data, catalog, session):
    data.pop("tmdb_ratings_at", None)
    for screening in data["screenings"]:
        screening.pop("tmdb_rating", None)
    if session is None:
        return 0

    scores = {}
    stop = False
    deadline = time.monotonic() + 45
    ratings = 0
    for screening in data["screenings"]:
        imdb_id = known_id(screening, catalog)
        if not imdb_id:
            continue
        if imdb_id not in scores and not stop and time.monotonic() < deadline:
            scores[imdb_id], stop = get_score(session, imdb_id)
        if scores.get(imdb_id) is not None:
            screening["tmdb_rating"] = {"imdb_id": imdb_id, "value": scores[imdb_id]}
            ratings += 1
    if ratings:
        data["tmdb_ratings_at"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
    return ratings


def main():
    site = Path(sys.argv[1]).resolve()
    # Guard against accidentally writing ratings into the tracked checkout.
    if site.is_relative_to(Path(__file__).resolve().parents[1]):
        raise SystemExit("TMDB enrichment needs a separate Pages staging directory")
    data_path = site / "data" / "cinema-haifa.json"
    config_path = site / "modules" / "cinema-haifa" / "module.json"
    data = json.loads(data_path.read_text(encoding="utf-8"))
    catalog = json.loads(config_path.read_text(encoding="utf-8"))["config"].get("imdb", {})
    token = os.environ.get("TMDB_READ_TOKEN", "").strip()
    with requests.Session() as session:
        if token:
            session.headers.update({"Authorization": "Bearer " + token, "Accept": "application/json",
                                    "User-Agent": USER_AGENT})
        count = enrich(data, catalog, session if token else None)
    temp_path = data_path.with_suffix(".tmp")
    temp_path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temp_path.replace(data_path)
    print(f"Pages copy: {count} screenings with TMDB ratings."
          + (" TMDB_READ_TOKEN is not set; publishing without scores." if not token else ""))


if __name__ == "__main__":
    main()
