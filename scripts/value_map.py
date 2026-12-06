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
                  t=gap if gap is not None and 5 <= gap <= 480 else None, x=px, y=py,
                  gear=(r.get("linelevel") or 0) + (r.get("rodlevel") or 0) + (r.get("sinkerlevel") or 0)))
cap = float(np.percentile([c["gold"] for c in C], 99.5))
for c in C:
    c["gold"] = min(c["gold"], cap)
timed = [c for c in C if c["t"]]
print(f"{len(C)} catches with a place, {len(timed)} timed, {len({c['pid'] for c in C})} players, gold cap {cap:.0f}")

# each player's own gold per hour on this map (needs enough of their timing to count)
pg, pt = defaultdict(float), defaultdict(float)
for c in timed:
    pg[c["pid"]] += c["gold"]; pt[c["pid"]] += c["t"]
avg_rate = sum(pg.values()) / sum(pt.values()) * 3600
prate = {p: (pg[p] + avg_rate / 3600 * 1800) / (pt[p] + 1800) * 3600 for p in pg}  # shrunk toward the average (30 min prior)
print(f"average {avg_rate:.0f} gold/h")

# ---- grid
N = 400  # cells per 100% of the picture
NX, NY = int(N * (EXT[2] - EXT[0]) / 100), int(N * (EXT[3] - EXT[1]) / 100)
OX, OY = int(-EXT[0] * N / 100), int(-EXT[1] * N / 100)  # where the picture starts in the grid
G = np.zeros((NY, NX)); TT = np.zeros((NY, NX)); E = np.zeros((NY, NX))  # gold, seconds, expected gold (player's own rate x time)
for c in timed:
    i, j = min(NY - 1, int(c["y"] / 100 * N) + OY), min(NX - 1, int(c["x"] / 100 * N) + OX)
    G[i, j] += c["gold"]; TT[i, j] += c["t"]; E[i, j] += prate[c["pid"]] / 3600 * c["t"]
sig = N * .02  # ~2% of the map
Gs, Ts, Es = (gaussian_filter(a, sig) for a in (G, TT, E))
k = 1 / (2 * math.pi * sig * sig)  # smoothed density -> seconds within ~1 sigma
prior = 900 * k  # 15 min of average fishing pulls thin areas back toward "average"
lift = (Gs + prior * avg_rate / 3600) / (Es + prior * avg_rate / 3600)
hours_near = Ts / k / 3600  # ~hours of fishing within one sigma
show = np.clip((hours_near - .12) / .35, 0, 1)
print('hours near: pct of cells >0.12h', round(float((hours_near > .12).mean()) * 100, 1))

img = Image.open(ROOT / f"source/maps/{gid}.webp").convert("RGB").resize((N, N))
water_ok = np.ones((NY, NX), bool)  # beyond the picture: open sea
water_ok[OY:OY + N, OX:OX + N] = binary_erosion(np.asarray(img).max(-1) > 7, iterations=1)


def rate_of(cs):
    t = [c for c in cs if c["t"]]
    if not t: return None, 0
    secs = sum(c["t"] for c in t)
    exp = sum(prate[c["pid"]] / 3600 * c["t"] for c in t)
    g = sum(c["gold"] for c in t)
    return (g / exp if exp else None), secs


# ---- spots: areas where people clearly make more than they usually do (lift >= 1.25, well fished), outlined.
# Each area's numbers come from the catches inside its outline.
import cv2
from scipy.ndimage import label, distance_transform_edt
mask = (lift >= 1.25) & (show > .4) & water_ok
mask = binary_erosion(binary_dilation(mask, iterations=2), iterations=2)  # close small gaps, smooth the edge
lab, nlab = label(mask)
cell_of = lambda c: (min(NY - 1, int(c["y"] / 100 * N) + OY), min(NX - 1, int(c["x"] / 100 * N) + OX))
inside = defaultdict(list)
for c in C:
    i, j = cell_of(c)
    if lab[i, j]:
        inside[lab[i, j]].append(c)
