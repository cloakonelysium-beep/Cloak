import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

/**
 * The 3D $CLOAK coin (public/media/cloak-coin.glb, Bob's model, compressed from 16 MB to 2.5 MB) on a fixed canvas behind
 * the page. It travels along the `[data-coin]` anchors as the page scrolls: at any moment it sits between the two anchors around the
 * middle of the screen, blending their position, size and pose (data-coin='{"spin":-20,"tilt":-28}'). burst() spins it and heats it up for a burn.
 */
/** `still`: hold one pose with no spin, sway or glint, as on the pitch's $CLOAK slide. */
export function startCoin(canvas: HTMLCanvasElement, root: HTMLElement, opts: { still?: boolean } = {}): { burst: () => void; stop: () => void } {
  const reduce = !!opts.still || matchMedia("(prefers-reduced-motion: reduce)").matches;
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
  // Chrome's default path fetches each texture from a blob: URL, which the site's CSP (connect-src) blocks, and
  // the coin came out grey. Load them as images instead (img-src allows blob:), as Safari and Firefox already do.
  const loader = new GLTFLoader().register((parser) => {
    (parser as unknown as { textureLoader: THREE.Loader }).textureLoader = new THREE.TextureLoader(parser.options.manager);
    return { name: "cloak-image-textures" };
  });
  loader.load("/media/cloak-coin.glb", (g) => {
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
  const move = (e: PointerEvent) => { if (reduce) return; px = e.clientX / W - 0.5; py = e.clientY / H - 0.5; };
  addEventListener("pointermove", move, { passive: true });
  const upp = () => (2 * Math.tan(d2r(camera.fov / 2)) * camera.position.z) / H;

  let burst = 0, spin = 0, last = performance.now(), gT = -3, gNext = 2.5, raf = 0;
  const born = performance.now();
  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (!model) return;
    // every anchor's centre on screen, top to bottom; the coin sits on the path between the two around the middle
    const pts: { y: number; x: number; r: number; o: Record<string, number> }[] = [];
    for (const el of anchors()) {
      const r = el.getBoundingClientRect(); if (!r.width) continue;
      pts.push({ y: r.top + r.height / 2, x: r.left + r.width / 2, r: r.width / 2, o: JSON.parse(el.dataset.coin || "{}") });
    }
    if (!pts.length) return;
    pts.sort((a, b) => a.y - b.y);
    const mid = H * 0.5;
    let a = pts[0], b = pts[0], f = 0;
    if (mid >= pts[pts.length - 1].y) a = b = pts[pts.length - 1];
    else if (mid > pts[0].y) {
      for (let i = 0; i < pts.length - 1; i++) if (mid >= pts[i].y && mid < pts[i + 1].y) { a = pts[i]; b = pts[i + 1]; f = (mid - a.y) / (b.y - a.y); break; }
    }
    const e = f * f * (3 - 2 * f), mix = (p: number, q: number) => p + (q - p) * e;
    // a little smaller while it travels, so it passes under the copy between anchors
    const tx = mix(a.x, b.x), ty = mix(a.y, b.y), tr = mix(a.r, b.r) * (1 - 0.32 * Math.sin(Math.PI * f)), u = upp();
    // light easing: the target already moves with the scroll, this only takes the edge off
    const k = reduce ? 1 : 1 - Math.pow(0.00002, dt);
    cur.x += ((tx - W / 2) * u - cur.x) * k;
    cur.y += (-(ty - H / 2) * u - cur.y) * k;
    cur.r += (tr * u * 0.92 - cur.r) * k;
    const pose = (key: string, d: number) => mix(a.o[key] ?? d, b.o[key] ?? d);
    cur.spin += (pose("spin", 0) - cur.spin) * k; cur.tilt += (pose("tilt", -24) - cur.tilt) * k; cur.roll += (pose("roll", 0) - cur.roll) * k;
    const ks = reduce ? 1 : 1 - Math.pow(0.003, dt);
    cur.heat += (burst * 0.9 - cur.heat) * ks * 0.5; burst = Math.max(0, burst - dt * 0.25);
    const intro = reduce ? 1 : 1 - Math.pow(1 - Math.min(1, (now - born) / 2400), 3);
    const boost = reduce ? 0 : 380 * Math.pow(1 - intro, 2) + 700 * burst;
    if (boost > 1) spin += dt * boost; else spin += (Math.round(spin / 360) * 360 - spin) * ks * 0.5;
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
