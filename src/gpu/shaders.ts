// ============================================================
// WGSL 着色器集合(全部手写):
//  bg        夜空背景(渐变+星)
//  static    场地/设备合并网格(顶点色 + 简易光照)
//  lake      湖面(程序波纹)
//  curtain   水幕网格: 投影机透视映射 + 风致扭曲/破碎
//  particle  20 万水滴实例广告牌(解析弹道/摇摆/雾化/幕落)
//  ribbon    激光/光束动态丝带(加色混合)
// ============================================================

export const GLOBAL_WGSL = /* wgsl */ `
struct Globals {
  viewProj: mat4x4<f32>,   // 0
  projVP: mat4x4<f32>,     // 64
  camPos: vec4<f32>,       // 128  xyz=眼点, w=time
  camRight: vec4<f32>,     // 144
  camUp: vec4<f32>,        // 160
  wind: vec4<f32>,         // 176  x=speed y=dirX z=dirZ w=breakup
  curtain: vec4<f32>,      // 192  x=centerX z? -> x=cx y=cz z=axisX w=axisZ
  curtain2: vec4<f32>,     // 208  x=width y=topY z=thickness w=beatPulse
  projParams: vec4<f32>,   // 224  x=brightness y=hue(rad) z=intensity w=zoom
  screen: vec4<f32>,       // 240  x=wPx y=hPx z=dpr w=particleCount
};
@group(0) @binding(0) var<uniform> g: Globals;

fn hash11(n: f32) -> f32 {
  return fract(sin(n * 127.1 + 311.7) * 43758.5453123);
}
fn hash21(p: vec2<f32>) -> f32 {
  return fract(sin(dot(p, vec2<f32>(127.1, 311.7))) * 43758.5453123);
}
fn vnoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = hash21(i);
  let b = hash21(i + vec2<f32>(1.0, 0.0));
  let c = hash21(i + vec2<f32>(0.0, 1.0));
  let d = hash21(i + vec2<f32>(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
fn fbm(p: vec2<f32>) -> f32 {
  var v = 0.0;
  var a = 0.5;
  var q = p;
  for (var i = 0; i < 4; i++) {
    v += a * vnoise(q);
    q = q * 2.03 + 11.7;
    a *= 0.5;
  }
  return v;
}
`;

export const BG_WGSL = /* wgsl */ `
${GLOBAL_WGSL}
struct BGVOut { @builtin(position) pos: vec4<f32>, @location(0) uv: vec2<f32> };
@vertex
fn vs(@builtin(vertex_index) vi: u32) -> BGVOut {
  var out: BGVOut;
  // 覆盖整个屏幕的大三角形: uv = (0,0) (2,0) (0,2)
  let uv = vec2<f32>(f32((vi << 1u) & 2u), f32(vi & 2u));
  out.pos = vec4<f32>(uv.x * 2.0 - 1.0, uv.y * 2.0 - 1.0, 0.999, 1.0);
  out.uv = uv;
  return out;
}
@fragment
fn fs(in: BGVOut) -> @location(0) vec4<f32> {
  let uv = in.uv;
  let t = g.camPos.w;
  let top = vec3<f32>(0.012, 0.020, 0.055);
  let mid = vec3<f32>(0.030, 0.055, 0.110);
  let hor = vec3<f32>(0.075, 0.085, 0.150);
  var col = mix(hor, mid, smoothstep(0.0, 0.55, uv.y));
  col = mix(col, top, smoothstep(0.45, 1.0, uv.y));
  // 星
  let grid = uv * vec2<f32>(g.screen.x / 6.0, g.screen.y / 6.0);
  let cell = floor(grid);
  let h = hash21(cell);
  if (h > 0.985) {
    let sp = fract(h * 91.7);
    let tw = 0.5 + 0.5 * sin(t * (1.0 + sp * 3.0) + h * 40.0);
    let d = length(fract(grid) - vec2<f32>(0.5));
    let star = smoothstep(0.18, 0.0, d) * tw;
    col += vec3<f32>(0.8, 0.88, 1.0) * star * 0.9;
  }
  // 月亮
  let moonPos = vec2<f32>(0.80, 0.84);
  let md = length((uv - moonPos) * vec2<f32>(g.screen.x / g.screen.y, 1.0));
  col += vec3<f32>(0.9, 0.92, 1.0) * smoothstep(0.055, 0.04, md) * 0.85;
  col += vec3<f32>(0.5, 0.6, 0.9) * smoothstep(0.20, 0.05, md) * 0.10;
  return vec4<f32>(col, 1.0);
}
`;

