import React, { useEffect, useMemo, useRef } from 'react';
import { cn } from '@/lib/utils';

export type AgentState = null | 'thinking' | 'listening' | 'talking';

export interface OrbProps {
  colors?: [string, string];
  colorsRef?: React.RefObject<[string, string]>;
  resizeDebounce?: number;
  seed?: number;
  agentState?: AgentState;
  volumeMode?: 'auto' | 'manual';
  manualInput?: number;
  manualOutput?: number;
  getInputVolume?: () => number;
  getOutputVolume?: () => number;
  className?: string;
}

const VERTEX_SHADER = `
attribute vec2 aPosition;
varying vec2 vUv;
void main() {
  vUv = aPosition * 0.5 + 0.5;
  gl_Position = vec4(aPosition, 0.0, 1.0);
}
`;

// Domain-warped 2D simplex-noise fluid ring shader matching the spherical luminous Orb aesthetic.
const FRAGMENT_SHADER = `
precision mediump float;

uniform float uTime;
uniform float uAnimation;
uniform float uInverted;
uniform float uInputVolume;
uniform float uOutputVolume;
uniform float uOpacity;
uniform vec2 uOffsets[7];
uniform vec3 uColor1;
uniform vec3 uColor2;

varying vec2 vUv;

const float PI = 3.14159265358979323846;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x) { return mod289(((x * 34.0) + 1.0) * x); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }

float snoise(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289(i);
  vec4 p = permute(permute(permute(
    i.z + vec4(0.0, i1.z, i2.z, 1.0))
    + i.y + vec4(0.0, i1.y, i2.y, 1.0))
    + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}

float drawOval(vec2 polarUv, vec2 polarCenter, float a, float b, bool reverseGradient, float softness, out vec4 color) {
  vec2 p = polarUv - polarCenter;
  float oval = (p.x * p.x) / (a * a) + (p.y * p.y) / (b * b);
  float edge = smoothstep(1.0, 1.0 - softness, oval);
  if (edge > 0.0) {
    float gradient = reverseGradient ? (1.0 - (p.x / a + 1.0) * 0.5) : ((p.x / a + 1.0) * 0.5);
    gradient = mix(0.45, gradient, 0.14);
    color = vec4(vec3(gradient), 0.85 * edge);
    return edge;
  }
  color = vec4(0.0);
  return 0.0;
}

vec3 colorRamp(float grayscale, vec3 color1, vec3 color2, vec3 color3, vec3 color4) {
  if (grayscale < 0.33) {
    return mix(color1, color2, grayscale * 3.0);
  } else if (grayscale < 0.66) {
    return mix(color2, color3, (grayscale - 0.33) * 3.0);
  }
  return mix(color3, color4, (grayscale - 0.66) * 3.0);
}

void main() {
  vec2 uv = vUv * 2.0 - 1.0;
  float r = length(uv);
  float circleMask = smoothstep(1.0, 0.965, r);
  if (circleMask <= 0.001) {
    gl_FragColor = vec4(0.0);
    return;
  }

  float originalAngle = atan(uv.y, uv.x);
  bool reverseGradient = (originalAngle > 1.5 && originalAngle < 3.0);
  float angle = mod(originalAngle, PI);
  float normalizedAngle = angle / PI;

  vec2 polarUv = vec2(r, normalizedAngle);
  float time = uTime * 0.28 + uAnimation * 0.42;

  float n1 = snoise(vec3(uv * 1.45, uAnimation * 0.26));
  float n2 = snoise(vec3(uv * 2.35 + vec2(3.1, -1.7), time * 0.45));
  float energy = clamp(uInputVolume * 0.7 + uOutputVolume * 0.95, 0.0, 1.3);

  vec4 color = vec4(0.0);
  for (int i = 0; i < 7; i++) {
    float fi = float(i);
    float ringSpeed = 0.22 + fi * 0.05;
    float drift = sin(uAnimation * ringSpeed + uOffsets[i].x) * 0.14;
    float radius = 0.28 + mod(fi * 0.11 + drift + 0.05 * energy, 0.52);
    float angleCenter = mod(uOffsets[i].y * 0.5 + time * (0.08 + fi * 0.025) + n1 * 0.15, 1.0);

    float a = mix(0.24, 0.44, fract(fi * 0.37)) + energy * 0.09;
    float b = mix(0.32, 0.58, fract(fi * 0.61)) + energy * 0.08;

    vec4 ovalColor;
    drawOval(polarUv, vec2(radius, angleCenter), a, b, reverseGradient, 0.62, ovalColor);

    ovalColor.rgb *= mix(0.88, 1.15, n2 * 0.5 + 0.5);
    color.rgb = mix(color.rgb, ovalColor.rgb, ovalColor.a);
    color.a = max(color.a, ovalColor.a);
  }

  // Soft spherical glow & inner highlight
  float sphereShade = pow(clamp(1.0 - r * 0.55, 0.0, 1.0), 0.75);
  float rimGlow = smoothstep(0.55, 0.98, r) * (0.16 + 0.18 * energy);
  float lum = clamp(color.rgb.r * 0.85 + 0.18 + n1 * 0.08 + rimGlow, 0.0, 1.0);

  vec3 cDeep = uColor2 * mix(0.62, 0.82, uInverted);
  vec3 cMid = mix(uColor2, uColor1, 0.55);
  vec3 cBright = uColor1;
  vec3 cCore = mix(uColor1, vec3(1.0), 0.52);

  vec3 finalRgb = colorRamp(lum, cDeep, cMid, cBright, cCore);
  finalRgb = mix(finalRgb, cCore, rimGlow * 0.45);
  finalRgb *= mix(0.88, 1.05, sphereShade);

  // Subtle noise micro-grain to keep dark & light gradients silky
  float grain = (noise2(vUv * 180.0 + uTime) - 0.5) * 0.015;
  finalRgb = clamp(finalRgb + grain, 0.0, 1.0);

  gl_FragColor = vec4(finalRgb, circleMask * uOpacity);
}
`;

