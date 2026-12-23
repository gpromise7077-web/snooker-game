import { Scene } from "phaser";
import * as Phaser from "phaser";
import { HOLES, HEAD_LINE, HOLE_RADIUS, getCushions } from "../table";

const COLORS = {
  cloth: 0x0d6b45,
  light: 0x3fae78,
  cushion: 0x128055,
  nose: 0x5fd19b,
  woodDark: 0x2b130b,
  wood: 0x5a2a18,
  grain: 0x7a3d22,
  brass: 0xd4a64a,
  ivory: 0xf3eee2,
};

// matches the cushion inset in table.ts
const RAIL = 20;

export class Board {
  scene: Scene;
  holes = HOLES;
  Line = HEAD_LINE;

  constructor(scene: Scene, w: number, h: number) {
    this.scene = scene;

    this.drawTable(w, h);
    this.DrawLines(w, h);
    this.createWalls(w, h); // visual wood only
    this.drawCushions(w, h);
    this.createHoles();
  }

  drawTable(w: number, h: number) {
    this.scene.add.rectangle(w / 2, h / 2, w, h, COLORS.cloth);

    // soft lamp glow: faint stacked ellipses, brightest in the middle
    const glow = this.scene.add.graphics();
    glow.fillStyle(COLORS.light, 0.018);
    for (let i = 12; i >= 1; i--) {
      glow.fillEllipse(w / 2, h / 2, (w * i) / 12, (h * i) / 12, 64);
    }
  }

  DrawLines(_w: number, h: number) {
    const g = this.scene.add.graphics().setDepth(1);
    g.lineStyle(2, COLORS.ivory, 0.45);
    g.lineBetween(this.Line, 0, this.Line, h);

    // the "D", curving back from the baulk line
    g.beginPath();
    g.arc(this.Line, h / 2, h * 0.15, Math.PI / 2, (Math.PI * 3) / 2);
    g.strokePath();

    g.fillStyle(COLORS.ivory, 0.7);
    g.fillCircle(this.Line, h / 2, 3);
  }

  createWalls(w: number, h: number) {
    const g = this.scene.add.graphics().setDepth(3);

    // each band is a rectangle outline; "inset" is its distance from the edge
    const band = (inset: number, width: number, color: number) => {
      g.lineStyle(width, color, 1);
      g.strokeRect(inset, inset, w - inset * 2, h - inset * 2);
    };

    band(-7.5, 55, COLORS.wood); // covers -35px to +20px
    band(2, 4, COLORS.woodDark); // outer shadow
    band(6, 1, COLORS.grain); // grain highlight
    band(RAIL - 1, 2, COLORS.brass); // brass trim

    // diamond sights along the rails
    g.fillStyle(COLORS.ivory, 0.9);
    const diamond = (x: number, y: number) =>
      g.fillPoints(
        [
          new Phaser.Math.Vector2(x - 4, y),
          new Phaser.Math.Vector2(x, y - 4),
          new Phaser.Math.Vector2(x + 4, y),
          new Phaser.Math.Vector2(x, y + 4),
        ],
        true,
      );

    [1, 2, 3, 5, 6, 7].forEach((i) => {
      diamond((w * i) / 8, 10);
      diamond((w * i) / 8, h - 10);
    });
    [1, 2, 3].forEach((i) => {
      diamond(10, (h * i) / 4);
      diamond(w - 10, (h * i) / 4);
    });
  }

  createHoles() {
    const r = HOLE_RADIUS;
    const g = this.scene.add.graphics().setDepth(6);

    this.holes.forEach(({ x, y }) => {
      g.fillStyle(COLORS.brass, 1).fillCircle(x, y, r + 5);
      g.fillStyle(COLORS.woodDark, 1).fillCircle(x, y, r + 2);
      g.fillStyle(0x000000, 1).fillCircle(x, y, r);
      g.lineStyle(2, 0xffffff, 0.08).strokeCircle(x, y, r * 0.65);
    });
  }

  // cushions drawn as trapezoids: the edge facing the table is shorter,
  // so the ends slope toward the pocket like a real table
  drawCushions(w: number, h: number) {
    const g = this.scene.add.graphics().setDepth(5);
    const v = (x: number, y: number) => new Phaser.Math.Vector2(x, y);

    for (const c of getCushions()) {
      const l = c.x - c.w / 2;
      const r = c.x + c.w / 2;
      const t = c.y - c.h / 2;
      const b = c.y + c.h / 2;
      const horizontal = c.w > c.h;
      const k = horizontal ? c.h : c.w; // how far each end slopes in

      let pts: Phaser.Math.Vector2[];
      let nose: Phaser.Math.Vector2[]; // edge the balls bounce off
      let dx = 0;
      let dy = 0; // shadow direction, toward the table

      if (horizontal && c.y < h / 2) {
        pts = [v(l, t), v(r, t), v(r - k, b), v(l + k, b)];
        nose = [pts[3], pts[2]];
        dy = 5;
      } else if (horizontal) {
        pts = [v(l + k, t), v(r - k, t), v(r, b), v(l, b)];
        nose = [pts[0], pts[1]];
        dy = -5;
      } else if (c.x < w / 2) {
        pts = [v(l, t), v(r, t + k), v(r, b - k), v(l, b)];
        nose = [pts[1], pts[2]];
        dx = 5;
      } else {
        pts = [v(l, t + k), v(r, t), v(r, b), v(l, b - k)];
        nose = [pts[0], pts[3]];
        dx = -5;
      }

      g.fillStyle(0x000000, 0.22);
      g.fillPoints(
        pts.map((p) => v(p.x + dx, p.y + dy)),
        true,
      );
      g.fillStyle(COLORS.cushion, 1);
      g.fillPoints(pts, true);
      g.lineStyle(2, COLORS.nose, 0.8);
      g.lineBetween(nose[0].x, nose[0].y, nose[1].x, nose[1].y);
    }
  }
}
