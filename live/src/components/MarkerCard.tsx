import { useRef } from "react";
import { usePixelSnap } from "./FishLink";
import { FISH, type Marker } from "../gameData";
import { baitInfosFor, enemyImgFor, enemyInfo } from "../mapImages";
import type { Catch, Gamble, Member } from "../session";
import { fmt, lb } from "../util";
import { gambleNet } from "../value";
import { signed } from "../valueMode";
import { MarkerIcon } from "./MapIcons";

const CAT: Record<string, string> = { structure: "Structure", custom: "Shop", vehicle: "Vehicle", bait: "Bait spawn", enemy: "Enemy spawn", depth: "Deepest water" };

/** Info card for a map marker: what the field guide knows about it, plus what was caught near it. */
export function MarkerCard({ m, kind, near, gambles, members, onClose }: {
  m: Marker; kind: string; near: Catch[]; gambles: Gamble[]; members: Record<string, Member>; onClose: () => void;
}) {
  const below = m.y < 30;
  const cardRef = useRef<HTMLDivElement>(null);
  usePixelSnap(cardRef);
  const color = m.c === "enemy" ? "#f43f5e" : m.c === "bait" ? "#10b981" : m.c === "custom" ? "#22d3ee" : m.c === "vehicle" ? "#a855f7" : m.c === "depth" ? "#ef4444" : "#0ea5e9";
  const baits = m.c === "bait" ? baitInfosFor(m.l) : [];
  const enemy = m.c === "enemy" ? enemyInfo(m.l) : null;
  const pic = m.c === "enemy" ? enemyImgFor(m.l) : baits[0]?.img ?? null;
  const isPool = /gambl/i.test(m.l);
  // catches near this spot this session
  const best = near.reduce<Catch | null>((a, c) => (!a || c.weight > a.weight ? c : a), null);
  const species = [...near.reduce((mp, c) => mp.set(c.fish, (mp.get(c.fish) ?? 0) + 1), new Map<string, number>()).entries()].sort((a, b) => b[1] - a[1]);
  const staked = gambles.reduce((a, g) => a + g.before, 0), net = gambleNet(gambles);
  return (
    <div ref={cardRef} className={`cpop mpop${below ? " below" : ""}`} style={{ left: `${m.x}%`, top: `${m.y}%`, ["--pc" as string]: color }} role="dialog" aria-label={m.l}
      onPointerDown={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()}>
      <button className="cpop-x" onClick={onClose} aria-label="Close">✕</button>
      <div className="cpop-head">
        {pic ? <img className="mpop-pic" src={pic} alt="" /> : <span className="mpop-ico" style={{ background: color }}><MarkerIcon kind={kind} /></span>}
        <div className="cpop-title">
          <b>{m.l}</b>
          <span className="mpop-cat">{CAT[m.c] ?? m.c}</span>
        </div>
      </div>

      {baits.length > 0 && (
        <div className="mpop-sec">
          {baits.map(({ key, info, img }) => (
            <div key={key} className="mpop-bait">
              {baits.length > 1 && (img ? <img src={img} alt="" /> : <span />)}
              <div>
                <b>{info?.name ?? key}</b>
                {info ? <>
                  <span className="mpop-score" title="Bait value: higher attracts bigger fish">value {info.score}{info.tier && <small> · {info.tier.t} {info.tier.d.toLowerCase()}</small>}</span>
                  <small className="mpop-muted">{fmt(info.catches, 0)} catches recorded · {info.species} species</small>
                  {info.note && <p>{info.note}</p>}
                </> : <small className="mpop-muted">Not in the field guide's bait list</small>}
              </div>
            </div>
          ))}
        </div>
      )}

      {enemy && (
        <div className="mpop-sec">
          {enemy.threat ? <>
            <div className="mpop-row"><span>TNT to kill</span><b>{enemy.threat.tnt}</b></div>
            {enemy.threat.when && <div className="mpop-row"><span>When</span><b>{enemy.threat.when}</b></div>}
            <p>{enemy.threat.how}</p>
            <p className="mpop-tip">{enemy.threat.tip}</p>
          </> : <p className="mpop-muted">The field guide has no write-up for this creature yet.</p>}
          {enemy.bait && <div className="mpop-row"><span>Ragdoll bait</span><b>{enemy.bait.name} · value {enemy.bait.score}</b></div>}
        </div>
      )}

      {isPool && (
        <div className="mpop-sec">
          <div className="mpop-row"><span>Gambles this session</span><b>{gambles.length}</b></div>
          {gambles.length > 0 && <>
            <div className="mpop-row"><span>Net</span><b className={net >= 0 ? "up" : "down"}>{signed(net, 0)}g</b></div>
            <div className="mpop-row"><span>Return on stake</span><b className={net >= 0 ? "up" : "down"}>{staked > 0 ? `${signed((net / staked) * 100, 1)}%` : "—"}</b></div>
          </>}
        </div>
      )}

      <div className="mpop-sec">
        <div className="mpop-row"><span>Caught nearby</span><b>{near.length ? `${near.length} fish` : "nothing yet"}</b></div>
        {best && <div className="mpop-row"><span>Biggest</span><b>{best.fish} · {lb(best.weight)} <small>{members[best.pid]?.name}</small></b></div>}
        {species.length > 0 && <div className="mpop-species">{species.slice(0, 4).map(([f, n]) => <span key={f} className={`t-${FISH[f]?.tier ?? "c"}`}>{f} ×{n}</span>)}</div>}
      </div>
    </div>
  );
}
