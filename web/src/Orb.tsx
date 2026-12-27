import { useEffect, useRef } from 'react';
import type { OrbState } from './types';
import { rt } from './rt';

/**
 * 光球：三圈会呼吸的光带 + 一颗柔和的核。
 * 两种颜色有固定含义——冷色是“你在说”，暖色是“贾维斯在说”。
 */

interface Palette {
  you: [number, number, number];
  jarvis: [number, number, number];
  idle: [number, number, number];
  dark: boolean;
}

function rgbVar(name: string): [number, number, number] {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const parts = raw.split(/[\s,]+/).map(Number);
  return parts.length >= 3 && parts.every((n) => Number.isFinite(n)) ? [parts[0], parts[1], parts[2]] : [150, 150, 150];
}

function readPalette(): Palette {
  return {
    you: rgbVar('--orb-you'),
    jarvis: rgbVar('--orb-jarvis'),
    idle: rgbVar('--orb-idle'),
    dark: getComputedStyle(document.documentElement).getPropertyValue('--is-dark').trim() === '1',
  };
}

const mix = (a: number[], b: number[], k: number) => a.map((v, i) => v + (b[i] - v) * k);

export function Orb({ state, themeKey, onClick, label }: { state: OrbState; themeKey: string; onClick: () => void; label: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    const canvas = canvasRef.current!;
    const g = canvas.getContext('2d')!;
    let pal = readPalette();
    let raf = 0;
    let t = 0;
    let last = performance.now();
    let energy = 0.05;
    let color: number[] = pal.idle.slice();
    let spin = 0;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const fit = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const r = canvas.getBoundingClientRect();
      const w = Math.max(1, Math.round(r.width * dpr));
      if (canvas.width !== w || canvas.height !== w) {
        canvas.width = w;
        canvas.height = w;
      }
    };
    const ro = new ResizeObserver(fit);
    ro.observe(canvas);
    fit();

    const mo = new MutationObserver(() => (pal = readPalette()));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onScheme = () => (pal = readPalette());
    mq.addEventListener('change', onScheme);

    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      if (document.hidden || !rt.surfaceActive) {
        last = now;
        return;
      }
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const st = stateRef.current;

      let target = 0.05;
      let hue = pal.idle;
      let speed = 0.25;
      if (st === 'listening') {
        target = 0.1 + Math.min(1, rt.micLevel * 2.6) * 0.9;
        hue = pal.you;
        speed = 0.5;
      } else if (st === 'thinking') {
        target = 0.2;
        hue = mix(pal.you, pal.jarvis, 0.6) as [number, number, number];
        speed = 1.1;
      } else if (st === 'speaking') {
        target = 0.16 + Math.min(1, rt.outLevel * 2.2) * 0.84;
        hue = pal.jarvis;
        speed = 0.6;
      } else if (st === 'offline') {
        target = 0.02;
      }
      energy += (target - energy) * (target > energy ? 0.35 : 0.08);
      color = mix(color, hue, 0.06);
      if (!reduce) t += dt * speed;
      spin += dt * (st === 'thinking' ? 2.4 : 0);

      const W = canvas.width;
      const c = W / 2;
      const R = W * 0.395;
      const [cr, cg, cb] = color.map((v) => Math.round(v));
      const rgba = (a: number) => `rgba(${cr},${cg},${cb},${Math.max(0, Math.min(1, a))})`;
      g.clearRect(0, 0, W, W);
      g.globalCompositeOperation = pal.dark ? 'lighter' : 'source-over';

      // 光晕
      const halo = g.createRadialGradient(c, c, R * 0.2, c, c, W * 0.5);
      const haloA = (pal.dark ? 0.2 : 0.13) * (0.45 + energy * 1.3);
      halo.addColorStop(0, rgba(haloA));
      halo.addColorStop(0.55, rgba(haloA * 0.35));
      halo.addColorStop(1, rgba(0));
      g.fillStyle = halo;
      g.fillRect(0, 0, W, W);

      // 核
      const coreR = R * (0.56 + energy * 0.16);
      const core = g.createRadialGradient(c, c - coreR * 0.18, coreR * 0.05, c, c, coreR);
      core.addColorStop(0, rgba(pal.dark ? 0.85 : 0.6));
      core.addColorStop(0.5, rgba(pal.dark ? 0.32 : 0.26));
      core.addColorStop(1, rgba(0));
      g.fillStyle = core;
      g.beginPath();
      g.arc(c, c, coreR, 0, Math.PI * 2);
      g.fill();

      // 三圈光带：越外圈越细、越淡；能量越高起伏越大
      const STEPS = 140;
      for (let i = 0; i < 3; i++) {
        const base = R * (0.8 + i * 0.085);
        const amp = 0.012 + energy * 0.105 * (1 - i * 0.22);
        const ph = i * 2.1;
        g.beginPath();
        for (let s = 0; s <= STEPS; s++) {
          const a = (s / STEPS) * Math.PI * 2;
          const wob =
            Math.sin(a * 3 + t * 1.7 + ph) * 0.5 + Math.sin(a * 5 - t * 2.3 + ph * 1.7) * 0.3 + Math.sin(a * 2 + t * 0.9 - ph) * 0.2;
          const r = base * (1 + amp * wob);
          const x = c + Math.cos(a) * r;
          const y = c + Math.sin(a) * r;
          if (s === 0) g.moveTo(x, y);
          else g.lineTo(x, y);
        }
        g.closePath();
        g.strokeStyle = rgba((pal.dark ? 0.62 : 0.78) - i * 0.17 + energy * 0.2);
        g.lineWidth = (W / 300) * (1.5 - i * 0.3);
        g.stroke();
      }

      // 想的时候：一段亮弧绕着走
      if (st === 'thinking') {
        const rr = R * 1.12;
        for (let k = 0; k < 18; k++) {
          const a0 = spin - k * 0.07;
          g.beginPath();
          g.arc(c, c, rr, a0 - 0.07, a0);
          g.strokeStyle = rgba(0.75 * (1 - k / 18));
          g.lineWidth = (W / 300) * 1.6;
          g.stroke();
        }
      }
      g.globalCompositeOperation = 'source-over';
    };
    raf = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      mo.disconnect();
      mq.removeEventListener('change', onScheme);
    };
  }, [themeKey]);

  return (
    <button className="orb" data-state={state} onClick={onClick} aria-label={label} title={label}>
      <canvas ref={canvasRef} />
    </button>
  );
}
