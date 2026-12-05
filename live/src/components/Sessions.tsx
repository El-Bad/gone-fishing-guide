import { useMemo, useRef, useState } from "react";
import { FISH, MAPS, mapId } from "../gameData";
import { session, type Catch, type SessionRecord, type State } from "../session";
import { dayLabel, duration, fmt, lb, sessionWhen } from "../util";
import { gambleNet, sumGold } from "../value";
import { signed } from "../valueMode";


function stats(cs: Catch[], start: number, end: number) {
  const hours = Math.max((end - start) / 3_600_000, 1 / 60);
  const best = cs.reduce<Catch | null>((a, c) => (!a || c.weight > a.weight ? c : a), null);
  const days = cs.map((c) => c.day).filter(Boolean);
  return {
    fish: cs.length, weight: cs.reduce((a, c) => a + c.weight, 0), gold: sumGold(cs), species: new Set(cs.map((c) => c.fish)).size,
    legendary: cs.filter((c) => FISH[c.fish]?.tier === "l").length, perHour: cs.length / hours, length: end - start,
    days: days.length ? `${Math.min(...days)}–${Math.max(...days)}` : "—", best,
  };
}

type Row = {
  id: string; start: number; end: number; maps: string[]; days: string; n: number; weight: number; gold: number | null; gn: number; gnet: number;
  crew: { pid: string; name: string; avatar?: string; color?: string; n?: number }[];
  shared: boolean; local?: SessionRecord; rec?: SessionRecord;
};