export const STATIC_WGSL = /* wgsl */ `
${GLOBAL_WGSL}
struct In {
  @location(0) pos: vec3<f32>,
  @location(1) nor: vec3<f32>,
  @location(2) col: vec3<f32>,
};
struct Out { @builtin(position) pos: vec4<f32>, @location(0) col: vec3<f32>, @location(1) n: vec3<f32>, @location(2) world: vec3<f32> };
@vertex
fn vs(in: In) -> Out {
  var out: Out;
  out.pos = g.viewProj * vec4<f32>(in.pos, 1.0);
  out.col = in.col;
  out.n = in.nor;
  out.world = in.pos;
  return out;
}
@fragment
fn fs(in: Out) -> @location(0) vec4<f32> {
  let L = normalize(vec3<f32>(-0.35, 0.8, 0.45));
  let diff = max(dot(normalize(in.n), L), 0.0);
  let amb = 0.42;
  var c = in.col * (amb + 0.75 * diff);
  // 设备指示灯的微弱自发光感(高亮色)
  let lum = max(max(in.col.r, in.col.g), in.col.b);
  c += in.col * smoothstep(0.75, 1.0, lum) * 0.35;
  // 距离雾
  let dist = length(in.world - g.camPos.xyz);
  let fog = smoothstep(60.0, 170.0, dist);
  c = mix(c, vec3<f32>(0.045, 0.06, 0.11), fog * 0.85);
  return vec4<f32>(c, 1.0);
}
`;

export const LAKE_WGSL = /* wgsl */ `
${GLOBAL_WGSL}
struct In { @location(0) pos: vec3<f32>, @location(1) uv: vec2<f32> };
struct Out { @builtin(position) pos: vec4<f32>, @location(0) uv: vec2<f32>, @location(1) world: vec3<f32> };
@vertex
fn vs(in: In) -> Out {
  var out: Out;
  out.pos = g.viewProj * vec4<f32>(in.pos, 1.0);
  out.uv = in.uv;
  out.world = in.pos;
  return out;
}
@fragment
fn fs(in: Out) -> @location(0) vec4<f32> {
  let t = g.camPos.w;
  let p = in.world.xz;
  let w1 = sin(p.x * 0.9 + t * 1.3) * 0.5 + sin(p.y * 1.7 - t * 1.1) * 0.5;
  let w2 = sin((p.x + p.y) * 2.3 + t * 2.0);
  let ripple = w1 * 0.5 + w2 * 0.25;
  var base = mix(vec3<f32>(0.012, 0.045, 0.085), vec3<f32>(0.03, 0.10, 0.17), 0.5 + ripple * 0.25);
  // 波光高光
  let spec = pow(max(0.0, sin(p.x * 3.1 + t * 2.2) * sin(p.y * 2.7 - t * 1.7)), 18.0);
  base += vec3<f32>(0.35, 0.55, 0.75) * spec * 0.5;
  // 反射水幕方向的微光
  let curtainGlow = smoothstep(26.0, 2.0, abs(p.y + 6.0)) * smoothstep(22.0, 8.0, abs(p.x));
  base += vec3<f32>(0.10, 0.22, 0.30) * curtainGlow * (0.6 + 0.4 * g.curtain2.w);
  let dist = length(in.world - g.camPos.xyz);
  let fog = smoothstep(70.0, 180.0, dist);
  base = mix(base, vec3<f32>(0.045, 0.06, 0.11), fog * 0.8);
  return vec4<f32>(base, 1.0);
}
`;

