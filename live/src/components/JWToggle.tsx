import { setJW, useDetectedJW, useJW } from "../gambleOdds";

/** "Jeremy Wade difficulty" checkbox (remembered): switches expected gambling figures to that difficulty's lower odds */
export function JWToggle({ compact = false }: { compact?: boolean }) {
  const jw = useJW(), detected = useDetectedJW();
  return (
    <label className={`jwtoggle${compact ? " compact" : ""}${detected != null ? " detected" : ""}`}
      title={detected != null ? `Detected from this session's catches: ${detected ? "Jeremy Wade" : "not Jeremy Wade"} difficulty` : "Jeremy Wade difficulty has much lower gamble odds (36.5% win vs 54%)"}>
      <input type="checkbox" checked={jw} disabled={detected != null} onChange={(e) => setJW(e.target.checked)} />
      {compact ? "JW" : "Jeremy Wade difficulty"}{detected != null && !compact && <small> · detected</small>}
    </label>
  );
}
