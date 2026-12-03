/**
 * Real-looking flames (a fire shader) behind the burn section. They only show during a burn: flare(1) raises them,
 * flare(0) lets them die down, and nothing is drawn while they're out.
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
  float H=.5+.6*k;
  float cols=max(2.,floor(ar*1.6));
  float c1=max(flame(uv,cols,0.,H,1.), flame(uv,cols,.5,H*.82,7.)*.9);
  float bed=smoothstep(.1,0.,uv.y)*smoothstep(.35,.75,fbm(vec2(uv.x*14.,t*.7)))*.9;
  c1=max(c1,bed*(.5+.5*k));
  float glow=smoothstep(.6*H,0.,uv.y)*.13*(.5+.5*k);
  c1=max(c1,glow*(.7+.3*fbm(vec2(uv.x*3.,t*.4))));
  vec3 col=vec3(1.5*c1,1.5*c1*c1*c1,c1*c1*c1*c1*c1*c1);
  float edge=smoothstep(0.,.1,uv.x)*smoothstep(1.,.9,uv.x);
  gl_FragColor=vec4(col*edge*(.85+.35*k),clamp(c1*1.3,0.,1.)*edge);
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
  let level = 0, to = 0, raf = 0, drawing = false;
  const t0 = performance.now();
  const draw = (now: number) => {
    level += (to - level) * 0.035;
    if (to === 0 && level < 0.01) { level = 0; drawing = false; gl.clear(gl.COLOR_BUFFER_BIT); canvas.style.opacity = "0"; return; }
    raf = requestAnimationFrame(draw);
    const dpr = Math.min(1.5, devicePixelRatio), w = (canvas.clientWidth * dpr * 0.6) | 0, h = (canvas.clientHeight * dpr * 0.6) | 0;
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; gl.viewport(0, 0, w, h); }
    gl.uniform2f(uR, w, h); gl.uniform1f(uT, reduce ? 0 : (now - t0) / 1000); gl.uniform1f(uK, level);
    canvas.style.opacity = String(Math.min(1, level * 2.2));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };
  return {
    flare: (v: number) => { to = v; if (!drawing && v > 0) { drawing = true; raf = requestAnimationFrame(draw); } },
    stop: () => cancelAnimationFrame(raf),
  };
}
