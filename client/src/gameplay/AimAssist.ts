import * as THREE from 'three';
import { RAID, type Simulation } from '@dead-hours/shared';
import type { Physics, RAPIER } from '../core/Physics';
import type { AimAssist as Level } from '../core/Settings';

const RANGE = 45;
/** Cone (radians) around the crosshair where a zombie is helped onto: hip fire, aiming. */
const CONE_HIP = THREE.MathUtils.degToRad(4.5);
const CONE_AIM = THREE.MathUtils.degToRad(7);
/** Aiming within this long after pressing aim snaps harder (the classic "aim at what you face"). */
const SNAP_TIME = 0.22;

const STRENGTH: Record<Level, number> = { off: 0, low: 0.55, standard: 1 };

/**
 * Whether the view gets any help this frame: sticks and thumbs only, and only with hands that can shoot. At a car's
 * wheel it never did. On a bike's bars and down on the ground it still did: with no gun up and no crosshair on the
 * screen the view was drawn onto the nearest of the dead and turned slower past them.
 */
export function aimHelped(device: 'mouse' | 'pad' | 'touch', handsTaken: boolean, up: boolean): boolean {
  return device !== 'mouse' && !handsTaken && up;
}

/**
 * Aim assist for sticks and thumbs, which are far less precise than a mouse. Near the crosshair a
 * zombie or a raider slows turning (friction) and, while the player is moving or turning, the view
 * drifts onto its chest (magnetism). It never turns the view on its own when the player is still,
 * never looks through walls, and is off for the mouse. Raiders were left out: the one target that
 * shoots back got no help.
 */
export class AimAssist {
  private snapT = 0;
  private readonly to = new THREE.Vector3();
  /** A body the line of sight passes through (the vehicle the survivor sits in). */
  seeThrough: RAPIER.RigidBody | null = null;

  constructor(private readonly physics: Physics) {}

  /** The aim button was just pressed. */
  aimPressed(): void {
    this.snapT = SNAP_TIME;
  }

  /**
   * Returns the friction for this frame's turning and the pull to apply (radians), or null with
   * nothing in reach.
   */
  update(dt: number, sim: Simulation, origin: THREE.Vector3, dir: THREE.Vector3, yaw: number, pitch: number,
    aiming: boolean, active: boolean, level: Level): { friction: number; yaw: number; pitch: number } | null {
    this.snapT = Math.max(0, this.snapT - dt);
    const k = STRENGTH[level];
    if (k === 0) return null;
    const cone = aiming ? CONE_AIM : CONE_HIP;
    let best = Infinity;
    let bx = 0, by = 0, bz = 0, bd = 0;
    /** A body with its chest at (px, cy, pz): kept if it is the nearest to the crosshair so far. */
    const consider = (px: number, cy: number, pz: number, radius: number): void => {
      const x = px - origin.x, y = cy - origin.y, zz = pz - origin.z;
      const d = Math.hypot(x, y, zz);
      if (d > RANGE || d < 0.6) return;
      const cos = (x * dir.x + y * dir.y + zz * dir.z) / d;
      // The body's own width counts, so close ones are easier to stay on.
      const ang = Math.acos(Math.min(1, cos)) - Math.atan(radius / d);
      if (ang > cone || ang >= best) return;
      best = ang;
      bx = x; by = y; bz = zz; bd = d;
    };
    for (const z of sim.zombies) {
      if (!z.alive) continue;
      // Chest height (crawlers are low to the ground).
      consider(z.pos.x, z.crawling ? z.chest.y : z.pos.y + z.def.height * z.scale * 0.68, z.pos.z, z.def.radius * z.scale);
    }
    for (const r of sim.raid.raiders) if (r.alive) consider(r.pos.x, r.chest.y, r.pos.z, RAID.radius);
    if (best === Infinity) return null;
    this.to.set(bx, by, bz).divideScalar(bd);
    const hit = this.physics.raycast(origin.x, origin.y, origin.z, this.to.x, this.to.y, this.to.z, bd, undefined, this.seeThrough);
    if (hit !== null && hit < bd - 0.6) return null;

    const near = 1 - Math.max(0, best) / cone;
    const friction = 1 - (aiming ? 0.55 : 0.4) * near * k;
    if (!active && this.snapT <= 0) return { friction, yaw: 0, pitch: 0 };
    const wantYaw = Math.atan2(-bx, -bz);
    const wantPitch = Math.atan2(by, Math.hypot(bx, bz));
    let dy = wantYaw - yaw;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    const dp = wantPitch - pitch;
    const rate = this.snapT > 0 ? 14 : aiming ? 4.5 : 2.2;
    const f = (1 - Math.exp(-dt * rate)) * k;
    return { friction, yaw: dy * f, pitch: dp * f * 0.6 };
  }
}
