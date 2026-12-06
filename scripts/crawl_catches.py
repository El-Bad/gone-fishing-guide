"""Collect many players' catches on one map from gonefishing.gg's public API, for the value and depth charts.

  python scripts/crawl_catches.py jungle [--target 15000] [--rate 4]

1. players: whoever shows up on the live catch feed on that map (polled while crawling) + the season leaderboard
2. each player's catch log (25 per page, newest first): which of their catches were on this map, and the time since
   their previous catch (the time it took to catch it, if they were fishing steadily)
3. each catch's details: position, depth, bait, gear levels, bonuses

Everything is cached in source/maps/raw/crawl/<map>/ so it can be stopped and resumed. Polite: one request at a time
per thread, `--rate` requests per second in total."""
import json, sys, threading, time, urllib.request, urllib.error
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

MAPNAME = {"lake": "The Lake", "jungle": "The Jungle", "swamp": "The Swamp", "canyon": "The Canyon", "arctic": "The Arctic"}
gid = sys.argv[1] if len(sys.argv) > 1 and not sys.argv[1].startswith("-") else "jungle"
arg = lambda k, d: type(d)(sys.argv[sys.argv.index(k) + 1]) if k in sys.argv else d
TARGET, RATE = arg("--target", 15000), arg("--rate", 4.0)
PAGES_PER_PLAYER = arg("--pages", 12)   # up to ~300 catches each: many players, not a few grinders
MAP = MAPNAME[gid]
DIR = Path(__file__).resolve().parent.parent / "source" / "maps" / "raw" / "crawl" / gid
(DIR / "logs").mkdir(parents=True, exist_ok=True)
DETAILS = DIR / "details.jsonl"
UA = {"User-Agent": "GONE Fishing session tracker (+https://github.com/El-Bad/gone-fishing-guide)", "Accept": "application/json"}

lock = threading.Lock()
last = [0.0]


def get(path):
    for attempt in range(5):
        with lock:  # global rate limit
            wait = last[0] + 1 / RATE - time.time()
            if wait > 0:
                time.sleep(wait)
            last[0] = time.time()
        try:
            with urllib.request.urlopen(urllib.request.Request("https://gonefishing.gg/api/" + path, headers=UA), timeout=30) as r:
                return json.loads(r.read())
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            time.sleep(5 * (attempt + 1) if e.code == 429 else 2)
        except Exception:
            time.sleep(2)
    return None


done = set()
if DETAILS.exists():
    for line in DETAILS.read_text(encoding="utf8").splitlines():
        try:
            done.add(json.loads(line)["id"])
        except Exception:
            pass
out = DETAILS.open("a", encoding="utf8")
players_file = DIR / "players.json"
players = json.loads(players_file.read_text()) if players_file.exists() else {}


def discover():
    """players currently fishing on this map, from the live feed"""
    r = get("liveview/recent?limit=200") or {}
    n = 0
    for c in r.get("catches", []):
        if c.get("map") == MAP and str(c["profileId"]) not in players:
            players[str(c["profileId"])] = c["playername"]; n += 1
    players_file.write_text(json.dumps(players))
    return n


def discover_random(k=40):
    """the live feed only shows who's fishing right now: also try random profiles (ids are sequential) whose last map was this one"""
    import random
    hi = max([int(p) for p in players] + [570000])
    n = 0
    for pid in random.sample(range(1000, hi), k):
        r = get(f"player/{pid}")
        pl = (r or {}).get("player") or {}
        if pl.get("lastmap") == MAP and int(pl.get("totalcatches") or 0) >= 30 and str(pid) not in players:
            players[str(pid)] = pl.get("playername", "?"); n += 1
    players_file.write_text(json.dumps(players))
    return n


