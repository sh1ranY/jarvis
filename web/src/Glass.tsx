import { useLayoutEffect, useRef } from 'react';

export function Slider({ value }: { value: string | number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const last = useRef<string | number>(undefined);
  useLayoutEffect(() => {
    const slider = ref.current!;
    const track = slider.parentElement!;
    const button = track.querySelector<HTMLElement>('[aria-checked=true],[aria-pressed=true]');
    if (!button) return;
    const place = (animate: boolean) => {
      slider.classList.toggle('moving', animate);
      if (animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        slider.animate([{scale:'1'}, {scale:'1.06 1'}, {scale:'1'}], {duration:320});
      } else {
        slider.getAnimations().forEach(animation => animation.cancel());
      }
      slider.style.width = button.offsetWidth + 'px';
      slider.style.height = button.offsetHeight + 'px';
      slider.style.transform = `translate(${button.offsetLeft}px,${button.offsetTop}px)`;
    };
    place(last.current !== undefined && last.current !== value);
    last.current = value;
    let width = track.clientWidth;
    const resize = new ResizeObserver(() => {
      if (width !== track.clientWidth || slider.offsetHeight !== button.offsetHeight) {
        width = track.clientWidth;
        place(false);
      }
    });
    resize.observe(track);
    return () => resize.disconnect();
  }, [value]);
  return <span ref={ref} className="slider" aria-hidden />;
}

const fine = matchMedia('(pointer: fine) and (prefers-reduced-motion: no-preference)');
let active: HTMLElement | null = null;
let frame = 0;
function clear() {
  active?.style.removeProperty('--mx');
  active?.style.removeProperty('--my');
  active = null;
}
function follow(event: PointerEvent) {
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(() => {
    const next = document.elementFromPoint(event.clientX,event.clientY)?.closest<HTMLElement>('.glass') ?? null;
    if (active !== next) clear();
    if (!next) return;
    active = next;
    const rect = next.getBoundingClientRect();
    next.style.setProperty('--mx', event.clientX - rect.left + 'px');
    next.style.setProperty('--my', event.clientY - rect.top + 'px');
  });
}
function syncPointer() {
  cancelAnimationFrame(frame);
  clear();
  if (fine.matches) window.addEventListener('pointermove', follow);
  else window.removeEventListener('pointermove', follow);
}
fine.addEventListener('change', syncPointer);
document.addEventListener('pointerleave', clear);
syncPointer();
