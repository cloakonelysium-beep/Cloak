/**
 * Real-looking flames (a fire shader) behind the burn panel. A low fire burns while the section is on screen; flare(1)
 * raises it after a burn, flare(0) lets it settle back. Nothing is drawn while the section is off screen.
 */
const FS = `precision highp float;uniform vec2 r;uniform float t,k;
float h(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float v=0.,a=.5;for(int i=0;i<5;i++){v+=a*n(p);p*=2.02;a*=.5;}return v;}
float flame(vec2 uv,float cols,float off,float H,float seed){
  float yy=uv.y/H*.42;
  vec2 q=vec2(uv.x*cols+off, yy*2.-.33);
  float id=floor(q.x); q.x=fract(q.x)-.5;
  float sp=1.3+.8*h(vec2(id,seed));
  float st=1.6+.8*h(vec2(id,seed+1.));
  float nn=fbm(st*1.35*q-vec2(id*3.1,t*sp*1.7))*.8+fbm(st*3.4*q-vec2(id,t*sp*2.6))*.28;
  float c=max(0.,1.-16.*pow(max(0.,length(q*vec2(1.15+q.y*2.2,.75))-nn*max(0.,q.y+.25)),1.2));
  float c1=nn*c*(1.25-smoothstep(.05,.62,yy)*1.25);
  return clamp(c1,0.,1.);
}
void main(){
  vec2 uv=gl_FragCoord.xy/r; float ar=r.x/r.y;
  float H=.22+.6*k;
  float cols=max(4.,floor(ar*3.4));
  float c1=max(max(flame(uv,cols,0.,H,1.), flame(uv,cols,.5,H*.8,7.)*.9), flame(uv,cols*.7,.27,H*.62,13.)*.8);
  float bed=smoothstep(.12,0.,uv.y)*smoothstep(.3,.75,fbm(vec2(uv.x*18.,t*.7)))*.95;
  c1=max(c1,bed*(.45+.55*k));
  float glow=smoothstep(.7*H,0.,uv.y)*(.08+.16*k);
  c1=max(c1,glow*(.7+.3*fbm(vec2(uv.x*3.,t*.4))));
  vec3 col=vec3(1.5*c1,1.5*c1*c1*c1,c1*c1*c1*c1*c1*c1);
  float edge=smoothstep(0.,.1,uv.x)*smoothstep(1.,.9,uv.x)*smoothstep(1.,.72,uv.y)*smoothstep(.04,.16,uv.y);
  gl_FragColor=vec4(col*edge*(.42+1.05*k),clamp(c1*(.75+.8*k),0.,1.)*edge);
}`;
const VS = "attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}";

export function startFlames(canvas: HTMLCanvasElement): { flare: (v: number) => void; stop: () => void } {
  const gl = canvas.getContext("webgl", { premultipliedAlpha: false, alpha: true });
  if (!gl) return { flare: () => {}, stop: () => {} };
  const sh = (t: number, s: string) => { const o = gl.createShader(t)!; gl.shaderSource(o, s); gl.compileShader(o); return o; };
  const pr = gl.createProgram()!;
  gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr); gl.useProgram(pr);
  const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(pr, "p"); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const uR = gl.getUniformLocation(pr, "r"), uT = gl.getUniformLocation(pr, "t"), uK = gl.getUniformLocation(pr, "k");
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const IDLE = 0.1;
  let level = 0, to = IDLE, clock = 0, prev = performance.now(), raf = 0, drawing = false, seen = false;
  const draw = (now: number) => {
    if (!seen) { drawing = false; return; }
    raf = requestAnimationFrame(draw);
    level += (to - level) * (to > level ? 0.08 : 0.015);
    // the flames run faster as they rise: a calm flicker at rest, a roar during a burn
    clock += (Math.min(0.05, (now - prev) / 1000)) * (1 + 1.6 * level); prev = now;
    const dpr = Math.min(1.5, devicePixelRatio), w = (canvas.clientWidth * dpr * 0.6) | 0, h = (canvas.clientHeight * dpr * 0.6) | 0;
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; gl.viewport(0, 0, w, h); }
    gl.uniform2f(uR, w, h); gl.uniform1f(uT, reduce ? 0 : clock); gl.uniform1f(uK, level);
    canvas.style.opacity = String(Math.min(1, 0.6 + level * 0.5));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };
  const run = () => { if (!drawing) { drawing = true; prev = performance.now(); raf = requestAnimationFrame(draw); } };
  const io = new IntersectionObserver(([e]) => { seen = e.isIntersecting; if (seen) run(); }, { rootMargin: "100px" });
  io.observe(canvas);
  return {
    flare: (v: number) => { to = Math.max(IDLE, v); if (seen) run(); },
    stop: () => { io.disconnect(); cancelAnimationFrame(raf); },
  };
}
