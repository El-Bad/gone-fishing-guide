import { forwardRef, useEffect, useImperativeHandle, useRef, type CSSProperties, type ReactNode } from "react";

/**
 * A scroll area with a slim overlay scrollbar: it floats over the content edge (takes no width, so nothing shifts
 * when it appears), fades in on hover or while scrolling, and can be dragged. Used for every vertical scroll area.
 * The outer element takes `className`/`style` (size it like the old scroll container); the content scrolls inside.
 */
export const OverlayScroll = forwardRef<HTMLDivElement, { className?: string; bodyClassName?: string; style?: CSSProperties; children: ReactNode; role?: string; "aria-label"?: string; onClick?: (e: React.MouseEvent<HTMLDivElement>) => void }>(
  function OverlayScroll({ className, bodyClassName, style, children, ...rest }, fwd) {
    const wrap = useRef<HTMLDivElement>(null);
    const body = useRef<HTMLDivElement>(null);
    const thumb = useRef<HTMLDivElement>(null);
    useImperativeHandle(fwd, () => body.current!, []);

    useEffect(() => {
      const w = wrap.current!, b = body.current!, th = thumb.current!;
      let raf = 0, hideT = 0;
      const update = () => {
        raf = 0;
        const ch = b.clientHeight, sh = b.scrollHeight;
        if (sh <= ch + 1) { th.style.display = "none"; return; }
        th.style.display = "";
        const h = Math.max(28, (ch / sh) * ch);
        const top = (b.scrollTop / (sh - ch)) * (ch - h);
        th.style.height = `${h}px`;
        th.style.transform = `translateY(${b.offsetTop + top}px)`;
      };
      const queue = () => { if (!raf) raf = requestAnimationFrame(update); };
      const onScroll = () => { queue(); w.classList.add("ovs-active"); clearTimeout(hideT); hideT = window.setTimeout(() => w.classList.remove("ovs-active"), 900); };
      b.addEventListener("scroll", onScroll, { passive: true });
      const ro = new ResizeObserver(queue);
      ro.observe(b);
      const mo = new MutationObserver(() => { queue(); for (const c of Array.from(b.children)) ro.observe(c); });
      mo.observe(b, { childList: true, subtree: true });
      for (const c of Array.from(b.children)) ro.observe(c);
      // drag the thumb
      let drag: { y: number; top: number } | null = null;
      const down = (e: PointerEvent) => { e.preventDefault(); e.stopPropagation(); drag = { y: e.clientY, top: b.scrollTop }; th.setPointerCapture(e.pointerId); w.classList.add("ovs-drag"); };
      const move = (e: PointerEvent) => {
        if (!drag) return;
        const ch = b.clientHeight, sh = b.scrollHeight, h = th.offsetHeight;
        b.scrollTop = drag.top + ((e.clientY - drag.y) * (sh - ch)) / Math.max(1, ch - h);
      };
      const up = () => { drag = null; w.classList.remove("ovs-drag"); };
      th.addEventListener("pointerdown", down); th.addEventListener("pointermove", move); th.addEventListener("pointerup", up); th.addEventListener("pointercancel", up);
      queue();
      return () => {
        cancelAnimationFrame(raf); clearTimeout(hideT); ro.disconnect(); mo.disconnect(); b.removeEventListener("scroll", onScroll);
        th.removeEventListener("pointerdown", down); th.removeEventListener("pointermove", move); th.removeEventListener("pointerup", up); th.removeEventListener("pointercancel", up);
      };
    }, []);

    return (
      <div ref={wrap} className={`ovs${className ? ` ${className}` : ""}`} style={style} {...rest}>
        <div ref={body} className={`ovs-body${bodyClassName ? ` ${bodyClassName}` : ""}`}>{children}</div>
        <div ref={thumb} className="ovs-thumb" aria-hidden="true" />
      </div>
    );
  },
);
