/**
 * 桌面宠物拖拽、抛掷与碰撞的默认物理参数。
 * @module my-pet/shared/physics
 */
import type { PhysicsParams } from './types.ts';

export const DEFAULT_PHYSICS: PhysicsParams = {
  gravity: 1400,
  restitution: 0.78,
  groundFriction: 2.5,
  ceilingBounce: true,
  throwPower: 1,
  petCollision: true,
  hapticEnabled: true,
  tiltGravity: true,
  shakeThrow: true,
  dragSpring: true,
  flightTilt: true,
};