/** Past sessions: stored on the server for everyone in them (automatic), plus ones kept only in this browser. */
export function Sessions({ s, current, now }: { s: State; current: Catch[]; now: number }) {
  const file = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const flash = (m: string) => { setMsg(m); setTimeout(() => setMsg(""), 4000); };
  const act = async (id: string, f: () => Promise<unknown>) => { setBusy(id); try { await f(); } finally { setBusy(null); } };

  const save = async () => { const r = await session.archive(); flash(r ? `Saved: ${r.catches.length} catches` : "Nothing to save yet"); };
  const importFiles = async (files: FileList | null) => {
    for (const f of Array.from(files ?? [])) {
      try { await session.importSession(JSON.parse(await f.text())); flash(`Imported ${f.name}`); }
      catch (e) { flash(`Couldn't import ${f.name}: ${(e as Error).message}`); }
    }
    if (file.current) file.current.value = "";
  };
  const exportRec = (r: SessionRecord) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(r)], { type: "application/json" }));
    a.download = `gone-fishing-${new Date(r.start).toISOString().slice(0, 10)}-${(r.title ?? r.maps.map((m) => mapId(m) ?? m).join("-")).replace(/[^\w-]+/g, "-").toLowerCase()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  // one list: stored sessions, plus local ones that aren't also stored (same time span)
  const rows = useMemo(() => {
    const shared = (s.shared ?? []).filter((x) => x.id !== s.lobby?.id); // the live session is the one on screen
    const out: Row[] = shared.map((x) => {
      const rec = s.sharedRecs[x.id];
      return {
        id: x.id, start: x.start, end: x.end, maps: x.maps, days: x.days ? (x.days[0] === x.days[1] ? `${x.days[0]}` : `${x.days[0]}–${x.days[1]}`) : "—",
        n: x.n, weight: x.weight, gold: rec ? sumGold(rec.catches) : null, shared: true, rec, gn: x.nGambles ?? 0, gnet: x.gambleNet ?? 0,
        crew: x.members.filter((m) => m.n > 0 || (m.g ?? 0) > 0).sort((a, b) => b.n - a.n).map((m) => ({ ...m, color: rec?.crew.find((c) => c.pid === m.pid)?.color ?? s.members[m.pid]?.color })),
      };
    });
    for (const r of s.sessions) {
      if (shared.some((x) => r.start <= x.end && r.end >= x.start)) continue;
      const st = stats(r.catches, r.start, r.end);
      const per = new Map<string, number>();
      r.catches.forEach((c) => per.set(c.pid, (per.get(c.pid) ?? 0) + 1));
      out.push({ id: r.id, start: r.start, end: r.end, maps: r.maps, days: st.days, n: st.fish, weight: st.weight, gold: st.gold, gn: r.gambles?.length ?? 0, gnet: gambleNet(r.gambles ?? []), shared: false, local: r, rec: r, crew: r.crew.map((c) => ({ ...c, n: per.get(c.pid) ?? 0 })) });
    }
    return out.sort((a, b) => b.start - a.start);
  }, [s.shared, s.sharedRecs, s.sessions, s.lobby?.id, s.members]);

  // time played together, per crewmate (sessions where you both caught fish)
  const together = useMemo(() => {
    const m = new Map<string, { name: string; ms: number; n: number }>();
    for (const r of rows) {
      if (!r.crew.some((c) => c.pid === s.meId)) continue;
      for (const c of r.crew) {
        if (c.pid === s.meId || !c.n) continue;
        const t = m.get(c.pid) ?? { name: c.name, ms: 0, n: 0 };
        t.ms += r.end - r.start; t.n++;
        m.set(c.pid, t);
      }
    }
    return [...m.values()].sort((a, b) => b.ms - a.ms).slice(0, 5);
  }, [rows, s.meId]);

  const cmp = s.compareId ? s.sessions.find((r) => r.id === s.compareId) ?? s.sharedRecs[s.compareId] : undefined;
  return (
    <div className="panel sessions">
      <div className="ph2">
        <h2>Sessions</h2>
        <span className="sess-actions">
          <button className="btn ghost" onClick={save} title="Keep a copy of this session in this browser too (sessions are stored online automatically)">Save copy</button>
          <button className="btn ghost" onClick={() => file.current?.click()} title="Load a session file (exported here, or made with scripts/export-session.mjs)">Import</button>
          <input ref={file} type="file" accept=".json,application/json" multiple hidden onChange={(e) => importFiles(e.target.files)} />
        </span>
      </div>
      {msg && <p className="hint">{msg}</p>}
      {together.length > 0 && (
        <p className="together" title="Total length of the past sessions where you both caught fish">
          Played together: {together.map((t, i) => <span key={i}><b>{t.name}</b> {duration(t.ms)} <small>({t.n})</small></span>)}
        </p>
      )}
      {s.shared === null && !rows.length && <p className="hint">Loading past sessions…</p>}
      {s.shared !== null && !rows.length && <p className="hint">Every session is stored automatically once someone catches a fish. Everyone who was in it can open it here later.</p>}
      <div className="slist">
        {rows.map((r) => {
          const inc = s.includeIds.includes(r.id), cmpOn = s.compareId === r.id, viewing = s.viewId === r.id;
          const title = r.local?.title;
          return (
            <div key={r.id} className={`srow${inc ? " inc" : ""}${cmpOn ? " cmp" : ""}${viewing ? " viewing" : ""}`} role="button" tabIndex={0}
              title={viewing ? "Showing this session · click to go back to live" : "Click to view this session on the map, feed and stats"}
              onClick={(e) => { if ((e.target as HTMLElement).closest("button,a,input")) return; void act(r.id, () => session.view(viewing ? null : r.id)); }}
              onKeyDown={(e) => { if ((e.key === "Enter" || e.key === " ") && e.target === e.currentTarget) { e.preventDefault(); void act(r.id, () => session.view(viewing ? null : r.id)); } }}>
              <div className="stop">
                <b>{title ?? dayLabel(r.start, now)}</b>
                <span className="stime">{title ? `${dayLabel(r.start, now)} · ` : ""}{hm(r.start)} – {hm(r.end)}</span>
                {r.maps.map((m) => { const id = mapId(m); return id ? <span key={m} className="md" style={{ background: MAPS[id].color }} title={m}>{MAPS[id].code}</span> : null; })}
                {r.shared ? <span className="tag shared" title="Stored online: everyone in this session can open it">online</span> : <span className="tag" title="Only in this browser">local</span>}
                <span className="sub">{duration(r.end - r.start)} · day {r.days}</span>
              </div>
              <div className="screwrow">
                {r.crew.map((c) => (
                  <span key={c.pid} className="screw" title={`${c.name}${c.n != null ? ` · ${c.n} fish` : ""}`}>
                    {c.avatar ? <img className="sava" src={c.avatar} alt="" /> : <i style={{ background: c.color ?? "#888" }} />}{c.name}{c.n != null && <small> ×{c.n}</small>}
                  </span>
                ))}
              </div>
              <div className="sline">
                <span><b>{r.n}</b> fish · {lb(r.weight)}{r.gold != null && <> · <span className="gold">≈{fmt(r.gold, 0)}g</span></>}{r.gn > 0 && <> · <span className={r.gnet >= 0 ? "up" : "down"} title={`${r.gn} gambles`}>{signed(r.gnet, 0)}g gambled</span></>}</span>
                <span className="sbtns">
                  <button className={`tg${viewing ? " on" : ""}`} aria-pressed={viewing} disabled={busy === r.id} onClick={() => act(r.id, () => session.view(viewing ? null : r.id))} title="Show this session on the map, feed and stats instead of the live one">{viewing ? "Viewing" : "View"}</button>
                  <button className="tg" aria-pressed={cmpOn} disabled={busy === r.id} onClick={() => act(r.id, () => session.setCompare(cmpOn ? null : r.id))} title="Compare with the current session">Compare</button>
                  <button className="tg" aria-pressed={inc} disabled={busy === r.id} onClick={() => act(r.id, () => session.toggleInclude(r.id))} title="Add this session's catches to the live map, feed and stats">Include</button>
                  {r.rec && <button className="link" onClick={() => exportRec(r.rec!)}>Export</button>}
                  {r.local && <>
                    <button className="link" onClick={() => { const t = prompt("Name this session", r.local!.title ?? ""); if (t !== null) session.renameSession(r.id, t.trim()); }}>Rename</button>
                    <button className="link danger" onClick={() => confirm(`Delete the session from ${sessionWhen(r.start, r.end)}?`) && session.deleteSession(r.id)}>Delete</button>
                  </>}
                </span>
              </div>
            </div>
          );
        })}
      </div>
      {cmp && <Compare now={now} cur={stats(current, s.sessionStart, Math.max(now, s.sessionStart))} past={stats(cmp.catches, cmp.start, cmp.end)} pastLabel={cmp.title ?? sessionWhen(cmp.start, cmp.end)} />}
    </div>
  );
}

const hm = (t: number) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

function Compare({ cur, past, pastLabel }: { cur: ReturnType<typeof stats>; past: ReturnType<typeof stats>; pastLabel: string; now: number }) {
  const rows: [string, number, number, (n: number) => string][] = [
    ["Fish", cur.fish, past.fish, (n) => fmt(n, 0)],
    ["Weight", cur.weight, past.weight, (n) => lb(n)],
    ["Gold", cur.gold, past.gold, (n) => `≈${fmt(n, 0)}`],
    ["Species", cur.species, past.species, (n) => fmt(n, 0)],
    ["Legendary+", cur.legendary, past.legendary, (n) => fmt(n, 0)],
    ["Fish / hour", cur.perHour, past.perHour, (n) => fmt(n, 0)],
    ["Length", cur.length, past.length, (n) => duration(n)],
  ];
  return (
    <div className="compare">
      <h3 className="eyebrow">This session vs {pastLabel}</h3>
      <table className="t">
        <thead><tr><th></th><th className="n">Now</th><th className="n">Then</th><th className="n">Δ</th></tr></thead>
        <tbody>
          {rows.map(([k, a, b, f]) => {
            const d = a - b, pct = b ? Math.round((d / b) * 100) : null;
            return (
              <tr key={k}>
                <td>{k}</td><td className="n">{f(a)}</td><td className="n">{f(b)}</td>
                <td className={`n ${d > 0 ? "up" : d < 0 ? "down" : ""}`}>{k === "Length" ? (d >= 0 ? "+" : "−") + duration(Math.abs(d)) : `${d > 0 ? "+" : d < 0 ? "−" : ""}${pct != null ? `${Math.abs(pct)}%` : f(Math.abs(d))}`}</td>
              </tr>
            );
          })}
          <tr><td>Biggest</td><td className="n">{cur.best ? `${cur.best.fish} ${lb(cur.best.weight)}` : "—"}</td><td className="n">{past.best ? `${past.best.fish} ${lb(past.best.weight)}` : "—"}</td><td /></tr>
          <tr><td>Days</td><td className="n">{cur.days}</td><td className="n">{past.days}</td><td /></tr>
        </tbody>
      </table>
    </div>
  );
}
