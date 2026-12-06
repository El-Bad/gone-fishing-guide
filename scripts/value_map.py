"""Where on a map do people make the most gold, and with which bait? Built from the catches crawl_catches.py collected.

  python scripts/value_map.py jungle

Method
- gold of a catch: the game's base trader price for its species + weight (live/src/data/goldTable.json) times the cave
  bonus (a place bonus). Bonuses that follow the player, not the place (beer, day, Fish Whisperer, golden totem,
  doubloons, hotspot events, Jeremy Wade), are left out. One huge fish shouldn't paint a whole area, so each catch is
  capped at the 99.5th percentile.
- time of a catch: the gap since the same player's previous catch, when they were fishing steadily (5 s .. 8 min).
- players differ (gear, skill, bait stock), so each catch is also measured against the player's own gold per hour on
  this map: "lift" > 1 means people make more here than they usually do. Spots are ranked by lift, so an area only
  pros fish doesn't win just because pros fished it. The map shows gold per hour for an average player
  (lift x the map's average rate).
- smoothed over ~2% of the map; only places with enough fishing nearby count.
- spots: areas where people make at least 25% more than they usually do, outlined; kept if the catches inside the
  outline (30+, from 4+ players, 30+ min of fishing) confirm it. For each, the baits that did best inside it.
- three tiers, each its own analysis on the catches made with that class of bait (by the bait's usual score):
  gold = 200+ (chopped heart / XL, ragdolls), silver = 100-199 (Human, Walrus...), bronze = 60-99 (Capybara, Gorilla,
  Ant Eater...). Bait under 60 (Minnow, Worm...) is left out of the tiers. "Best" is within the tier.
- where each bait gets used: for every tiered bait with 30+ catches from 4+ players, the areas holding 75% of its catches.
- a bait's gold per hour is timed on back-to-back catches with that bait (its pace while you fish with it), not including
  the time spent switching to it from other bait.

Adds "value" (outlined gold spots + best baits) to source/maps/maps.json."""
import json, sys, math
from collections import defaultdict
from pathlib import Path
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, binary_erosion, binary_dilation

ROOT = Path(__file__).resolve().parent.parent
gid = sys.argv[1] if len(sys.argv) > 1 else "jungle"
SITE = {"lake": "the-lake", "jungle": "the-jungle", "swamp": "the-swamp", "canyon": "the-canyons", "arctic": "the-arctic"}[gid]
# pixel -> world affine, same as fetch_maps.py
CAL = {
 "the-lake": dict(ax=6.2149, ay=-.00769, bx=.02219, by=6.1889, cx=-24103.6, cy=-19346),
 "the-canyons": dict(ax=11.533540935366318, ay=-.02805048689798828, bx=-.018813078867083277, by=11.50680765193157, cx=-12273.818390804343, cy=-27057.73353155004),
 "the-swamp": dict(ax=11.215095490489983, ay=-.014471909312340436, bx=-.05988141986953632, by=11.177185726997578, cx=-53897.81263221703, cy=-42024.39086278273),
 "the-jungle": dict(ax=9.362363624897519, ay=.10933551953921523, bx=.022387589077381666, by=9.398099682579723, cx=-47391.29816064407, cy=-10112.34241449624),
 "the-arctic": dict(ax=10.174784193159674, ay=-.0022103329658857973, bx=-.016958097946627504, by=10.18410772364518, cx=-67517.22582287056, cy=-75290.5121408237)}


def w2p(x, y):
    c = CAL[SITE]; det = c["ax"] * c["by"] - c["ay"] * c["bx"]
    u, v = x - c["cx"], y - c["cy"]
    return ((c["by"] * u - c["ay"] * v) / det / 100, (-c["bx"] * u + c["ax"] * v) / det / 100)  # % of the image


