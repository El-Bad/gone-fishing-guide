"""Download map images, markers and depth heatmaps from the gonefishing.gg interactive map and build:
  source/maps/<id>.webp        2500px top-down map (stitched from zoom-1 tiles)
  source/maps/<id>-depth.webp  smoothed depth chart overlay (2000px, transparent)
  source/maps/maps.json        markers in % of the image
Raw downloads are cached in source/maps/raw/; pass --refresh to download again.

World->image transform is the site's own calibration (pixel space 0..10000, inverse of an affine)."""
import io, json, sys, urllib.request
from pathlib import Path
import numpy as np
from PIL import Image
from scipy.ndimage import median_filter, zoom, gaussian_filter, binary_erosion, binary_dilation, binary_fill_holes

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "source" / "maps"
RAW = OUT / "raw"
RAW.mkdir(parents=True, exist_ok=True)
REFRESH = "--refresh" in sys.argv
UA = {"User-Agent": "Mozilla/5.0 (fan guide map fetch)"}
BASE = "https://gonefishing.gg"
MAPS = {  # guide id: (site id, tile folder)
    "lake": ("the-lake", "TheLake"), "jungle": ("the-jungle", "TheJungle"), "swamp": ("the-swamp", "TheSwamp"),
    "canyon": ("the-canyons", "TheCanyons"), "arctic": ("the-arctic", "TheArctic")}
# pixel -> world affine, copied from the site's map explorer
CAL = {
 "the-lake": dict(ax=6.2149, ay=-.00769, bx=.02219, by=6.1889, cx=-24103.6, cy=-19346),
 "the-canyons": dict(ax=11.533540935366318, ay=-.02805048689798828, bx=-.018813078867083277, by=11.50680765193157, cx=-12273.818390804343, cy=-27057.73353155004),
 "the-swamp": dict(ax=11.215095490489983, ay=-.014471909312340436, bx=-.05988141986953632, by=11.177185726997578, cx=-53897.81263221703, cy=-42024.39086278273),
 "the-jungle": dict(ax=9.362363624897519, ay=.10933551953921523, bx=.022387589077381666, by=9.398099682579723, cx=-47391.29816064407, cy=-10112.34241449624),
 "the-arctic": dict(ax=10.174784193159674, ay=-.0022103329658857973, bx=-.016958097946627504, by=10.18410772364518, cx=-67517.22582287056, cy=-75290.5121408237)}
N = 1000  # overlay resolution
# depth bands -> colour + opacity (also written to maps.json for the app's legend). Shallow stays faint so the map shows
# through; blues to 2,500, then teal/yellow/orange, and ever darker reds for the deepest water.
BANDS = [(250, (224, 242, 254), .14), (500, (186, 230, 253), .2), (1000, (125, 211, 252), .28), (1500, (56, 189, 248), .36),
         (2000, (14, 165, 233), .44), (2500, (37, 99, 235), .52), (3000, (20, 184, 166), .56), (3500, (132, 204, 22), .58),
         (4000, (250, 204, 21), .62), (4500, (245, 158, 11), .66), (5500, (234, 88, 12), .7), (6500, (220, 38, 38), .75),
         (7500, (153, 27, 27), .8), (8500, (100, 14, 14), .86), (10**9, (52, 4, 8), .92)]
BOLD = {2500, 4500}
LINES = {1000, 2500, 4500, 6500, 8500}  # contour lines (bold ones in BOLD)
ONLY = sys.argv[sys.argv.index("--only") + 1].split(",") if "--only" in sys.argv else None


def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
        return r.read()


def cached(name, url):
    p = RAW / name
    if REFRESH or not p.exists():
        p.write_bytes(get(url))
    return p.read_bytes()


def w2p(site, x, y):
    c = CAL[site]; det = c["ax"] * c["by"] - c["ay"] * c["bx"]
    u, v = x - c["cx"], y - c["cy"]
    return ((c["by"] * u - c["ay"] * v) / det, (-c["bx"] * u + c["ax"] * v) / det)  # 0..10000