function hexToRgbNorm(hex: string): [number, number, number] {
  const clean = (hex || '#CADCFC').replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return [0.79, 0.86, 0.99];
  return [((num >> 16) & 255) / 255, ((num >> 8) & 255) / 255, (num & 255) / 255];
}

function seededRandom(seed: number): () => number {
  let s = Math.floor(seed) || 1000;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

function compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

export function Orb({
  colors = ['#CADCFC', '#A0B9D1'],
  colorsRef,
  seed = 1000,
  agentState = null,
  volumeMode = 'auto',
  manualInput = 0,
  manualOutput = 0,
  getInputVolume,
  getOutputVolume,
  className,
}: OrbProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const stateRef = useRef<AgentState>(agentState);
  stateRef.current = agentState;

  const volumeModeRef = useRef(volumeMode);
  volumeModeRef.current = volumeMode;

  const manualInputRef = useRef(manualInput);
  manualInputRef.current = manualInput;

  const manualOutputRef = useRef(manualOutput);
  manualOutputRef.current = manualOutput;

  const getInputRef = useRef(getInputVolume);
  getInputRef.current = getInputVolume;

  const getOutputRef = useRef(getOutputVolume);
  getOutputRef.current = getOutputVolume;

  const colorsTargetRef = useRef<[string, string]>(colors);
  colorsTargetRef.current = colorsRef?.current || colors;

  const offsets = useMemo(() => {
    const rand = seededRandom(seed);
    const arr: number[] = [];
    for (let i = 0; i < 7; i++) {
      arr.push(rand() * Math.PI * 2, rand() * Math.PI * 2);
    }
    return new Float32Array(arr);
  }, [seed]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let rafId = 0;
    let gl: WebGLRenderingContext | null = null;
    try {
      gl = canvas.getContext('webgl', {
        alpha: true,
        antialias: true,
        premultipliedAlpha: false,
      }) as WebGLRenderingContext | null;
    } catch {
      gl = null;
    }

    const updateSize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const w = Math.max(1, Math.floor(parent.clientWidth * dpr));
      const h = Math.max(1, Math.floor(parent.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      if (gl) {
        gl.viewport(0, 0, w, h);
      }
    };

    updateSize();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateSize) : null;
    if (ro && canvas.parentElement) {
      ro.observe(canvas.parentElement);
    }

    // Observe dark mode class changes instead of polling DOM 60 times/sec
    let isDarkCached = document.documentElement.classList.contains('dark');
    const themeObserver = typeof MutationObserver !== 'undefined'
      ? new MutationObserver(() => {
          isDarkCached = document.documentElement.classList.contains('dark');
        })
      : null;
    themeObserver?.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

    // Cache parsed RGB tuples so we don't allocate/regex-parse hex strings 60 times/sec
    let cachedHex1 = colorsTargetRef.current[0];
    let cachedHex2 = colorsTargetRef.current[1];
    let cachedRgb1 = hexToRgbNorm(cachedHex1);
    let cachedRgb2 = hexToRgbNorm(cachedHex2);

    let animTime = 0;
    let curSpeed = 0.15;
    let curIn = 0;
    let curOut = 0;
    let curOpacity = 0;
    const curColor1: [number, number, number] = [cachedRgb1[0], cachedRgb1[1], cachedRgb1[2]];
    const curColor2: [number, number, number] = [cachedRgb2[0], cachedRgb2[1], cachedRgb2[2]];
    let isPaused = document.hidden;

    // If WebGL context succeeds, render fluid shader; otherwise draw Canvas2D gradient sphere
    if (gl) {
      const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
      const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
      const program = vs && fs ? gl.createProgram() : null;
      if (program && vs && fs) {
        gl.attachShader(program, vs);
        gl.attachShader(program, fs);
        gl.linkProgram(program);

        if (gl.getProgramParameter(program, gl.LINK_STATUS)) {
          gl.useProgram(program);

          const quad = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);
          const buf = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, buf);
          gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);

          const posLoc = gl.getAttribLocation(program, 'aPosition');
          gl.enableVertexAttribArray(posLoc);
          gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

          const uTimeLoc = gl.getUniformLocation(program, 'uTime');
          const uAnimLoc = gl.getUniformLocation(program, 'uAnimation');
          const uInvLoc = gl.getUniformLocation(program, 'uInverted');
          const uInLoc = gl.getUniformLocation(program, 'uInputVolume');
          const uOutLoc = gl.getUniformLocation(program, 'uOutputVolume');
          const uOpLoc = gl.getUniformLocation(program, 'uOpacity');
          const uOffLoc = gl.getUniformLocation(program, 'uOffsets');
          const uC1Loc = gl.getUniformLocation(program, 'uColor1');
          const uC2Loc = gl.getUniformLocation(program, 'uColor2');

          gl.uniform2fv(uOffLoc, offsets);
          gl.enable(gl.BLEND);
          gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

          let lastTs = performance.now();
          const render = (now: number) => {
            if (isPaused) {
              rafId = 0;
              return;
            }
            const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
            lastTs = now;
            const elapsed = now / 1000;

            const activeState = stateRef.current;
            let targetIn = 0;
            let targetOut = 0;
            let targetSpeed = 0.14;

            if (volumeModeRef.current === 'manual') {
              targetIn = Math.max(0, Math.min(1, manualInputRef.current));
              targetOut = Math.max(0, Math.min(1, manualOutputRef.current));
            } else if (getInputRef.current || getOutputRef.current) {
              targetIn = Math.max(0, Math.min(1, getInputRef.current?.() ?? 0));
              targetOut = Math.max(0, Math.min(1, getOutputRef.current?.() ?? 0));
            } else if (activeState === 'listening') {
              targetIn = 0.42 + 0.18 * Math.sin(elapsed * 3.1);
              targetOut = 0.3;
            } else if (activeState === 'talking') {
              targetIn = 0.35;
              targetOut = 0.68 + 0.24 * Math.sin(elapsed * 6.5) * Math.cos(elapsed * 3.7);
            } else if (activeState === 'thinking') {
              targetIn = 0.32 + 0.12 * Math.sin(elapsed * 4.5);
              targetOut = 0.36;
            } else {
              targetIn = 0.08;
              targetOut = 0.12;
            }

            if (activeState === 'talking') targetSpeed = 0.85;
            else if (activeState === 'thinking') targetSpeed = 0.62;
            else if (activeState === 'listening') targetSpeed = 0.48;

            const lerp = Math.min(1, dt * 6);
            curIn += (targetIn - curIn) * lerp;
            curOut += (targetOut - curOut) * lerp;
            curSpeed += (targetSpeed - curSpeed) * (dt * 4);
            curOpacity += (1 - curOpacity) * Math.min(1, dt * 5);
            animTime += dt * (curSpeed + curIn * 0.45 + curOut * 0.65);

            const targetCols = colorsRef?.current || colorsTargetRef.current;
            if (targetCols[0] !== cachedHex1) {
              cachedHex1 = targetCols[0];
              cachedRgb1 = hexToRgbNorm(cachedHex1);
            }
            if (targetCols[1] !== cachedHex2) {
              cachedHex2 = targetCols[1];
              cachedRgb2 = hexToRgbNorm(cachedHex2);
            }
            for (let i = 0; i < 3; i++) {
              curColor1[i] += (cachedRgb1[i] - curColor1[i]) * (dt * 4);
              curColor2[i] += (cachedRgb2[i] - curColor2[i]) * (dt * 4);
            }

            gl!.clearColor(0, 0, 0, 0);
            gl!.clear(gl!.COLOR_BUFFER_BIT);

            gl!.uniform1f(uTimeLoc, elapsed);
            gl!.uniform1f(uAnimLoc, animTime);
            gl!.uniform1f(uInvLoc, isDarkCached ? 1.0 : 0.0);
            gl!.uniform1f(uInLoc, curIn);
            gl!.uniform1f(uOutLoc, curOut);
            gl!.uniform1f(uOpLoc, curOpacity);
            gl!.uniform3f(uC1Loc, curColor1[0], curColor1[1], curColor1[2]);
            gl!.uniform3f(uC2Loc, curColor2[0], curColor2[1], curColor2[2]);

            gl!.drawArrays(gl!.TRIANGLE_STRIP, 0, 4);
            rafId = requestAnimationFrame(render);
          };

          const onVisChange = () => {
            isPaused = document.hidden;
            if (!isPaused && !rafId) {
              lastTs = performance.now();
              rafId = requestAnimationFrame(render);
            }
          };
          document.addEventListener('visibilitychange', onVisChange);

          if (!isPaused) rafId = requestAnimationFrame(render);
          return () => {
            document.removeEventListener('visibilitychange', onVisChange);
            cancelAnimationFrame(rafId);
            themeObserver?.disconnect();
            ro?.disconnect();
            if (buf) gl?.deleteBuffer(buf);
            gl?.deleteProgram(program);
            gl?.deleteShader(vs);
            gl?.deleteShader(fs);
          };
        }
      }
    }

    // Fallback Canvas2D luminous orb if WebGL is disabled/unavailable
    const ctx = canvas.getContext('2d');
    const onVisChange2d = () => {
      isPaused = document.hidden;
      if (!isPaused && ctx && !rafId) {
        rafId = requestAnimationFrame(render2d);
      }
    };
    let lastTs2d = performance.now();
    const render2d = (now: number) => {
      if (!ctx || isPaused) {
        rafId = 0;
        return;
      }
      const dt = Math.min(0.05, (now - lastTs2d) / 1000);
      lastTs2d = now;
      animTime += dt * (stateRef.current === 'talking' ? 2.4 : stateRef.current === 'listening' ? 1.5 : 0.6);

      const w = canvas.width;
      const h = canvas.height;
      const cx = w / 2 + Math.sin(animTime * 1.1) * (w * 0.08);
      const cy = h / 2 + Math.cos(animTime * 0.9) * (h * 0.08);
      const radius = Math.max(w, h) * 0.55;
      const targetCols = colorsRef?.current || colorsTargetRef.current;

      ctx.clearRect(0, 0, w, h);
      const grad = ctx.createRadialGradient(cx, cy, radius * 0.08, w / 2, h / 2, radius);
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(0.35, targetCols[0]);
      grad.addColorStop(0.85, targetCols[1]);
      grad.addColorStop(1, targetCols[1]);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(w / 2, h / 2, Math.min(w, h) / 2, 0, Math.PI * 2);
      ctx.fill();
      rafId = requestAnimationFrame(render2d);
    };
    if (ctx) {
      document.addEventListener('visibilitychange', onVisChange2d);
      if (!isPaused) rafId = requestAnimationFrame(render2d);
    }

    return () => {
      document.removeEventListener('visibilitychange', onVisChange2d);
      cancelAnimationFrame(rafId);
      themeObserver?.disconnect();
      ro?.disconnect();
    };
  }, [colorsRef, offsets]);

  return (
    <div className={cn('relative h-full w-full', className)}>
      <canvas ref={canvasRef} className="block h-full w-full" />
    </div>
  );
}