export const CURTAIN_WGSL = /* wgsl */ `
${GLOBAL_WGSL}
@group(0) @binding(2) var projTex: texture_2d<f32>;
@group(0) @binding(3) var projSamp: sampler;

struct In { @location(0) local: vec3<f32>, @location(1) uv: vec2<f32> };
struct Out {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) world: vec3<f32>,
  @location(2) projUV: vec2<f32>,
};

fn curtainWorld(local: vec3<f32>) -> vec3<f32> {
  let cx = g.curtain.x; let cz = g.curtain.y;
  let ax = g.curtain.z; let az = g.curtain.w;
  let width = g.curtain2.x; let topY = g.curtain2.y;
  let t = g.camPos.w;
  let brk = g.wind.w;
  let hf = clamp(local.y / topY, 0.0, 1.0);
  // 风致位移(越高越大) + 湍流
  let turb = fbm(vec2<f32>(local.x * 0.25 + t * 0.7, local.y * 0.35 - t * 0.5)) - 0.5;
  let windAmp = (0.25 + brk * 2.6) * hf * hf;
  let dx = g.wind.x * g.wind.y * 0.05 * hf + g.wind.y * turb * windAmp * 1.4;
  let dz = g.wind.x * g.wind.z * 0.05 * hf + g.wind.z * turb * windAmp * 1.4;
  let yy = local.y + sin(local.x * 1.3 + t * 2.2) * 0.05 * hf;
  return vec3<f32>(cx + ax * local.x + dx, yy, cz + az * local.x + dz);
}

@vertex
fn vs(in: In) -> Out {
  var out: Out;
  let world = curtainWorld(in.local);
  out.pos = g.viewProj * vec4<f32>(world, 1.0);
  out.uv = in.uv;
  out.world = world;
  let cp = g.projVP * vec4<f32>(world, 1.0);
  out.projUV = cp.xy / max(cp.w, 0.0001) * 0.5 + 0.5;
  return out;
}

@fragment
fn fs(in: Out) -> @location(0) vec4<f32> {
  let t = g.camPos.w;
  let brk = g.wind.w;
  let u = in.uv.x; let v = in.uv.y;
  // 风向驱动的 UV 扭曲 + 条带撕裂
  let n = fbm(in.world.xz * 0.22 + vec2<f32>(t * 0.55, -t * 0.35) + in.projUV * 2.5);
  let distort = (n - 0.5) * (0.012 + brk * 0.10);
  var puv = in.projUV + vec2<f32>(g.wind.y, g.wind.z) * distort;
  // 水平条带错位(破碎时画面"碎成条")
  let stripId = floor(v * (24.0 + brk * 60.0));
  let stripRand = hash11(stripId * 3.7 + floor(t * 6.0) * 0.13);
  puv.x += (stripRand - 0.5) * brk * 0.10 * smoothstep(0.2, 1.0, v);
  puv.y += sin(u * 40.0 + t * 3.0) * brk * 0.006;

  let outside = puv.x < 0.0 || puv.x > 1.0 || puv.y < 0.0 || puv.y > 1.0;
  var img = textureSample(projTex, projSamp, clamp(puv, vec2<f32>(0.001), vec2<f32>(0.999))).rgb;
  if (outside) { img = vec3<f32>(0.02, 0.05, 0.09); }
  img *= g.projParams.x * (0.92 + g.curtain2.w * 0.18);
  img *= 1.0 + g.projParams.z * 0.08;

  // 水幕纵向水纹(柔和亮度调制 + 高光)
  let streak = pow(0.5 + 0.5 * sin(u * 230.0 + sin(v * 18.0 + t * 1.7) * 2.5 + t * 2.4), 7.0);
  let fine = pow(0.5 + 0.5 * sin(u * 520.0 - t * 3.1 + v * 30.0), 10.0);
  let waterMod = 0.80 + streak * 0.30 + fine * 0.12;
  img *= waterMod;
  img += vec3<f32>(0.45, 0.68, 0.95) * streak * 0.10;

  // 破碎孔洞(随风速增大) -> 屏幕遮罩
  let holeN = fbm(vec2<f32>(u * 16.0 + t * 0.7, v * 9.0 - t * 0.4));
  let thresh = 0.93 - brk * 0.52;
  let hole = smoothstep(thresh - 0.06, thresh + 0.02, holeN);
  let screenMask = 1.0 - hole;
  // 边缘柔化
  let edge = smoothstep(0.0, 0.05, u) * smoothstep(1.0, 0.95, u)
           * smoothstep(0.0, 0.04, v) * smoothstep(1.0, 0.9, v);
  // 加色发光: 投影光落在水幕上, alpha 同时作为发光强度
  let alpha = clamp(edge * screenMask * (0.50 + streak * 0.45) * (1.0 - brk * 0.15), 0.0, 1.0);
  // 破碎块边缘散射亮边
  img += vec3<f32>(0.6, 0.8, 1.0) * hole * brk * 0.30;
  if (alpha < 0.01) { discard; }
  return vec4<f32>(img * 1.12, alpha);
}
`;

