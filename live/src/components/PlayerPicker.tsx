import { useEffect, useRef } from "react";
import { session } from "../session";
import { usePlayerSearch } from "../usePlayerSearch";

/** "Who are you?" Search gonefishing.gg players by name (or paste a profile number/link). */
export function PlayerPicker({ onClose }: { onClose?: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  const { q, hits, busy, search, onKeyDown } = usePlayerSearch((h) => session.setMe(h.profileId), { ids: true });

  return (
    <div className="picker-bg" onClick={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className="picker" role="dialog" aria-label="Choose your player">
        <h1>Who are you?</h1>
        <p>Find your GONE Fishing player. The tracker follows your session live, works out who's in your lobby, and maps everyone's catches.</p>
        <input ref={input} type="search" placeholder="Your in-game / Steam name, or gonefishing.gg profile link" value={q} onChange={(e) => search(e.target.value)} onKeyDown={onKeyDown} />
        <div className="picker-hits">
          {busy && <p className="hint">Searching…</p>}
          {!busy && q.trim().length >= 2 && !hits.length && <p className="hint">No players found. You need at least one catch recorded on gonefishing.gg.</p>}
          {hits.map((h) => (
            <button key={h.profileId} onClick={() => session.setMe(h.profileId)}>
              <b>{h.playerName}</b> <small>#{h.profileId}</small>
            </button>
          ))}
        </div>
        <p className="hint">Saved in this browser. Share your session with <code>?player=&lt;your profile number&gt;</code>. Data comes from the public <a href="https://gonefishing.gg" target="_blank" rel="noreferrer">gonefishing.gg</a> API; unofficial fan tool.</p>
        {onClose && <button className="btn ghost picker-x" onClick={onClose}>Cancel</button>}
      </div>
    </div>
  );
}
