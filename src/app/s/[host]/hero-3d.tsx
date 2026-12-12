"use client";
import { useEffect, useRef, useState } from "react";

/**
 * A generative 3D form for the store's home page: a ray-marched shape whose proportions, surface
 * ripples, twist and tilt come from a hash of the store name, lit in the store's brand colours.
 * Plain WebGL with one full-screen triangle and no library (a few KB). It starts after the page is
 * idle, draws only while on screen, caps the pixel ratio, and stays still for reduced motion.
 * Before it starts (or without WebGL) a static generative SVG of the same seed is shown.
 */
export function Hero3D({ seed, primary, accent }: { seed: string; primary: string; accent: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [live, setLive] = useState(false);
  const p = params(seed);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    let stop = () => {};
    const start = () => {
      const r = startScene(el, p, hexToRgb(primary), hexToRgb(accent), () => setLive(true));
      if (r) stop = r;
    };
    const idle = "requestIdleCallback" in window ? requestIdleCallback(start, { timeout: 1500 }) : setTimeout(start, 300);
    return () => {
      if ("cancelIdleCallback" in window) cancelIdleCallback(idle as number);
      else clearTimeout(idle as ReturnType<typeof setTimeout>);
      stop();
    };
    // p is derived from seed only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seed, primary, accent]);

  return (
    <div aria-hidden className="absolute inset-0">
      <svg viewBox="0 0 200 200" preserveAspectRatio="xMidYMid slice" className={`absolute inset-0 size-full transition-opacity duration-700 ${live ? "opacity-0" : "opacity-100"}`}>
        <defs>
          <radialGradient id="h3d-g" cx="38%" cy="32%" r="75%">
            <stop offset="0" stopColor={accent} stopOpacity="0.9" />
            <stop offset="0.45" stopColor={primary} stopOpacity="0.85" />
            <stop offset="1" stopColor={primary} />
          </radialGradient>
        </defs>
        <path d={blobPath(p)} fill="url(#h3d-g)" />
      </svg>
      <canvas ref={canvas} className={`absolute inset-0 size-full transition-opacity duration-700 ${live ? "opacity-100" : "opacity-0"}`} />
    </div>
  );
}

type Params = { freq: [number, number, number]; amp: number; twist: number; ring: number; tilt: number; speed: number };

/** FNV-1a → a small deterministic PRNG, so the same store always gets the same form. */
function params(seed: string): Params {
  let h = 2166136261;
  for (const ch of seed) h = Math.imul(h ^ ch.codePointAt(0)!, 16777619);
  const rnd = () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
  return {
    freq: [2 + rnd() * 3, 2 + rnd() * 3, 2 + rnd() * 3],
    amp: 0.07 + rnd() * 0.08,
    twist: 0.4 + rnd() * 1.2,
    ring: rnd(), // 0 → pebble, 1 → ring
    tilt: rnd() * 3.14,
    speed: 0.18 + rnd() * 0.14,
  };
}

function blobPath(p: Params) {
  const pts = Array.from({ length: 48 }, (_, i) => {
    const a = (i / 48) * Math.PI * 2;
    const r = 62 * (1 + p.amp * Math.sin(a * Math.round(p.freq[0]) + p.tilt) + p.amp * 0.6 * Math.cos(a * Math.round(p.freq[1])));
    return [100 + r * Math.cos(a), 100 + r * Math.sin(a)] as const;
  });
  return `M${pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join("L")}Z`;
}

function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex.trim());
  if (!m) return [0.06, 0.46, 0.43];
  const c = (i: number) => parseInt(m[i] ?? "0", 16) / 255;
  return [c(1), c(2), c(3)];
}

const VERT = `attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}`;

