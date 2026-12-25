import { useEffect, useRef } from "react";

// Fondo de estrellas propio (un <canvas> liviano) — reemplaza a tsParticles,
// que se cargaba desde un CDN externo: una librería entera y un tercero con
// acceso a la página, solo para decoración. Las estrellas titilan despacio y
// derivan apenas; se pausa cuando la pestaña no está visible y se queda
// quieto si el sistema pide "reducir movimiento".
export function Starfield() {
  const ref = useRef(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext("2d");
    const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let stars = [];
    let raf = null;
    let w = 0, h = 0;

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = window.innerWidth; h = window.innerHeight;
      canvas.width = w * dpr; canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const count = Math.round(Math.min(160, (w * h) / 9000));
      stars = Array.from({ length: count }, () => ({
        x: Math.random() * w, y: Math.random() * h,
        r: Math.random() * 1.1 + 0.25,
        base: Math.random() * 0.45 + 0.12,
        phase: Math.random() * Math.PI * 2,
        speed: Math.random() * 0.6 + 0.2,
        drift: Math.random() * 0.05 + 0.01,
        warm: Math.random() < 0.18,
      }));
      draw(performance.now());
    }
    function draw(t) {
      ctx.clearRect(0, 0, w, h);
      for (const s of stars) {
        const a = reduce ? s.base : s.base * (0.65 + 0.35 * Math.sin(s.phase + (t / 1000) * s.speed));
        ctx.globalAlpha = a;
        ctx.fillStyle = s.warm ? "#FFE3B0" : "#DCE9FF";
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fill();
        if (!reduce) { s.y -= s.drift; if (s.y < -2) { s.y = h + 2; s.x = Math.random() * w; } }
      }
      ctx.globalAlpha = 1;
    }
    function loop(t) { draw(t); raf = requestAnimationFrame(loop); }
    function start() { if (!reduce && raf == null && !document.hidden) raf = requestAnimationFrame(loop); }
    function stop() { if (raf != null) { cancelAnimationFrame(raf); raf = null; } }
    function onVisibility() { if (document.hidden) stop(); else start(); }

    resize();
    start();
    window.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);
  return <canvas ref={ref} className="starfield" aria-hidden="true" />;
}