export const PARTICLE_WGSL = /* wgsl */ `
${GLOBAL_WGSL}
struct Emitter {
  p: vec4<f32>,    // xyz 位置, w 类型(0直流 1摇摆 2雾化 3水幕)
  d: vec4<f32>,    // x yaw, y 当前最大高度, z reach/水平速度, w flow
  m: vec4<f32>,    // x swingAmp, y swingFreq, z phase, w active
  c: vec4<f32>,    // rgb 颜色, a heightScale
  x: vec4<f32>,    // x windFactor, y sizeScale, z 保留, w 保留
};
@group(0) @binding(1) var<storage, read> emitters: array<Emitter>;
@group(0) @binding(2) var projTex: texture_2d<f32>;
@group(0) @binding(3) var projSamp: sampler;

struct VIn {
  @location(0) corner: vec2<f32>,
  @location(1) data: vec4<f32>, // x=emitterIndex, yz w=随机种子
};
struct VOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) color: vec3<f32>,
  @location(2) alpha: f32,
  @location(3) projUV: vec2<f32>,
  @location(4) useProj: f32,
};

const G: f32 = 9.81;

fn dropletPosition(E: Emitter, r: vec3<f32>, time: f32) -> vec3<f32> {
  let typ = E.p.w;
  let windSpd = g.wind.x;
  let windDir = vec2<f32>(g.wind.y, g.wind.z);
  var pos = E.p.xyz;
  if (typ < 0.5) {
    // 直流: 弹道水柱
    let H = max(E.d.y, 0.15);
    let vUp = sqrt(2.0 * G * H);
    let life = 2.0 * vUp / G;
    let cyc = fract(time / life + r.x);
    let age = cyc * life;
    let spread = 0.18 + H * 0.018;
    pos.y = E.p.y + vUp * age - 0.5 * G * age * age;
    pos.x += (r.y - 0.5) * spread * age;
    pos.z += (r.z - 0.5) * spread * age;
    pos.xz += windDir * windSpd * 0.018 * E.x.x * age * age;
    pos += vec3<f32>(sin(time * 2.3 + r.x * 40.0 + age * 5.0), 0.0, cos(time * 2.1 + r.y * 40.0)) * 0.07 * age;
  } else if (typ < 1.5) {
    // 摇摆: 偏航振荡 + 弹道
    let H = max(E.d.y, 0.15);
    let vUp = sqrt(2.0 * G * H);
    let life = 2.0 * vUp / G;
    let cyc = fract(time / life + r.x);
    let age = cyc * life;
    let yaw = E.d.x + sin(time * E.m.y * 6.2831 + E.m.z) * E.m.x;
    let hor = normalize(vec3<f32>(sin(yaw), 0.0, cos(yaw)));
    let vHor = E.d.z * 0.9;
    let vel = hor * vHor + vec3<f32>(0.0, vUp, 0.0);
    pos = E.p.xyz + vel * age + vec3<f32>(0.0, -0.5 * G * age * age, 0.0);
    pos.xz += windDir * windSpd * 0.02 * E.x.x * age * age;
    pos += vec3<f32>(sin(time * 3.0 + r.z * 30.0), 0.0, cos(time * 2.6 + r.y * 30.0)) * 0.1 * age;
  } else if (typ < 2.5) {
    // 雾化: 缓慢上升 + 强风漂移 + 长寿命
    let life = 3.2 + r.x * 3.0;
    let cyc = fract(time / life + r.y);
    let age = cyc * life;
    pos.y = E.p.y + (0.5 + r.z * 0.9) * age * 0.55;
    pos.x += (r.x - 0.5) * 1.2 * age;
    pos.z += (r.y - 0.5) * 1.2 * age;
    pos.xz += windDir * windSpd * 0.22 * E.x.x * age;
    pos += vec3<f32>(sin(time * 0.8 + r.x * 20.0), 0.0, cos(time * 0.7 + r.z * 20.0)) * 0.5 * age;
  } else {
    // 水幕: 顶管落下的薄片水滴
    let life = 2.1 + r.x * 0.5;
    let cyc = fract(time / life + r.y);
    let age = cyc * life;
    let fall = cyc * cyc;
    pos.y = E.p.y - fall * (E.p.y - 0.25);
    let along = (r.z - 0.5) * 3.0;
    let thick = (r.x - 0.5) * 0.55;
    let axis = vec2<f32>(g.curtain.z, g.curtain.w);
    let normal = vec2<f32>(-g.curtain.w, g.curtain.z);
    pos.x += axis.x * along + normal.x * thick;
    pos.z += axis.y * along + normal.y * thick;
    pos.xz += windDir * windSpd * 0.10 * E.x.x * age + vec2<f32>(sin(time * 2.0 + r.y * 30.0), cos(time * 1.7 + r.z * 30.0)) * 0.12;
  }
  return pos;
}

@vertex
fn vs(in: VIn) -> VOut {
  var out: VOut;
  let ei = u32(in.data.x + 0.5);
  let E = emitters[min(ei, arrayLength(&emitters) - 1u)];
  let r = vec3<f32>(in.data.y, in.data.z, in.data.w);
  let time = g.camPos.w;
  let world = dropletPosition(E, r, time);

  // 生命周期淡入淡出
  let typ = E.p.w;
  // WGSL 无三元运算符, 用 select 选择寿命
  var life = 2.3;
  life = select(life, 4.6, typ < 2.5);   // 雾化长寿命, 水幕 2.3
  life = select(life, 3.2, typ < 1.5);  // 直流/摇摆
  let cyc = fract(time / life + r.x);
  var fade = smoothstep(0.0, 0.08, cyc) * smoothstep(1.0, 0.82, cyc);
  if (typ > 1.5 && typ < 2.5) { fade = smoothstep(0.0, 0.15, cyc) * smoothstep(1.0, 0.7, cyc); }

  // 尺寸(世界米)
  var size = (0.05 + r.z * 0.08) * E.x.y;
  var alpha = 0.5 * E.m.w * fade;
  var useProj = 0.0;
  if (typ > 1.5 && typ < 2.5) { size = (0.4 + r.x * 0.6) * E.x.y; alpha = 0.055 * E.m.w * fade; }
  if (typ > 2.5) { size = (0.05 + r.y * 0.07) * E.x.y; alpha = 0.6 * E.m.w * fade; useProj = 1.0; }
  if (typ < 0.5) { alpha = 0.55 * E.m.w * fade; }
  if (typ >= 0.5 && typ < 1.5) { alpha = 0.5 * E.m.w * fade; }

  // 广告牌(面向相机)
  let c = in.corner - vec2<f32>(0.5);
  let bill = g.camRight.xyz * c.x * size + g.camUp.xyz * c.y * size;
  let wp = world + bill;
  out.pos = g.viewProj * vec4<f32>(wp, 1.0);
  out.uv = in.corner;
  out.color = E.c.rgb;
  out.alpha = clamp(alpha, 0.0, 0.9);
  let cp = g.projVP * vec4<f32>(world, 1.0);
  out.projUV = cp.xy / max(cp.w, 0.0001) * 0.5 + 0.5;
  out.useProj = useProj;
  return out;
}

@fragment
fn fs(in: VOut) -> @location(0) vec4<f32> {
  let d = length(in.uv - vec2<f32>(0.5)) * 2.0;
  let soft = smoothstep(1.0, 0.2, d);
  let core = smoothstep(0.55, 0.0, d);
  var col = in.color;
  // 投影采样必须在均匀控制流中(无条件调用), 再用 useProj 作为混合因子
  let brk = g.wind.w;
  let puv = in.projUV + vec2<f32>(g.wind.y, g.wind.z) * (vnoise(in.projUV * 24.0 + g.camPos.w) - 0.5) * (0.02 + brk * 0.12);
  let pc = textureSample(projTex, projSamp, clamp(puv, vec2<f32>(0.002), vec2<f32>(0.998))).rgb;
  col = mix(col, pc * g.projParams.x, in.useProj * 0.88);
  col += vec3<f32>(0.7, 0.85, 1.0) * core * 0.5;
  let a = soft * in.alpha;
  if (a < 0.004) { discard; }
  return vec4<f32>(col, a);
}
`;

export const RIBBON_WGSL = /* wgsl */ `
${GLOBAL_WGSL}
struct In {
  @location(0) pos: vec3<f32>,
  @location(1) col: vec4<f32>,
  @location(2) uv: vec2<f32>,
};
struct Out { @builtin(position) pos: vec4<f32>, @location(0) col: vec4<f32>, @location(1) uv: vec2<f32> };
@vertex
fn vs(in: In) -> Out {
  var out: Out;
  out.pos = g.viewProj * vec4<f32>(in.pos, 1.0);
  out.col = in.col;
  out.uv = in.uv;
  return out;
}
@fragment
fn fs(in: Out) -> @location(0) vec4<f32> {
  let edge = smoothstep(0.0, 0.5, in.uv.x) * smoothstep(1.0, 0.5, in.uv.x);
  let along = mix(1.0, 0.35, in.uv.y);
  let a = in.col.a * edge * along;
  return vec4<f32>(in.col.rgb * (0.8 + a * 1.6), a);
}
`;
