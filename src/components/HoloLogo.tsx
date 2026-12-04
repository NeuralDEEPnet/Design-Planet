import { useRef } from 'react';

/** Holographic 3D card: tilts toward the pointer with a moving prismatic glare and scanlines. */
export const HoloLogo: React.FC<{ src: string; alt: string; label?: string }> = ({ src, alt, label }) => {
  const ref = useRef<HTMLDivElement>(null);
  const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const move = (e: React.PointerEvent) => {
    const el = ref.current;
    if (!el || reduce) return;
    const r = el.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    el.style.transform = `rotateY(${(x - 0.5) * 24}deg) rotateX(${(0.5 - y) * 24}deg) translateZ(0)`;
    el.style.setProperty('--hx', `${x * 100}%`);
    el.style.setProperty('--hy', `${y * 100}%`);
  };
  const reset = () => {
    if (ref.current) ref.current.style.transform = '';
  };
  return (
    <div className="holo-stage py-2" onPointerMove={move} onPointerLeave={reset}>
      <div ref={ref} className="holo-card w-full max-w-[240px] mx-auto aspect-square bg-black">
        <img src={src} alt={alt} className="w-full h-full object-cover" draggable={false} />
        {label && <span className="absolute z-10 left-2 bottom-2 hud-tag bg-black/60 px-1.5 py-0.5 rounded">{label}</span>}
      </div>
    </div>
  );
};
