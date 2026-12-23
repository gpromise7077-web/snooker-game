import { Scene } from "phaser";
import * as Phaser from "phaser";

export class Stick {
  scene: Scene;
  container: Phaser.GameObjects.Container;
  x: number;
  y: number;

  constructor(scene: Scene, x: number, y: number) {
    this.scene = scene;
    this.x = x;
    this.y = y;
    this.container = scene.add.container(x, y).setDepth(100);
    this.renderCueStick();
  }

  renderCueStick() {
    const g = this.scene.add.graphics();

    // a tapered piece from x1 to x2, with half-widths r1 and r2
    const piece = (
      x1: number,
      x2: number,
      r1: number,
      r2: number,
      color: number,
      alpha = 1,
      dy = 0,
    ) => {
      g.fillStyle(color, alpha);
      g.fillPoints(
        [
          new Phaser.Math.Vector2(x1, dy - r1),
          new Phaser.Math.Vector2(x2, dy - r2),
          new Phaser.Math.Vector2(x2, dy + r2),
          new Phaser.Math.Vector2(x1, dy + r1),
        ],
        true,
      );
    };

    piece(8, 506, 3, 7, 0x000000, 0.25, 9); // shadow on the cloth
    piece(0, 6, 2.5, 3, 0x2f6fb3); // chalked tip
    piece(6, 16, 3, 3.2, 0xf3eee2); // ferrule
    piece(16, 350, 3.2, 5.2, 0xe3c58f); // ash shaft
    piece(352, 498, 5.2, 7, 0x24140f); // ebony butt

    // long splice points running from the butt into the shaft
    g.fillStyle(0x24140f, 1);
    g.fillTriangle(290, 0, 352, -5, 352, -1);
    g.fillTriangle(290, 0, 352, 1, 352, 5);

    piece(350, 354, 5.4, 5.4, 0xd4a64a); // brass joint
    piece(420, 470, 6.1, 6.6, 0x8c1f24); // grip wrap
    piece(418, 421, 6.3, 6.3, 0xd4a64a);
    piece(469, 472, 6.8, 6.8, 0xd4a64a);
    piece(498, 506, 7, 6, 0x0c0c0c); // bumper

    // highlight that makes the cue look round
    g.lineStyle(1, 0xffffff, 0.45);
    g.lineBetween(8, -1.5, 496, -3.5);

    this.container.add(g);
  }

  Aimat(tipX: number, tipY: number, angle: number) {
    this.container.setPosition(tipX, tipY);
    this.container.setRotation(angle + Math.PI);
  }
}