def discover_leaderboards(pages=4):
    """players on the season's species leaderboards who caught them on this map (every species found on this map)"""
    import urllib.parse
    sp = ((get("species") or {}).get("data") or {}).get("species") or []
    n = 0
    for f in [x["fishType"] for x in sp if MAP in (x.get("maps") or [])]:
        for off in range(0, pages * 100, 100):
            e = (get(f"leaderboard?view=search&limit=100&offset={off}&q={urllib.parse.quote(f)}&season=2") or {}).get("entries") or []
            for x in e:
                if x.get("map") == MAP and x.get("profile_id") and str(x["profile_id"]) not in players:
                    players[str(x["profile_id"])] = x.get("playername", "?"); n += 1
            if len(e) < 100:
                break
    players_file.write_text(json.dumps(players))
    return n


def log_of(pid):
    """this player's catches on the map: [{id, at, gap}] (gap: seconds since their previous catch anywhere)"""
    f = DIR / "logs" / f"{pid}.json"
    if f.exists():
        return json.loads(f.read_text())
    rows = []
    for page in range(1, PAGES_PER_PLAYER + 1):
        r = get(f"player/{pid}/catches?page={page}")
        if not r or not r.get("catches"):
            break
        rows += r["catches"]
        if page >= r.get("totalPages", 1) or not any(c["map"] == MAP for c in r["catches"]):
            break  # end of the log, or they've moved off this map: no point paging further back
    rows.sort(key=lambda c: c["created_at"])
    mine, prev = [], None
    for c in rows:
        at = time.mktime(time.strptime(c["created_at"][:19], "%Y-%m-%dT%H:%M:%S"))
        if c["map"] == MAP:
            mine.append({"id": c["id"], "at": at, "gap": (at - prev) if prev is not None else None, "day": c.get("daycaught")})
        prev = at
    f.write_text(json.dumps(mine))
    return mine


def detail(row):
    r = get(f"catch/{row['id']}")
    c = (r or {}).get("catch")
    if not c or c.get("cheated") or c.get("confirmedcheated"):
        return None
    keep = ["id", "profile_id", "fishtype", "weight", "x", "y", "z", "depth", "bait", "baitscore", "linelevel", "rodlevel", "sinkerlevel",
            "daycaught", "jw", "peaceful", "goldenmult", "cavebonus", "fishwhisperer", "hotspot", "beerbonus", "daybonus", "doubloonmultiplier", "created_at"]
    d = {k: c.get(k) for k in keep}
    d["gap"] = row["gap"]
    return d


# seed: the live feed a few times + leaderboard holders on this map
discover()
lb = get("leaderboard") or {}
for e in (lb.get("entries") or lb.get("leaderboard") or []):
    if isinstance(e, dict) and e.get("map") == MAP and e.get("profile_id"):
        players.setdefault(str(e["profile_id"]), e.get("playername", "?"))
print(f"{len(players)} players to start, {len(done)} catches already stored", flush=True)

if "--leaderboards" in sys.argv:
    print(f"+{discover_leaderboards()} players from the species leaderboards", flush=True)
todo_players = [p for p in players]
seen_players = set()
with ThreadPoolExecutor(3) as pool:
    last_discover = time.time(); dry = 0
    while len(done) < TARGET:
        if not todo_players:
            if time.time() - last_discover < 10:
                time.sleep(10 - (time.time() - last_discover))
            n = discover() + discover_random(); last_discover = time.time()
            dry = 0 if n else dry + 1
            if dry >= 15:  # nobody new for a long while: stop with what we have rather than loop forever
                print(f"no new players after {dry} tries, stopping", flush=True); break
            todo_players = [p for p in players if p not in seen_players]
            print(f"  +{n} players (live feed + random profiles)", flush=True)
            continue
        pid = todo_players.pop(0)
        if pid in seen_players:
            continue
        seen_players.add(pid)
        rows = [r for r in log_of(pid) if r["id"] not in done]
        for d in pool.map(detail, rows):
            if d:
                out.write(json.dumps(d) + "\n"); done.add(d["id"])
        out.flush()
        print(f"{len(done):>6} catches · {len(seen_players)}/{len(players)} players · {players[pid]}: +{len(rows)}", flush=True)
        if time.time() - last_discover > 120:
            discover(); last_discover = time.time()
            todo_players += [p for p in players if p not in seen_players and p not in todo_players]
print("done", len(done))
