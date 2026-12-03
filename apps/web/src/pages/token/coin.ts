import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

/**
 * The 3D $CLOAK coin (public/media/cloak-coin.glb, Bob's model, compressed from 16 MB to 2.5 MB) on a fixed canvas behind
 * the page. It flies to whichever `[data-coin]` anchor is nearest the middle of the screen, sized to it, and takes that
 * anchor's pose (data-coin='{"spin":-20,"tilt":-28}'). burst() spins it and heats it up for a burn.
 */
export function startCoin(canvas: HTMLCanvasElement, root: HTMLElement): { burst: () => void; stop: () => void } {
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const d2r = THREE.MathUtils.degToRad;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(devicePixelRatio, innerWidth < 700 ? 1.5 : 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.78;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(19.5, 1, 0.1, 100);
  camera.position.set(0, 0, 12);

  // the studio the model was made in, with a teal floor bounce to sit in the page; built once, a glint swept now and then
  const env = new THREE.Scene();
  env.add(new THREE.Mesh(new THREE.SphereGeometry(30, 32, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.06, 0.09, 0.1), side: THREE.BackSide })));
  const box = (w: number, h: number, p: [number, number, number], c: [number, number, number], k: number) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(c[0] * k, c[1] * k, c[2] * k), side: THREE.DoubleSide }));
    m.position.set(...p); m.lookAt(0, 0, 0); env.add(m); return m;
  };
  box(5, 4, [-6, 7, 6], [1, 0.98, 0.95], 6.5); box(10, 1.2, [0, 9, 1], [1, 1, 1], 2); box(1.2, 8, [9, 0.5, 2], [0.55, 0.9, 1], 5.5);
  box(20, 20, [0, -8, 0], [0.42, 0.72, 0.8], 0.45); box(0.8, 0.8, [3.5, 3, 9], [1, 1, 1], 14); box(3, 3, [-9, -1, 5], [0.8, 0.95, 1], 1.4);
  const glint = box(0.12, 7, [0, 0, 5], [1, 0.98, 0.95], 20);
  const pmrem = new THREE.PMREMGenerator(renderer);
  let envRT: THREE.WebGLRenderTarget | null = null;
  const bake = (g: number) => {
    glint.position.set(Math.sin(g * 0.6) * 5, 0, Math.cos(g * 0.6) * 5); glint.lookAt(0, 0, 0); glint.visible = Math.abs(g) < 1.9;
    const rt = pmrem.fromScene(env, 0, 0.1, 100);
    envRT?.dispose(); envRT = rt; scene.environment = rt.texture;
  };
  bake(-3);

  const pivot = new THREE.Group();
  scene.add(pivot);
  const heat = new THREE.PointLight(0xff7a2f, 0, 6, 1.4);
  scene.add(heat);
  let model: THREE.Object3D | null = null;
  let stopped = false;
  new GLTFLoader().load("/media/cloak-coin.glb", (g) => {
    if (stopped) return;
    model = g.scene; pivot.add(model);
    canvas.classList.add("on");
  }, undefined, () => { canvas.style.display = "none"; });

  const anchors = () => [...root.querySelectorAll<HTMLElement>("[data-coin]")];
  const cur = { x: 0, y: -1, r: 1, spin: -20, tilt: -28, roll: 0, heat: 0 };
  let W = 0, H = 0;
  const resize = () => { W = innerWidth; H = innerHeight; renderer.setSize(W, H, false); camera.aspect = W / H; camera.updateProjectionMatrix(); };
  resize(); addEventListener("resize", resize);
  let px = 0, py = 0;
  const move = (e: PointerEvent) => { px = e.clientX / W - 0.5; py = e.clientY / H - 0.5; };
  addEventListener("pointermove", move, { passive: true });
  const upp = () => (2 * Math.tan(d2r(camera.fov / 2)) * camera.position.z) / H;

  let burst = 0, spin = 0, last = performance.now(), gT = -3, gNext = 2.5, raf = 0;
  const born = performance.now();
  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (!model) return;
    let best: { o: Record<string, number>; r: DOMRect } | null = null, bd = Infinity;
    for (const el of anchors()) {
      const r = el.getBoundingClientRect(); if (!r.width) continue;
      const d = Math.abs(r.top + r.height / 2 - H * 0.5);
      if (d < bd) { bd = d; best = { o: JSON.parse(el.dataset.coin || "{}"), r }; }
    }
    if (!best) return;
    const { o, r } = best, u = upp();
    const k = reduce ? 1 : 1 - Math.pow(0.003, dt);
    cur.x += ((r.left + r.width / 2 - W / 2) * u - cur.x) * k;
    cur.y += (-(r.top + r.height / 2 - H / 2) * u - cur.y) * k;
    cur.r += ((r.width / 2) * u * 0.92 - cur.r) * k;
    cur.spin += ((o.spin ?? 0) - cur.spin) * k * 0.7; cur.tilt += ((o.tilt ?? -24) - cur.tilt) * k * 0.7; cur.roll += ((o.roll ?? 0) - cur.roll) * k * 0.7;
    cur.heat += (burst * 0.9 - cur.heat) * k * 0.5; burst = Math.max(0, burst - dt * 0.25);
    const intro = reduce ? 1 : 1 - Math.pow(1 - Math.min(1, (now - born) / 2400), 3);
    const boost = reduce ? 0 : 380 * Math.pow(1 - intro, 2) + 700 * burst;
    if (boost > 1) spin += dt * boost; else spin += (Math.round(spin / 360) * 360 - spin) * k * 0.5;
    const idle = reduce ? 0 : Math.sin(now / 2600) * 9;
    pivot.position.set(cur.x, cur.y + (reduce ? 0 : Math.sin(now / 1900) * cur.r * 0.035) - (1 - intro) * 2.2, -24 * (1 - intro));
    pivot.scale.setScalar(cur.r);
    pivot.rotation.set(d2r(cur.tilt + py * 8), d2r(cur.spin + idle + px * 16 + spin), d2r(cur.roll), "YXZ");
    if (!reduce) { gT += dt * 1.3; if (gT > 3) { gNext -= dt; if (gNext <= 0) { gT = -1.9; gNext = 4 + Math.random() * 3; } } else bake(gT); }
    heat.intensity = cur.heat * 16 * cur.r; heat.position.set(cur.x, cur.y - cur.r * 1.3, cur.r * 1.4);
    renderer.render(scene, camera);
  };
  raf = requestAnimationFrame(frame);

  return {
    burst: () => { burst = 1; },
    stop: () => {
      stopped = true; cancelAnimationFrame(raf);
      removeEventListener("resize", resize); removeEventListener("pointermove", move);
      envRT?.dispose(); pmrem.dispose(); renderer.dispose();
    },
  };
}
