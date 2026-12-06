// 全部 WGSL 着色器源码集中管理：计算粒子物理 + 顶点/片元渲染
// 目标：20 万水滴粒子 GPU 端全流程，CPU 零逐粒子开销

export const MAX_PROJECTORS = 4;
export const MAX_LIGHTS = 16;
export const MAX_FOUNTAINS = 32;

// ---------- 通用结构 ----------
const COMMON = /* wgsl */ `
struct FrameUniforms {
  viewProj : mat4x4<f32>,
  eye : vec3<f32>,
  time : f32,
  dt : f32,
  windSpeed : f32,
  windDir : f32,
  beatPulse : f32,
  activeFountains : f32,
};

struct DeviceUniform {
  pos : vec3<f32>,       // 湖面位置 (x, 0, z)
  heading : f32,
  maxHeight : f32,
  swayAmplitude : f32,
  swayRate : f32,
  width : f32,
  kind : f32,            // 0 straight / 1 sway / 2 mist / 3 screen
  flow : f32,            // 轨道参数 0..1
  heightParam : f32,     // 轨道参数（米）
  swayAngle : f32,       // 轨道参数（弧度）
  _pad : vec2<f32>,
};

struct ProjectorUniform {
  eye : vec3<f32>,
  _e0 : f32,
  basisRight : vec3<f32>,
  _e1 : f32,
  basisUp : vec3<f32>,
  _e2 : f32,
  forward : vec3<f32>,
  halfW : f32,
  halfH : f32,
  brightness : f32,
  textureIndex : f32,
  enabled : f32,
};

struct LightUniform {
  pos : vec3<f32>,
  pan : f32,
  tilt : f32,
  color : vec3<f32>,
  intensity : f32,
  kind : f32,            // 0 movingHead / 1 laser
  power : f32,
  _pad : f32,
};

struct Camera {
  right : vec3<f32>,
  up : vec3<f32>,
};

fn hash32(n: u32) -> f32 {
  var x = n;
  x = (x ^ 2747636419u) * 2654435769u;
  x = (x ^ (x >> 16)) * 2246822519u;
  x = x ^ (x >> 13);
  return f32(x) / 4294967295.0;
}

// 与 TS 端 wind.ts 同一破碎公式
fn shatterFactor(windSpeed: f32, windDir: f32, screenHeading: f32) -> f32 {
  let d = windDir - screenHeading;
  let cross = abs(windSpeed * sin(d));
  let tail = windSpeed * cos(d);
  return clamp(cross / 9.0 + max(0.0, tail) / 30.0, 0.0, 1.0);
}
`;

// ---------- 粒子计算管线 ----------
// 粒子布局（4 个 vec4 = 16 float）：
//   base+0 pos.xyz,_  / base+1 vel.xyz,_ / base+2 age,life,fountainIdx,_ / base+3 size,_,_,_
export const PARTICLE_VEC4 = 4;
export const PARTICLE_FLOATS = PARTICLE_VEC4 * 4;

