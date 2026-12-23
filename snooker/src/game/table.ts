import RAPIER from "@dimforge/rapier2d-compat";
import { toPhysics } from "./shot.js";

export const TABLE_W = 1000;
export const TABLE_H = 560;
export const HEAD_LINE = TABLE_W * 0.2;
export const HOLE_RADIUS = 25;

// pocket tuning
export const HOLE_CAPTURE = 40; // a ball centre this close to a hole falls in
export const POCKET_PULL_RANGE = 70; // a ball this close is gently pulled in
export const POCKET_PULL = 10; // pull strength per physics step (px/s)

const D = HOLE_RADIUS + HOLE_RADIUS / 6;

export const HOLES = [
  { x: 0 + D, y: 0 + D },
  { x: TABLE_W / 2, y: 0 + D },
  { x: TABLE_W - D, y: 0 + D },
  { x: TABLE_W - D, y: TABLE_H - D },
  { x: TABLE_W / 2, y: TABLE_H - D },
  { x: 0 + D, y: TABLE_H - D },
];

export type Rect = { x: number; y: number; w: number; h: number };
export type Pt = { x: number; y: number };

export function getCushions(): Rect[] {
  const w = TABLE_W;
  const h = TABLE_H;
  const t = 18;
  const inset = 20;
  const corner = 72; // was 62: wider corner pockets
  const mid = 46; // was 36: wider middle pockets

  const pieceLen = w / 2 - mid - corner;
  const leftX = corner + pieceLen / 2;
  const rightX = w - corner - pieceLen / 2;
  const topY = inset + t / 2;
  const bottomY = h - inset - t / 2;
  const sideLen = h - corner * 2;

  return [
    { x: leftX, y: topY, w: pieceLen, h: t },
    { x: rightX, y: topY, w: pieceLen, h: t },
    { x: leftX, y: bottomY, w: pieceLen, h: t },
    { x: rightX, y: bottomY, w: pieceLen, h: t },
    { x: inset + t / 2, y: h / 2, w: t, h: sideLen },
    { x: w - inset - t / 2, y: h / 2, w: t, h: sideLen },
  ];
}

// the sloped cushion shapes: the physics uses the same shapes as the drawing
export function getCushionPolys(): Pt[][] {
  return getCushions().map((c) => {
    const l = c.x - c.w / 2;
    const r = c.x + c.w / 2;
    const t = c.y - c.h / 2;
    const b = c.y + c.h / 2;

    if (c.w > c.h) {
      const k = c.h;
      return c.y < TABLE_H / 2
        ? [
            { x: l, y: t },
            { x: r, y: t },
            { x: r - k, y: b },
            { x: l + k, y: b },
          ]
        : [
            { x: l + k, y: t },
            { x: r - k, y: t },
            { x: r, y: b },
            { x: l, y: b },
          ];
    }

    const k = c.w;
    return c.x < TABLE_W / 2
      ? [
          { x: l, y: t },
          { x: r, y: t + k },
          { x: r, y: b - k },
          { x: l, y: b },
        ]
      : [
          { x: l, y: t + k },
          { x: r, y: t },
          { x: r, y: b },
          { x: l, y: b - k },
        ];
  });
}

export function buildWalls(world: RAPIER.World) {
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());

  for (const poly of getCushionPolys()) {
    const pts = new Float32Array(
      poly.flatMap((p) => [toPhysics(p.x), toPhysics(p.y)]),
    );
    const desc = RAPIER.ColliderDesc.convexHull(pts);
    if (desc) world.createCollider(desc.setRestitution(0.6), body);
  }
}
