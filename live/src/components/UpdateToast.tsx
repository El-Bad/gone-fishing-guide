import { useEffect, useState } from "react";

/** A newer version was deployed while this page was open: offer a reload (never forced, mid-session). */
export function UpdateToast() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (import.meta.env.DEV) return;
    let stop = false;
    const check = async () => {
      if (stop || document.hidden) return;
      try {
        const r = await fetch(`/version.json?t=${Date.now()}`, { cache: "no-store" });
        const v = (await r.json()) as { build?: string };
        if (v.build && v.build !== __BUILD__) setReady(true);
      } catch { /* offline, or no version file: try again later */ }
    };
    const t = window.setInterval(check, 2 * 60_000);
    const onVis = () => { if (!document.hidden) void check(); };
    document.addEventListener("visibilitychange", onVis);
    void check();
    return () => { stop = true; clearInterval(t); document.removeEventListener("visibilitychange", onVis); };
  }, []);
  if (!ready) return null;
  return (
    <div className="updtoast" role="status">
      <span>New version available</span>
      <button className="btn" onClick={() => location.reload()}>Reload</button>
      <button className="updx" onClick={() => setReady(false)} aria-label="Later" title="Later">✕</button>
    </div>
  );
}