# people fish well past the map picture's edges (open sea): the layer covers the same area as the depth chart
# ([left, top, right, bottom] in % of the picture, from fetch_maps.py)
EXT = json.loads((ROOT / "source/maps/maps.json").read_text(encoding="utf8")).get(gid, {}).get("ext") or [0, 0, 100, 100]
T = json.loads((ROOT / "live/src/data/goldTable.json").read_text(encoding="utf8"))


def base_gold(fish, w):
    row = T.get(fish)
    if not isinstance(row, list):
        return None
    lo, hi, v = row; n = len(v) - 1
    if not w > 0 or w <= lo: return v[0]
    if w >= hi: return v[n]
    x = math.log(w / lo) / math.log(hi / lo) * n; i = int(x)
    return v[i] + (v[i + 1] - v[i]) * (x - i)


rows = [json.loads(l) for l in (ROOT / f"source/maps/raw/crawl/{gid}/details.jsonl").read_text(encoding="utf8").splitlines() if l.strip()]
C = []
for r in rows:
    if r.get("x") is None:
        continue
    g = base_gold(r["fishtype"], float(r["weight"]))
    if g is None:
        continue
    px, py = w2p(r["x"], r["y"])
    if not (EXT[0] <= px < EXT[2] and EXT[1] <= py < EXT[3]):
        continue
    gap = r.get("gap")
    C.append(dict(pid=str(r["profile_id"]), fish=r["fishtype"], bait=r.get("bait") or "?", gold=g * (r.get("cavebonus") or 1),
                  score=r.get("baitscore"), depth=r.get("depth"), at=r.get("created_at"), gap=gap,
                  t=gap if gap is not None and 5 <= gap <= 480 else None, x=px, y=py,
                  gear=(r.get("linelevel") or 0) + (r.get("rodlevel") or 0) + (r.get("sinkerlevel") or 0)))
# back-to-back catches with the same bait: a bait's own pace. A bait used now and then (Human, ragdolls: a third of their
# catches come straight after another bait) otherwise carries the time spent switching to it, and looks far slower
# than it is. Neighbours only when the logged gap matches (no catch elsewhere in between).
from datetime import datetime
_ts = lambda s_: datetime.fromisoformat(s_.replace("Z", "+00:00")).timestamp()
_byp = defaultdict(list)
for c in C:
    _byp[c["pid"]].append(c)
for cs_ in _byp.values():
    cs_.sort(key=lambda c: c["at"] or "")
    for a_, b_ in zip(cs_, cs_[1:]):
        b_["same"] = bool(b_["t"] and a_["at"] and b_["gap"] is not None and abs(_ts(b_["at"]) - _ts(a_["at"]) - b_["gap"]) <= 2 and a_["bait"] == b_["bait"])


def bait_timed(cs):
    """the catches that time a bait: back-to-back ones when there are enough (15+), else every timed one"""
    same = [c for c in cs if c.get("same")]
    return same if len(same) >= 15 else [c for c in cs if c["t"]]


# bait tiers by what the bait usually scores (a Gorilla is a Gorilla even on a lucky catch):
# gold 200+ (chopped heart / XL, ragdolls), silver 100-199 (Human, Walrus, chopped large), bronze 60-99 (Capybara, Gorilla,
# Ant Eater, Cassowary...). Under 60 (Minnow, Worm, Bull Frog...) isn't in any tier: nobody farms gold with it.
def tier_of(score):
    return None if score is None else "gold" if score >= 200 else "silver" if score >= 100 else "bronze" if score >= 60 else None
scores = defaultdict(list)
for c in C:
    if c["bait"] != "?" and c["score"] is not None:
        scores[c["bait"]].append(c["score"])
BAIT_SCORE = {b: float(np.median(v)) for b, v in scores.items() if len(v) >= 10}
for c in C:
    c["tier"] = None if c["bait"] == "?" else tier_of(BAIT_SCORE.get(c["bait"], c["score"]))
cap = float(np.percentile([c["gold"] for c in C], 99.5))
for c in C:
    c["gold"] = min(c["gold"], cap)