out = json.loads((OUT / "maps.json").read_text(encoding="utf8")) if ONLY and (OUT / "maps.json").exists() else {}
for gid, (site, folder) in MAPS.items():
    if ONLY and gid not in ONLY:
        continue
    # --- base image
    img = Image.new("RGB", (2500, 2500))
    for x in (0, 1):
        for y in (0, 1):
            t = Image.open(io.BytesIO(cached(f"{folder}-1-{x}-{y}.webp", f"{BASE}/images/Maps/pyramid/{folder}/1/{x}-{y}.webp"))).convert("RGB")
            img.paste(t, (x * 1250, y * 1250))
    img.save(OUT / f"{gid}.webp", quality=78, method=6)
    # land/water mask: anything that isn't the black void around the map
    small = np.asarray(img.resize((N, N), Image.Resampling.BILINEAR)).astype(float)
    onmap = binary_erosion(binary_fill_holes(gaussian_filter(small.max(-1), 2) > 7), iterations=2)

    # --- markers
    pts = json.loads(cached(f"{site}-points.json", f"{BASE}/api/map-points?map_id={site}"))["points"]
    markers = []
    for p in pts:
        px, py = w2p(site, p["world"]["x"], p["world"]["y"])
        markers.append({"l": p["label"].strip(), "c": p["category"], "x": round(px / 100, 2), "y": round(py / 100, 2)})

    # --- depth: the depth of each catch is how deep the hook was, so the deepest catches in a cell are the best guide to
    # the bottom there. Every season's catches count (the water doesn't change): -s1 is last season's download.
    dh = json.loads(cached(f"{site}-depth.json", f"{BASE}/api/depth-heatmap?map_id={site}"))
    g = dh["gridSize"]
    cells = {}
    for f in [RAW / f"{site}-depth-s1.json"]:
        if f.exists():
            for c in json.loads(f.read_text())["cells"]:
                cells[(c["gridX"], c["gridY"])] = dict(c)
    for c in dh["cells"]:
        k = (c["gridX"], c["gridY"]); o = cells.get(k)
        if o:
            n = o["catchCount"] + c["catchCount"]
            o["avgDepth"] = (o["avgDepth"] * o["catchCount"] + c["avgDepth"] * c["catchCount"]) / n
            o["maxDepth"] = max(o["maxDepth"], c["maxDepth"]); o["catchCount"] = n
        else:
            cells[k] = dict(c)
    # people fish well past the edges of the map picture (open sea): the chart covers wherever the catches are.
    # EXT = [left, top, right, bottom] in % of the picture (5% steps, never smaller than the picture)
    ctr = np.array([w2p(site, (c["gridX"] + .5) * g, (c["gridY"] + .5) * g) for c in cells.values()]) / 100
    busy = ctr[[c["catchCount"] >= 3 for c in cells.values()]]
    q = lambda a, f, r: float(r(np.percentile(a, f) / 5) * 5)
    EXT = [min(0, q(busy[:, 0], .05, np.floor)), min(0, q(busy[:, 1], .05, np.floor)), max(100, q(busy[:, 0], 99.95, np.ceil)), max(100, q(busy[:, 1], 99.95, np.ceil))]
    NX, NY = int((EXT[2] - EXT[0]) * N / 100), int((EXT[3] - EXT[1]) * N / 100)
    OX, OY = int(-EXT[0] * N / 100), int(-EXT[1] * N / 100)  # where the picture starts in the chart grid
    sea = np.ones((NY, NX), bool); sea[OY:OY + N, OX:OX + N] = onmap  # outside the picture: open water
    # two charts from the same cells:
    #   bottom  - how deep the water is: the deepest hooks there (busy cells trusted more: few catches rarely reach the bottom)
    #   typical - how deep catches there usually are (the cell's average): what your own catches will mostly read
    W = np.zeros((NY, NX)); WV = np.zeros((NY, NX)); WT = np.zeros((NY, NX)); WTV = np.zeros((NY, NX)); cellpx = []
    for c in cells.values():
        x0, y0 = w2p(site, c["gridX"] * g, c["gridY"] * g)
        x1, y1 = w2p(site, (c["gridX"] + 1) * g, (c["gridY"] + 1) * g)
        a, b = sorted((x0 / 10 + OX, x1 / 10 + OX)); cc, d = sorted((y0 / 10 + OY, y1 / 10 + OY))
        cellpx.append(b - a)
        ia, ib, ic, id_ = int(max(0, a)), int(min(NX, np.ceil(b))), int(max(0, cc)), int(min(NY, np.ceil(d)))
        if ia >= ib or ic >= id_:
            continue
        w = min(c["catchCount"], 30) ** .85
        W[ic:id_, ia:ib] += w; WV[ic:id_, ia:ib] += w * (.75 * c["maxDepth"] + .25 * c["avgDepth"])
        wt = min(c["catchCount"], 60)
        WT[ic:id_, ia:ib] += wt; WTV[ic:id_, ia:ib] += wt * c["avgDepth"]
    sig = max(1.5, float(np.median(cellpx)) * .6)

    def smooth(W_, WV_):
        # light smoothing keeps deep holes and shallow banks where they are; a faint wide average only fills small gaps
        bw, bwv = gaussian_filter(W_, sig), gaussian_filter(WV_, sig)
        bwL, bwvL = gaussian_filter(W_, sig * 2.5), gaussian_filter(WV_, sig * 2.5)
        return (bwv + .06 * bwvL) / np.maximum(bw + .06 * bwL, 1e-9)
    fields = {"": smooth(W, WV), "-typical": smooth(WT, WTV)}
    cover = gaussian_filter((W > 0).astype(float), sig * 1.6)
    alpha = np.clip((cover - .2) / .3, 0, 1) * sea
    alpha = gaussian_filter(alpha, 1)
    # depth finder: both charts every 0.4% of the picture, in steps of 40 (uint8 pairs [bottom, typical]; 0 = no data)
    step = 4
    q8 = lambda f: np.where(alpha[::step, ::step] > .3, np.clip(np.round(f[::step, ::step] / 40) + 1, 1, 255), 0).astype(np.uint8)
    fg = np.dstack([q8(fields[""]), q8(fields["-typical"])])
    (OUT / f"{gid}-depth.bin").write_bytes(fg.tobytes())
    grid = {"w": fg.shape[1], "h": fg.shape[0], "cell": step * 100 / N, "unit": 40, "layers": ["bottom", "typical"]}
    # drawn as large as possible up to ~3,200 px on the long side (smaller maps get more pixels per % of the map),
    # with smooth (cubic) interpolation between cells so band edges and contours are curves, not steps
    up = min(3.0, 3200 / max(NX, NY))
    alpha_hi = np.clip(zoom(alpha, up, order=1), 0, 1)
    for suffix, field in fields.items():
        field = zoom(field, up, order=3)
        band = np.digitize(field, [lim for lim, _, _ in BANDS[:-1]])
        band = median_filter(band, size=max(5, int(round(4 * up)) | 1))  # no specks of a band
        rgb = np.array([c for _, c, _ in BANDS], float)[band]
        a = np.array([o for _, _, o in BANDS])[band] * alpha_hi
        # contour lines on the main band edges, bold at the 2,500 / 4,500 thresholds
        for i, (lim, _, _) in enumerate(BANDS[:-1]):
            if lim not in LINES:
                continue
            m = band > i
            edge = (m & ~binary_erosion(m)) & (alpha_hi > .3)
            bold = lim in BOLD
            if bold:
                edge = binary_dilation(edge) & (alpha_hi > .3)
            rgb[edge] = (255, 255, 255) if bold else rgb[edge] * .55 + 255 * .45
            a[edge] = np.maximum(a[edge], .9 if bold else .5) * np.clip(alpha_hi[edge] * 1.4, 0, 1)
        over = np.dstack([rgb.astype(np.uint8), (np.clip(a, 0, 1) * 255).astype(np.uint8)])
        Image.fromarray(over, "RGBA").save(OUT / f"{gid}-depth{suffix}.webp", quality=82, alpha_quality=80, method=6)

    # --- deepest spot: deepest point of a broader smoothing, only where well sampled and on the map
    bw2, bwv2 = gaussian_filter(W, sig * 2.2), gaussian_filter(WV, sig * 2.2)
    f2 = np.where(bw2 > 1e-6, bwv2 / np.maximum(bw2, 1e-6), 0)
    dense = (bw2 >= np.percentile(bw2[bw2 > 1e-6], 60)) & sea
    dense[:OY] = dense[OY + N:] = False; dense[:, :OX] = dense[:, OX + N:] = False  # the marker stays on the picture
    if dense.any():
        iy, ix = np.unravel_index(np.argmax(np.where(dense, f2, -1)), f2.shape)
        markers.append({"l": f"Deepest water (~{int(round(f2[iy, ix], -2)):,} depth)", "c": "depth", "x": round((ix - OX) / 10, 2), "y": round((iy - OY) / 10, 2)})
    out[gid] = {**out.get(gid, {}), "markers": markers, "ext": EXT, "depthGrid": grid, "depthBands": [[lim if lim < 10**9 else None, "#%02x%02x%02x" % c] for lim, c, _ in BANDS]}
    print(f"{gid}: {len(markers)} markers, deepest ~{int(f2[iy, ix])} at {(ix-OX)/10:.1f}%,{(iy-OY)/10:.1f}%, chart covers {EXT}, overlay {(OUT / f'{gid}-depth.webp').stat().st_size // 1024} KB")

(OUT / "maps.json").write_text(json.dumps(out, separators=(",", ":")), encoding="utf8")
print("maps.json", (OUT / "maps.json").stat().st_size // 1024, "KB")