export const SIM_WGSL = /* wgsl */ `
${COMMON}

@group(0) @binding(0) var<uniform> frame : FrameUniforms;
@group(0) @binding(1) var<storage, read> devices : array<DeviceUniform, ${MAX_FOUNTAINS}>;
// 扁平存储：每粒子 4 个连续 vec4（pos / vel / life / size），总 vec4 数 = 粒子数 × 4
@group(0) @binding(2) var<storage, read_write> particles : array<vec4<f32>>;

fn spawn(base: u32, dIdx: u32, d: DeviceUniform, r1: f32, r2: f32, r3: f32) {
  let h = max(2.0, d.heightParam);
  var pos = vec3<f32>(0.0, 0.2, 0.0);
  var vel = vec3<f32>(0.0, 0.0, 0.0);
  var life = 2.0;
  var size = 0.14;

  if (d.kind < 1.5) {
    // 直流 / 摇摆：喷柱 + 抛物线回落
    let ang = d.swayAngle;
    let dir = vec3<f32>(sin(ang), 0.0, cos(ang));
    let spread = (r1 - 0.5) * 0.12;
    pos = d.pos + vec3<f32>(0.0, 0.1, 0.0) + vec3<f32>((r2 - 0.5) * 0.5, 0.0, (r3 - 0.5) * 0.5);
    let v = sqrt(2.0 * 9.81 * h) * (0.92 + r1 * 0.16);
    vel = vec3<f32>(dir.x * v * 0.25 + spread * v, v, dir.z * v * 0.25);
    life = 2.0 * v / 9.81;
    size = 0.12 + r2 * 0.08;
  } else if (d.kind < 2.5) {
    // 雾化：低速弥漫雾团
    let a = r1 * 6.2831853;
    let rr = sqrt(r2) * d.width * 0.5;
    pos = d.pos + vec3<f32>(cos(a) * rr, 0.15, sin(a) * rr);
    vel = vec3<f32>(cos(a) * 0.6, 1.2 + r3 * 0.8, sin(a) * 0.6);
    life = 3.2 + r2 * 1.5;
    size = 0.5 + r1 * 0.6;
  } else {
    // 水幕：拱形水帘，形成垂直幕布面（法向 = heading 方向）
    let nx = sin(d.heading);
    let nz = cos(d.heading);
    let tx = cos(d.heading);
    let tz = -sin(d.heading);
    let u = (r1 - 0.5) * d.width;
    let arch = sqrt(max(0.0, 1.0 - pow(u / max(0.1, d.width * 0.5), 2.0)));
    pos = d.pos + vec3<f32>(tx * u, 0.15, tz * u);
    let v = sqrt(2.0 * 9.81 * h) * (0.82 + 0.18 * arch);
    vel = vec3<f32>(nx * 0.4, v, nz * 0.4);
    life = 2.0 * v / 9.81;
    size = 0.1 + r2 * 0.06;
  }

  particles[base] = vec4<f32>(pos, 0.0);
  particles[base + 1u] = vec4<f32>(vel, 0.0);
  particles[base + 2u] = vec4<f32>(0.0, life, f32(dIdx), 0.0);
  particles[base + 3u] = vec4<f32>(size, 0.0, 0.0, 0.0);
}

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid : vec3<u32>) {
  let idx = gid.x;
  let total = arrayLength(&particles) / 4u;
  if (idx >= total) { return; }
  let base = idx * 4u;

  // 粒子稳定归属到某台喷泉：idx 对活跃设备数取模，设备槽位与 CPU 写入顺序一致
  let active = max(1u, u32(frame.activeFountains));
  let dIdx = idx % active;
  let d = devices[dIdx];

  var pos = particles[base].xyz;
  var vel = particles[base + 1u].xyz;
  var age = particles[base + 2u].x;
  let life = particles[base + 2u].y;

  // 关流：已存活粒子继续物理下落直至自然死亡，死亡后不再重生（沉到湖面下隐藏）
  if (d.flow < 0.02) {
    if (age < 0.0 || age >= life) {
      particles[base] = vec4<f32>(d.pos.x, -100.0, d.pos.z, 0.0);
      particles[base + 2u].x = life;
      return;
    }
  } else if (age < 0.0 || age >= life) {
    // 初始化（age < 0 表示未出生）
    let r1 = hash32(idx * 3u + 1u);
    let r2 = hash32(idx * 5u + 7u + u32(frame.time * 60.0));
    let r3 = hash32(idx * 7u + 13u);
    spawn(base, dIdx, d, r1, r2, r3);
    return;
  }

  let dt = frame.dt;
  age += dt;

  // 重力
  vel.y -= 9.81 * dt;

  // 风力：风矢量；雾/水幕粒子迎风面积大，受影响更强
  let wind = vec3<f32>(sin(frame.windDir), 0.0, cos(frame.windDir)) * frame.windSpeed;
  let drag = select(0.35, 1.1, d.kind > 1.5);
  vel += wind * drag * dt;
  vel *= 1.0 - 0.18 * dt * select(1.0, 2.2, d.kind > 1.5);

  pos += vel * dt;

  // 落回湖面即结束生命，下帧重生
  if (pos.y <= 0.05 && vel.y < 0.0) {
    age = life + 1.0;
  }

  particles[base] = vec4<f32>(pos, 0.0);
  particles[base + 1u] = vec4<f32>(vel, 0.0);
  particles[base + 2u].x = age;
}
`;