print(f"{len(C)} catches with a place, {len({c['pid'] for c in C})} players, gold cap {cap:.0f}")

# ---- grid (shared by every tier)
N = 400  # cells per 100% of the picture
NX, NY = int(N * (EXT[2] - EXT[0]) / 100), int(N * (EXT[3] - EXT[1]) / 100)
OX, OY = int(-EXT[0] * N / 100), int(-EXT[1] * N / 100)  # where the picture starts in the grid
img = Image.open(ROOT / f"source/maps/{gid}.webp").convert("RGB").resize((N, N))
water_ok = np.ones((NY, NX), bool)  # beyond the picture: open sea
water_ok[OY:OY + N, OX:OX + N] = binary_erosion(np.asarray(img).max(-1) > 7, iterations=1)
import cv2
from scipy.ndimage import label, distance_transform_edt
cell_of = lambda c: (min(NY - 1, int(c["y"] / 100 * N) + OY), min(NX - 1, int(c["x"] / 100 * N) + OX))
to_pct = lambda col, row: [round((col - OX) / N * 100, 2), round((row - OY) / N * 100, 2)]


def analyze(C, tier, bar=1.25, min_n=30, min_players=4, per_player=True):
    """best areas + best baits for these catches, each measured against the same players' own rate on these catches"""
    timed = [c for c in C if c["t"]]
    if len(timed) < 200:
        return None
    pg, pt = defaultdict(float), defaultdict(float)
    for c in timed:
        pg[c["pid"]] += c["gold"]; pt[c["pid"]] += c["t"]
    avg_rate = sum(pg.values()) / sum(pt.values()) * 3600
    prate = {p: (pg[p] + avg_rate / 3600 * 1800) / (pt[p] + 1800) * 3600 for p in pg}  # shrunk toward the average (30 min prior)
    if not per_player:  # yardstick = the tier's average for everyone (players who never move would cancel out their own spot)
        prate = {p: avg_rate for p in pg}
    print(f"[{tier}] {len(C)} catches, {len(timed)} timed, average {avg_rate:.0f} gold/h")

    def rate_of(cs, bait=False):
        t = bait_timed(cs) if bait else [c for c in cs if c["t"]]
        if not t: return None, 0
        secs = sum(c["t"] for c in t)
        exp = sum(prate[c["pid"]] / 3600 * c["t"] for c in t)
        g = sum(c["gold"] for c in t)
        return (g / exp if exp else None), secs

    G = np.zeros((NY, NX)); TT = np.zeros((NY, NX)); E = np.zeros((NY, NX))  # gold, seconds, expected gold (player's own rate x time)
    for c in timed:
        i, j = cell_of(c)
        G[i, j] += c["gold"]; TT[i, j] += c["t"]; E[i, j] += prate[c["pid"]] / 3600 * c["t"]
    sig = N * .02  # ~2% of the map
    Gs, Ts, Es = (gaussian_filter(a, sig) for a in (G, TT, E))
    k = 1 / (2 * math.pi * sig * sig)
    prior = 900 * k  # 15 min of average fishing pulls thin areas back toward "average"
    lift = (Gs + prior * avg_rate / 3600) / (Es + prior * avg_rate / 3600)
    show = np.clip((Ts / k / 3600 - .12) / .35, 0, 1)
    print(f"  best lift where fished: {float(lift[show > .3].max()) if (show > .3).any() else 0:.2f}, fished cells {float((show > .3).mean()) * 100:.1f}%")

    # areas where people clearly make more than they usually do (lift >= 1.25, well fished), outlined;
    # each area's numbers come from the catches inside its outline
    mask = (lift >= bar) & (show > .3) & water_ok
    mask = binary_erosion(binary_dilation(mask, iterations=2), iterations=2)
    lab, nlab = label(mask)
    inside = defaultdict(list)
    for c in C:
        i, j = cell_of(c)
        if lab[i, j]:
            inside[lab[i, j]].append(c)
    spots = []
    for k_ in range(1, nlab + 1):
        cs = inside.get(k_, [])
        players = {c["pid"] for c in cs}
        lf, secs = rate_of(cs)
        if len(cs) < min_n or len(players) < min_players or lf is None or secs < 1200 or lf < bar - .1:
            if len(cs) >= 10: print(f"    (skipped area: {len(cs)} catches, {len(players)} players, {secs / 3600:.1f} h, {lf and round(lf, 2)}x)")
            continue
        m = (lab == k_).astype(np.uint8)
        rings, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
        poly = [[to_pct(x + .5, y + .5) for x, y in cv2.approxPolyDP(r, 1.2, True)[:, 0, :]] for r in rings if cv2.contourArea(r) >= 20]
        if not poly:
            continue
        dist = distance_transform_edt(m)  # the label goes at the point deepest inside the area
        iy, ix = np.unravel_index(np.argmax(dist), dist.shape)
        by = defaultdict(list)
        for c in cs:
            by[c["bait"]].append(c)
        baits = []
        for b_, bc in by.items():
            bl, bs = rate_of(bc, bait=True)
            if len(bc) >= 8 and bl is not None and bs > 300 and len({c["pid"] for c in bc}) >= 2:
                baits.append({"b": b_, "gph": round(bl * avg_rate), "n": len(bc), "avg": round(sum(c["gold"] for c in bc) / len(bc))})
        baits.sort(key=lambda b_: -b_["gph"])
        fish = defaultdict(float)
        for c in cs:
            fish[c["fish"]] += c["gold"]
        tot = sum(fish.values())
        x, y = to_pct(ix + .5, iy + .5)
        spots.append({"tier": tier, "x": x, "y": y, "poly": poly, "gph": round(lf * avg_rate), "lift": round(lf, 2), "n": len(cs), "players": len(players),
                      "hours": round(secs / 3600, 1), "avg": round(sum(c["gold"] for c in cs) / len(cs)), "baits": baits[:3],
                      "fish": [{"f": f, "share": round(v / tot, 2)} for f, v in sorted(fish.items(), key=lambda kv: -kv[1])[:4]]})
    spots.sort(key=lambda s_: -s_["lift"])
    spots = spots[:6]
    for k_, s_ in enumerate(spots, 1):
        s_["rank"] = k_
        print(f"  #{k_} {s_['x']:.1f}%,{s_['y']:.1f}%  ~{s_['gph']} g/h ({s_['lift']}x)  {s_['n']} catches, {s_['players']} players, {s_['hours']} h  baits: "
              + ", ".join(f"{b_['b']} {b_['gph']}" for b_ in s_["baits"]) + "  fish: " + ", ".join(f["f"] for f in s_["fish"]))
    by = defaultdict(list)
    for c in C:
        by[c["bait"]].append(c)
    baits = []
    for b, bc in by.items():
        bl, bs = rate_of(bc, bait=True)
        pl = len({c["pid"] for c in bc})
        if len(bc) >= 25 and pl >= 3 and bl is not None and bs > 1800:
            baits.append({"b": b, "gph": round(bl * avg_rate), "lift": round(bl, 2), "n": len(bc), "players": pl, "avg": round(sum(c["gold"] for c in bc) / len(bc))})
    baits.sort(key=lambda b: -b["gph"])
    print("  baits:", ", ".join(f"{b['b']} {b['gph']} ({b['n']})" for b in baits[:6]))
    return {"avg": round(avg_rate), "catches": len(C), "players": len({c["pid"] for c in C}), "hours": round(sum(c["t"] for c in timed) / 3600),
            "spots": spots, "baits": baits[:6]}