to_pct = lambda col, row: [round((col - OX) / N * 100, 2), round((row - OY) / N * 100, 2)]
spots = []
for k_ in range(1, nlab + 1):
    cs = inside.get(k_, [])
    players = {c["pid"] for c in cs}
    lf, secs = rate_of(cs)
    if len(cs) < 30 or len(players) < 4 or lf is None or secs < 1800 or lf < 1.15:
        continue
    m = (lab == k_).astype(np.uint8)
    rings, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    poly = []
    for r in rings:
        if cv2.contourArea(r) < 20:
            continue
        r = cv2.approxPolyDP(r, 1.2, True)[:, 0, :]
        poly.append([to_pct(x + .5, y + .5) for x, y in r])
    if not poly:
        continue
    dist = distance_transform_edt(m)  # the label goes at the point deepest inside the area
    iy, ix = np.unravel_index(np.argmax(dist), dist.shape)
    by = defaultdict(list)
    for c in cs:
        by[c["bait"]].append(c)
    baits = []
    for b_, bc in by.items():
        bl, bs = rate_of(bc)
        if len(bc) >= 8 and bl is not None and bs > 300 and len({c["pid"] for c in bc}) >= 2:
            baits.append({"b": b_, "gph": round(bl * avg_rate), "n": len(bc), "avg": round(sum(c["gold"] for c in bc) / len(bc))})
    baits.sort(key=lambda b_: -b_["gph"])
    fish = defaultdict(lambda: [0, 0.0])
    for c in cs:
        fish[c["fish"]][0] += 1; fish[c["fish"]][1] += c["gold"]
    top_fish = sorted(fish.items(), key=lambda kv: -kv[1][1])[:4]
    x, y = to_pct(ix + .5, iy + .5)
    spots.append({"x": x, "y": y, "poly": poly, "gph": round(lf * avg_rate), "lift": round(lf, 2), "n": len(cs), "players": len(players),
                  "hours": round(secs / 3600, 1), "avg": round(sum(c["gold"] for c in cs) / len(cs)),
                  "baits": baits[:3], "fish": [{"f": f, "share": round(v[1] / sum(c["gold"] for c in cs), 2)} for f, v in top_fish]})
spots.sort(key=lambda s_: -s_["lift"])
spots = spots[:8]
for k_, s_ in enumerate(spots, 1):
    s_["rank"] = k_
    print(f"#{k_} {s_['x']:.1f}%,{s_['y']:.1f}%  ~{s_['gph']} g/h ({s_['lift']}x)  {s_['n']} catches, {s_['players']} players, {s_['hours']} h, {sum(len(r) for r in s_['poly'])} pts  baits: "
          + ", ".join(f"{b_['b']} {b_['gph']}" for b_ in s_["baits"]) + "  fish: " + ", ".join(f["f"] for f in s_["fish"]))

# ---- best baits on the whole map (each player's own rate as the yardstick)
by = defaultdict(list)
for c in C:
    by[c["bait"]].append(c)
baits = []
for b, bc in by.items():
    bl, bs = rate_of(bc)
    pl = len({c["pid"] for c in bc})
    if len(bc) >= 25 and pl >= 3 and bl is not None and bs > 1800:
        baits.append({"b": b, "gph": round(bl * avg_rate), "lift": round(bl, 2), "n": len(bc), "players": pl, "avg": round(sum(c["gold"] for c in bc) / len(bc))})
baits.sort(key=lambda b: -b["gph"])
print("baits:", ", ".join(f"{b['b']} {b['gph']} ({b['n']})" for b in baits[:10]))

mj = ROOT / "source/maps/maps.json"
allm = json.loads(mj.read_text(encoding="utf8"))
allm.setdefault(gid, {})["value"] = {"avg": round(avg_rate), "catches": len(C), "players": len({c["pid"] for c in C}),
                                     "hours": round(sum(c["t"] for c in timed) / 3600), "built": __import__("time").strftime("%Y-%m-%d"),
                                     "spots": spots, "baits": baits[:8], "ext": EXT}
mj.write_text(json.dumps(allm, separators=(",", ":")), encoding="utf8")
print("wrote maps.json")
