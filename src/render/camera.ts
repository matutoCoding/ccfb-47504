// 轨道相机 + 观众席视角切换
import { deg2rad, mat4LookAt, mat4Multiply, mat4Perspective, v3, type Mat4, type Vec3 } from '../core/math';
import type { AudienceSeat, Venue } from '../types';

export class OrbitCamera {
  target: Vec3 = [0, 8, 0];
  yaw = 0; // 绕 Y
  pitch = 0.32; // 俯角
  distance = 110;
  fov = deg2rad(55);
  aspect = 1;

  /** 观众席视角：人眼高 1.6m，看向湖面中心水幕区 */
  seatView: { eye: Vec3; center: Vec3 } | null = null;

  setAspect(a: number): void {
    this.aspect = a;
  }

  rotate(dx: number, dy: number): void {
    this.yaw -= dx * 0.005;
    this.pitch = Math.max(0.05, Math.min(1.35, this.pitch + dy * 0.004));
  }

  pan(dx: number, dy: number): void {
    const right: Vec3 = [Math.cos(this.yaw), 0, -Math.sin(this.yaw)];
    const fwd: Vec3 = [Math.sin(this.yaw), 0, Math.cos(this.yaw)];
    const k = this.distance * 0.0016;
    this.target = [
      this.target[0] + (-right[0] * dx + fwd[0] * dy) * k,
      this.target[1],
      this.target[2] + (-right[2] * dx + fwd[2] * dy) * k,
    ];
  }

  zoom(delta: number): void {
    this.distance = Math.max(20, Math.min(260, this.distance * (1 + delta * 0.0012)));
  }

  orbitEye(): Vec3 {
    const cp = Math.cos(this.pitch);
    return [
      this.target[0] + Math.sin(this.yaw) * cp * this.distance,
      this.target[1] + Math.sin(this.pitch) * this.distance,
      this.target[2] + Math.cos(this.yaw) * cp * this.distance,
    ];
  }

  useSeat(seat: AudienceSeat | null, venue: Venue): void {
    if (!seat) {
      this.seatView = null;
      return;
    }
    void venue;
    const eye: Vec3 = [seat.pos.x, 1.6, seat.pos.y];
    this.seatView = { eye, center: [0, 10, -8] };
  }

  matrices(): { view: Mat4; proj: Mat4; viewProj: Mat4; eye: Vec3; right: Vec3; up: Vec3 } {
    let eye: Vec3;
    let center: Vec3;
    if (this.seatView) {
      eye = this.seatView.eye;
      center = this.seatView.center;
    } else {
      eye = this.orbitEye();
      center = this.target;
    }
    const view = mat4LookAt(eye, center);
    const proj = mat4Perspective(this.fov, this.aspect, 0.5, 600);
    // 相机 right/up（取视图矩阵列）
    const right: Vec3 = [view[0], view[4], view[8]];
    const up: Vec3 = [view[1], view[5], view[9]];
    return { view, proj, viewProj: mat4Multiply(proj, view), eye, right, up };
  }
}

export function seatCameraView(seat: AudienceSeat): { eye: Vec3; center: Vec3 } {
  return { eye: v3(seat.pos.x, 1.6, seat.pos.y), center: v3(0, 10, -8) };
}