// ---------- 粒子渲染管线 ----------
export const PARTICLE_VIEW_WGSL = /* wgsl */ `
${COMMON}

@group(0) @binding(0) var<uniform> frame : FrameUniforms;
@group(0) @binding(1) var<storage, read> devices : array<DeviceUniform, ${MAX_FOUNTAINS}>;
@group(0) @binding(2) var<storage, read> particles : array<vec4<f32>>;
@group(0) @binding(3) var<uniform> cam : Camera;
@group(0) @binding(4) var projTex : texture_2d_array<f32>;
@group(0) @binding(5) var projSamp : sampler;
@group(0) @binding(6) var<storage, read> projectors : array<ProjectorUniform, ${MAX_PROJECTORS}>;
@group(0) @binding(7) var<storage, read> lights : array<LightUniform, ${MAX_LIGHTS}>;

struct VsOut {
  @builtin(position) clip : vec4<f32>,
  @location(0) color : vec4<f32>,
  @location(1) uv : vec2<f32>,
};

// 全实例共享的四角单位四边形（xy = 角偏移，zw = 粒子内 uv）
@vertex
fn vs(@location(0) corner : vec4<f32>, @builtin(instance_index) ii : u32) -> VsOut {
  var out : VsOut;
  let base = ii * 4u;
  let pos = particles[base].xyz;
  let age = particles[base + 2u].x;
  let life = particles[base + 2u].y;
  let size = particles[base + 3u].x;
  let dIdx = u32(clamp(round(particles[base + 2u].z), 0.0, f32(${MAX_FOUNTAINS}u - 1u)));
  let d = devices[dIdx];

  var world = pos;
  var projColor = vec3<f32>(0.0);
  var projAlpha = 0.0;

  if (d.kind > 2.5) {
    // 水幕粒子：破碎抖动（与风速/横风分量成正比）
    let sf = shatterFactor(frame.windSpeed, frame.windDir, d.heading);
    let jitterAmt = sf * (0.35 + size * 2.0);
    let jx = (hash32(ii + u32(frame.time * 90.0)) - 0.5) * jitterAmt;
    let jy = (hash32(ii * 3u + u32(frame.time * 70.0)) - 0.5) * jitterAmt * 0.7;
    let jz = (hash32(ii * 7u + u32(frame.time * 50.0)) - 0.5) * jitterAmt;
    world += vec3<f32>(jx, jy, jz);

    // 投影采样：对每台投影机反投影像面坐标
    for (var k = 0; k < ${MAX_PROJECTORS}; k = k + 1) {
      let pu = projectors[k];
      if (pu.enabled < 0.5) { continue; }
      let rel = world - pu.eye;
      let cx = dot(rel, pu.basisRight);
      let cy = dot(rel, pu.basisUp);
      let fz = dot(rel, pu.forward);
      if (fz <= 1.0) { continue; }
      let u = cx / (pu.halfW * (fz / 30.0)) * 0.5 + 0.5;
      let v = cy / (pu.halfH * (fz / 30.0)) * 0.5 + 0.5;
      if (u < 0.0 || u > 1.0 || v < 0.0 || v > 1.0) { continue; }
      // 破碎时采样位置被噪声撕裂（画面碎裂的直接体现）
      let tear = sf * 0.08;
      let su = clamp(u + (hash32(ii + u32(frame.time * 30.0)) - 0.5) * tear, 0.0, 1.0);
      let sv = clamp(v + (hash32(ii * 5u + u32(frame.time * 20.0)) - 0.5) * tear, 0.0, 1.0);
      let px = clamp(i32(su * 512.0), 0, 511);
      let py = clamp(i32(sv * 512.0), 0, 511);
      let tex = textureLoad(projTex, vec2<i32>(px, py), i32(pu.textureIndex), 0);
      // 散射：水滴只保留部分投影能量，破碎越高越散
      let scatter = (0.85 - sf * 0.55) * pu.brightness;
      projColor += tex.rgb * scatter;
      projAlpha += scatter * 0.8;
    }
  }

  // 灯光贡献：距离衰减 + 方向近似
  var lightColor = vec3<f32>(0.0);
  for (var k = 0; k < ${MAX_LIGHTS}; k = k + 1) {
    let lu = lights[k];
    if (lu.intensity < 0.02) { continue; }
    let toP = world - lu.pos;
    let dist2 = dot(toP, toP);
    let atten = lu.intensity * 18.0 / (dist2 + 6.0);
    lightColor += lu.color * atten * (0.5 + frame.beatPulse * 0.5);
  }

  // 相机空间广告牌
  let offset = (corner.xy * 2.0 - 1.0) * size;
  let camPos = world + cam.right * offset.x + cam.up * offset.y;
  out.clip = frame.viewProj * vec4<f32>(camPos, 1.0);
  out.uv = corner.zw;

  let ageFade = clamp((life - age) * 2.0, 0.0, 1.0) * clamp(age * 3.0, 0.0, 1.0);
  let waterTint = vec3<f32>(0.55, 0.75, 0.95);
  var rgb = waterTint * 0.35 + projColor + lightColor;
  var alpha = ageFade * (0.25 + clamp(projAlpha, 0.0, 0.8));
  if (d.kind > 1.5 && d.kind < 2.5) {
    // 雾：更柔更淡
    alpha *= 0.35;
    rgb = mix(rgb, vec3<f32>(0.8, 0.88, 0.95), 0.5);
  }
  out.color = vec4<f32>(rgb, alpha);
  return out;
}

@fragment
fn fs(in : VsOut) -> @location(0) vec4<f32> {
  // 圆形软粒子
  let d = length(in.uv - vec2<f32>(0.5)) * 2.0;
  let soft = clamp(1.0 - d * d, 0.0, 1.0);
  return vec4<f32>(in.color.rgb, in.color.a * soft);
}
`;