# gold: every catch with bait worth 60+ (big fish bite); silver: 25-59; bronze: under 25 or no bait
TIERS = {"gold": "Top bait (200+)", "silver": "Big bait (100-199)", "bronze": "Animal bait (60-99)"}  # under 60 / no bait: only in "all"
# lower-tier bait is fished more thinly and everywhere: a slightly lower bar (15% above that tier's average) finds its best areas
# thinner tiers get a slightly lower bar (15% above that tier's average)
res = {t: analyze([c for c in C if c["tier"] == t], t, *((1.25, 30, 4, True) if t == "gold" else (1.15, 25, 3, True))) for t in TIERS}


# ---- where each bait gets used: the areas holding most of its catches (75% of them), with how it pays and how deep there
def bait_areas(b, cs):
    D = np.zeros((NY, NX))
    for c in cs:
        D[cell_of(c)] += 1
    Ds = gaussian_filter(D, N * .012)
    vals = np.array([Ds[cell_of(c)] for c in cs])
    thr = np.percentile(vals, 25)  # density level that keeps the densest 75% of its catches
    lab, nlab = label(binary_erosion(binary_dilation((Ds >= thr) & (Ds > 0), iterations=2), iterations=2))
    groups = defaultdict(list)
    for c in cs:
        k_ = lab[cell_of(c)]
        if k_: groups[k_].append(c)
    areas = []
    for k_, g in sorted(groups.items(), key=lambda kv: -len(kv[1]))[:5]:
        if len(g) < 8:
            continue
        m = (lab == k_).astype(np.uint8)
        rings, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
        poly = [[to_pct(x + .5, y + .5) for x, y in cv2.approxPolyDP(r, 1.2, True)[:, 0, :]] for r in rings if cv2.contourArea(r) >= 12]
        if not poly:
            continue
        dist = distance_transform_edt(m); iy, ix = np.unravel_index(np.argmax(dist), dist.shape)
        t = bait_timed(g); secs = sum(c["t"] for c in t)
        deps = [c["depth"] for c in g if c["depth"] is not None]
        x, y = to_pct(ix + .5, iy + .5)
        areas.append({"x": x, "y": y, "poly": poly, "n": len(g), "players": len({c["pid"] for c in g}),
                      "gph": round(sum(c["gold"] for c in t) / secs * 3600) if secs > 300 else None, "depth": round(float(np.median(deps))) if deps else None})
    t = bait_timed(cs); secs = sum(c["t"] for c in t)
    deps = [c["depth"] for c in cs if c["depth"] is not None]
    return {"tier": cs[0]["tier"], "score": round(BAIT_SCORE.get(b, 0)), "n": len(cs), "players": len({c["pid"] for c in cs}),
            "gph": round(sum(c["gold"] for c in t) / secs * 3600) if secs > 600 else None, "depth": round(float(np.median(deps))) if deps else None, "areas": areas}


by_bait = defaultdict(list)
for c in C:
    if c["tier"]:
        by_bait[c["bait"]].append(c)
BAITS = {b: bait_areas(b, cs) for b, cs in by_bait.items() if len(cs) >= 30 and len({c["pid"] for c in cs}) >= 4}
BAITS = {b: v for b, v in BAITS.items() if v["areas"]}
print("bait areas:", ", ".join(f"{b} {len(v['areas'])}" for b, v in sorted(BAITS.items(), key=lambda kv: -kv[1]["n"])))
everything = analyze(C, "all")
mj = ROOT / "source/maps/maps.json"
allm = json.loads(mj.read_text(encoding="utf8"))
allm.setdefault(gid, {})["value"] = {**everything, "built": __import__("time").strftime("%Y-%m-%d"), "ext": EXT,
    "spots": [sp for t in TIERS if res[t] for sp in res[t]["spots"]],
    "tiers": [{"tier": t, "label": TIERS[t], **{k: res[t][k] for k in ("avg", "catches", "players", "baits")}} for t in TIERS if res[t]],
    "baitAreas": BAITS}
mj.write_text(json.dumps(allm, separators=(",", ":")), encoding="utf8")
print("wrote maps.json")
