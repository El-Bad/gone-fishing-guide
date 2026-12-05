import { useSyncExternalStore } from "react";
import { ago, subscribeTick, tickValue } from "../util";

/** "3 min ago" that keeps itself current (one shared 5 s ticker), so the row around it never re-renders for time */
export function Ago({ t }: { t: number | string | undefined }) {
  const now = useSyncExternalStore(subscribeTick, tickValue);
  return <>{ago(t, Math.max(now, Date.now() - 5000))}</>;
}
