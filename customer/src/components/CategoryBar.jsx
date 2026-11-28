import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { prefersReducedMotion } from '../lib/motion';

/**
 * The row of category buttons that stays at the top of the menu. One highlight (a filled pill, or a line under the name in the
 * "underline" design) slides from button to button as the diner scrolls or picks one, and the row glides along so it stays in view.
 * Diners who ask their phone for less motion get the change without the movement.
 */
export default function CategoryBar({ chips, activeId, onPick, variant }) {
  const underline = variant === 'underline';
  const scroller = useRef(null);
  const [mark, setMark] = useState(null); // where the highlight is: { x, y, w, h }
  const [slides, setSlides] = useState(false); // off for the first placing, so it does not fly in from the corner
  const names = chips.map((c) => `${c.id}:${c.name}`).join('|');

  const place = useCallback(() => {
    const chip = scroller.current?.querySelector('[aria-current="true"]');
    setMark(chip ? { x: chip.offsetLeft, y: chip.offsetTop, w: chip.offsetWidth, h: chip.offsetHeight } : null);
  }, []);

  useLayoutEffect(place, [place, activeId, names, underline]);
  // Widths change with the window and when the web font arrives.
  useEffect(() => {
    window.addEventListener('resize', place);
    document.fonts?.ready.then(place);
    return () => window.removeEventListener('resize', place);
  }, [place, names]);
  useEffect(() => {
    if (!mark || slides) return undefined;
    const frame = requestAnimationFrame(() => setSlides(true));
    return () => cancelAnimationFrame(frame);
  }, [mark, slides]);

  // Keep the chosen button in the middle of the row.
  useEffect(() => {
    const row = scroller.current;
    const chip = row?.querySelector('[aria-current="true"]');
    if (!row || !chip) return;
    const left = Math.max(0, chip.offsetLeft - (row.clientWidth - chip.offsetWidth) / 2);
    row.scrollTo({ left, behavior: slides && !prefersReducedMotion() ? 'smooth' : 'auto' });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new choice moves the row
  }, [activeId]);

  return (
    <div
      ref={scroller}
      className={`relative isolate flex overflow-x-auto px-4 py-3 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${underline ? 'gap-5' : 'gap-2'}`}
    >
      {mark && (
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute left-0 top-0 z-[1] bg-brand-600 ${underline ? 'h-0.5' : 'rounded-chip'} ${
            slides ? 'transition-[transform,width,height] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none' : ''
          }`}
          style={{ width: mark.w, height: underline ? undefined : mark.h, transform: `translate(${mark.x}px, ${underline ? mark.y + mark.h - 2 : mark.y}px)` }}
        />
      )}
      {chips.map((c) => {
        const active = activeId === c.id;
        return (
          <button
            key={c.id}
            type="button"
            aria-current={active ? 'true' : undefined}
            onClick={() => onPick(c.id)}
            // The grey pill is drawn behind the sliding highlight and the name above it, so the highlight passes between the two.
            className={`relative min-h-10 shrink-0 transition-[color,transform] duration-300 active:scale-95 motion-reduce:transition-none ${
              underline
                ? `px-1.5 text-[15px] font-semibold ${active ? 'text-ink' : 'text-ink-soft'}`
                : `rounded-chip px-4 text-sm font-bold before:absolute before:inset-0 before:rounded-chip before:bg-fill hover:before:bg-fill-strong ${active ? 'text-white' : 'text-ink'}`
            }`}
          >
            <span className="relative z-[2]">{c.name}</span>
          </button>
        );
      })}
    </div>
  );
}