const FRAG = `precision mediump float;
uniform vec2 R;uniform float T;uniform vec3 C1,C2,F;uniform vec4 S;
mat2 rot(float a){float c=cos(a),s=sin(a);return mat2(c,-s,s,c);}
float map(vec3 p){
  p.xz*=rot(T*S.w);p.xy*=rot(S.z+T*S.w*.6);
  p.xz*=rot(p.y*S.y);
  float rip=sin(p.x*F.x+T)*sin(p.y*F.y+T*.8)*sin(p.z*F.z+T*.6)*S.x;
  float pebble=length(p*vec3(1.,.82,1.))-.92;
  vec2 q=vec2(length(p.xz)-.78,p.y);float ring=length(q)-.36;
  return mix(pebble,ring,S.z/6.283>.5?.85:.15)+rip;
}
vec3 nrm(vec3 p){vec2 e=vec2(.002,0.);return normalize(vec3(map(p+e.xyy)-map(p-e.xyy),map(p+e.yxy)-map(p-e.yxy),map(p+e.yyx)-map(p-e.yyx)));}
void main(){
  vec2 uv=(gl_FragCoord.xy*2.-R)/min(R.x,R.y);
  vec3 ro=vec3(0.,0.,2.7),rd=normalize(vec3(uv,-1.8));
  float t=0.;bool hit=false;
  for(int i=0;i<64;i++){float d=map(ro+rd*t);if(d<.0015){hit=true;break;}t+=d*.8;if(t>6.)break;}
  if(!hit){gl_FragColor=vec4(0.);return;}
  vec3 p=ro+rd*t,n=nrm(p),l=normalize(vec3(-.5,.8,.6));
  float dif=max(dot(n,l),0.),fre=pow(1.-max(dot(n,-rd),0.),3.);
  float spec=pow(max(dot(reflect(-l,n),-rd),0.),24.);
  vec3 base=mix(C1,C2,smoothstep(-.2,1.,n.y*.6+n.x*.4));
  vec3 col=base*(.38+.72*dif)+fre*mix(C2,vec3(1.),.5)*.55+spec*.35;
  gl_FragColor=vec4(col,1.);
}`;

function startScene(el: HTMLCanvasElement, p: Params, c1: number[], c2: number[], onFirstFrame: () => void) {
  const gl = el.getContext("webgl", { alpha: true, antialias: false, powerPreference: "low-power", premultipliedAlpha: false });
  if (!gl) return;
  const sh = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
  };
  const vs = sh(gl.VERTEX_SHADER, VERT);
  const fs = sh(gl.FRAGMENT_SHADER, FRAG);
  if (!vs || !fs) return;
  const prog = gl.createProgram()!;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const u = (n: string) => gl.getUniformLocation(prog, n);
  gl.uniform3fv(u("C1"), c1);
  gl.uniform3fv(u("C2"), c2);
  gl.uniform3fv(u("F"), p.freq);
  gl.uniform4f(u("S"), p.amp, p.twist, p.ring * 6.283, p.speed);
  const uR = u("R"), uT = u("T");

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = Math.round(el.clientWidth * dpr), h = Math.round(el.clientHeight * dpr);
    if (el.width !== w || el.height !== h) {
      el.width = w;
      el.height = h;
      gl.viewport(0, 0, w, h);
    }
    gl.uniform2f(uR, w, h);
  };
  const still = window.matchMedia("(prefers-reduced-motion: reduce)");
  let raf = 0, visible = true, first = true;
  const t0 = performance.now() - p.tilt * 1000;
  const frame = (now: number) => {
    resize();
    gl.uniform1f(uT, still.matches ? 1.2 : (now - t0) / 1000);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (first) {
      first = false;
      onFirstFrame();
    }
    raf = visible && !still.matches && !document.hidden ? requestAnimationFrame(frame) : 0;
  };
  const kick = () => {
    if (!raf && visible && !document.hidden) raf = requestAnimationFrame(frame);
  };
  const io = new IntersectionObserver((entries) => {
    visible = entries.some((e) => e.isIntersecting);
    kick();
  });
  io.observe(el);
  document.addEventListener("visibilitychange", kick);
  still.addEventListener("change", kick);
  window.addEventListener("resize", kick);
  kick();
  return () => {
    cancelAnimationFrame(raf);
    io.disconnect();
    document.removeEventListener("visibilitychange", kick);
    still.removeEventListener("change", kick);
    window.removeEventListener("resize", kick);
  };
}