// ---------- 场景：湖面 / 岸线 ----------
export const SCENE_HEAD = /* wgsl */ `
struct SceneUniforms { viewProj : mat4x4<f32>, time : f32, _pad : vec2<f32> };
@group(0) @binding(0) var<uniform> u : SceneUniforms;
struct VsOut { @builtin(position) clip : vec4<f32>, @location(0) local : vec3<f32>, @location(1) worldY : f32 };
@vertex
fn vs(@location(0) p : vec3<f32>) -> VsOut {
  var out : VsOut;
  out.local = p;
  out.worldY = p.y;
  out.clip = u.viewProj * vec4<f32>(p, 1.0);
  return out;
}
`;

export const LAKE_FRAG = /* wgsl */ `
@fragment
fn fs(in : VsOut) -> @location(0) vec4<f32> {
  let ripple = sin(in.local.x * 0.4 + u.time * 1.3) * 0.5 + sin(in.local.z * 0.3 - u.time * 0.9) * 0.5;
  let base = vec3<f32>(0.03, 0.09, 0.16);
  let glint = vec3<f32>(0.1, 0.22, 0.32) * (ripple * 0.5 + 0.5) * 0.35;
  return vec4<f32>(base + glint, 1.0);
}
`;

export const GROUND_FRAG = /* wgsl */ `
@fragment
fn fs(in : VsOut) -> @location(0) vec4<f32> {
  // 岸线陆地：深青灰，顶面略亮
  let top = smoothstep(-0.5, 0.5, in.worldY);
  return vec4<f32>(mix(vec3<f32>(0.08, 0.1, 0.09), vec3<f32>(0.13, 0.16, 0.13), top), 1.0);
}
`;

// ---------- 灯光光束（圆锥/线） ----------
export const BEAM_VERT = /* wgsl */ `
${COMMON}
@group(0) @binding(0) var<uniform> frame : FrameUniforms;
@group(0) @binding(1) var<storage, read> lights : array<LightUniform, ${MAX_LIGHTS}>;
struct VsOut { @builtin(position) clip : vec4<f32>, @location(0) color : vec3<f32>, @location(1) core : f32, @location(2) fade : f32 };

// 每实例 8 个顶点：沿光束方向的两条边（line-as-ribbon），从灯位打到 40m
@vertex
fn vs(@location(0) corner : vec2<f32>, @builtin(instance_index) ii : u32) -> VsOut {
  var out : VsOut;
  let l = lights[ii];
  let panR = l.pan * 0.0174533;
  let tiltR = l.tilt * 0.0174533;
  var dir = vec3<f32>(sin(panR) * cos(tiltR), sin(tiltR), cos(panR) * cos(tiltR));
  let len = select(45.0, 70.0, l.kind > 0.5);
  let start = l.pos;
  let end = l.pos + dir * len;
  // 用相机右向量做 ribbon 宽度
  let fwd = normalize(frame.eye - (start + end) * 0.5);
  let right = normalize(cross(vec3<f32>(0.0, 1.0, 0.0), fwd));
  let width = select(1.6, 0.35, l.kind > 0.5) * (0.4 + l.intensity);
  let a = mix(start, end, corner.x);
  let w = width * (0.3 + corner.x * 0.7) * corner.y;
  let world = a + right * w;
  out.clip = frame.viewProj * vec4<f32>(world, 1.0);
  out.color = l.color;
  out.core = 1.0 - abs(corner.y);
  out.fade = (1.0 - corner.x) * l.intensity;
  return out;
}
`;

export const BEAM_FRAG = /* wgsl */ `
@fragment
fn fs(in : VsOut) -> @location(0) vec4<f32> {
  let a = in.core * in.fade * 0.22;
  return vec4<f32>(in.color, a);
}
`;
