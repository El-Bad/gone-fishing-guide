import { session, useSession, type Catch, type SessionRecord } from "../session";
import { clock, duration, sessionWhen } from "../util";
import { Ago } from "./Ago";

/** Top of the right column: what's on screen. The live session (status, length, where you are), or a past one with the way back. */
export function SessionBar({ viewRec, catches, now, jw }: { viewRec: SessionRecord | null; catches: Catch[]; now: number; jw: boolean | null }) {
  const jwTag = jw ? <span className="sb-jw" title="Jeremy Wade difficulty (detected from the catches): fish are worth ×1.25, gamble odds are lower">JW</span> : null;
  const s = useSession();
  if (viewRec) {
    return (
      <div className="sbar past" role="status">
        <span className="sb-dot" />
        <span className="sb-txt"><small>Viewing past session</small><b>{sessionWhen(viewRec.start, viewRec.end)} · {duration(viewRec.end - viewRec.start)}</b></span>
        {jwTag}
        <button className="btn sb-back" onClick={() => void session.view(null)}>Back to live</button>
      </div>
    );
  }
  const last = catches.reduce((a, c) => Math.max(a, c.at), 0);
  const active = last > 0 && now - last < 45 * 60_000;
  const state = s.status !== "live" ? "warn" : active ? "on" : "idle";
  const label = s.status === "reconnecting" ? "Reconnecting…" : s.status === "error" ? "Connection problem" : s.status === "loading" ? "Loading…" : active ? "Live session" : "Waiting for a catch";
  return (
    <div className={`sbar ${state}`} role="status" title={s.status === "live" ? `Live: ${s.ratePerMin} catches/min game-wide` : s.error ?? ""}>
      <span className="sb-dot" />
      <span className="sb-txt">
        <small>{label}</small>
        <b>
          {active ? <>since {clock(s.sessionStart)} · {duration(now - s.sessionStart)}</> : last ? <>last catch <Ago t={last} /></> : "no catches yet"}
          {s.myMap && <span className="sb-where"> · {s.myMap.replace(/^The /, "")}, day {s.myDay}</span>}
        </b>
      </span>
      {jwTag}
    </div>
  );
}
