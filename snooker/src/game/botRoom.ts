import * as Phaser from "phaser";
import RAPIER from "@dimforge/rapier2d-compat";
import { EventBus } from "./EventBus";
import { Ball } from "./ball";
import { Board } from "./scenes/board";
import { Stick } from "./scenes/stick";
import {
  BALL_LINEAR_DAMPING,
  toPhysics,
  toPixels,
  computeShotSpeed,
  isBallStopped,
} from "./shot";
import {
  buildWalls,
  HOLES,
  HEAD_LINE,
  TABLE_W,
  TABLE_H,
  getCushions,
} from "./table";

const R = Ball.RADIUS_PX; // ball radius (15)
const MAX_PULLBACK = 150;
const POCKET_CATCH = 38; // a ball this close to a hole falls in (bigger = easier)

type Who = "player" | "bot";

type Level = "easy" | "medium" | "hard";

// how good each bot is
const LEVELS = {
  easy: {
    error: 0.1,
    minPower: 0.3,
    maxPower: 0.7,
    mistakeChance: 0.35,
    thinkMs: 1600,
  },
  medium: {
    error: 0.025,
    minPower: 0.4,
    maxPower: 0.9,
    mistakeChance: 0.1,
    thinkMs: 1000,
  },
  hard: {
    error: 0.006,
    minPower: 0.5,
    maxPower: 0.95,
    mistakeChance: 0,
    thinkMs: 700,
  },
};

export class BotRoom extends Phaser.Scene {
  // ---------- drawing ----------
  board!: Board;
  stick!: Stick;
  guide!: Phaser.GameObjects.Graphics;
  forceText!: Phaser.GameObjects.Text;
  niceshotText!: Phaser.GameObjects.Text;
  groupText!: Phaser.GameObjects.Text; // "You are COLORED / STRIPES"
  me!: Ball; // the white ball
  balls: Ball[] = [];
  // tells the combo container (React) how many pots in a row
  updateStreak() {
    EventBus.emit("combo-changed", { streak: this.streak });
  }
  // ---------- physics ----------
  world!: RAPIER.World;
  bodies = new Map<number, RAPIER.RigidBody>(); // ball number -> physics body

  // ---------- game state ----------
  ready = false;
  turn: Who = "player";
  shotInProgress = false;
  pocketedThisShot = false;
  group: Record<Who, string> = { player: "", bot: "" }; // "", "solid", "stripe"
  potted: Record<Who, number[]> = { player: [], bot: [] };

  // ---------- player input ----------
  pullBack = 0;
  wasPointerDown = false;
  stickOffset = 20;
  lockedAngle = 0; // the target you locked when you pressed down
  dragStartX = 0;
  dragStartY = 0;
  maxPulled = 0; // the furthest you pulled back
  minPull = 25; // pull back less than this = no shot
  cueStart = { x: HEAD_LINE, y: TABLE_H / 2 }; // where the white ball was before the shot

  // ---------- collide sound ----------
  lastPos = new Map<number, { x: number; y: number }>(); // each ball last frame
  touching = new Set<string>(); // pairs of balls touching right now
  lastCollideAt = -1000;
  level = LEVELS.medium;
  // ---------- fire effect (animation only, physics is not changed) ----------
  activeFire = false; // true while the shot is moving
  fireEffect!: Phaser.GameObjects.Graphics; // flames behind the white ball
  fireCoat!: Phaser.GameObjects.Graphics; // fire on top of the white ball
  streak = 0; // pots in a row by the player

  constructor() {
    super("BotRoom");
  }

  init(data: { difficulty?: Level }) {
    this.level = LEVELS[data?.difficulty ?? "medium"];
  }

  preload() {
    this.load.setPath("assets");
    this.load.audio("hole", "hole.mp3");
    this.load.audio("strike", "strike.mp3");
    this.load.audio("collide", "collide.mp3");
  }

  // =====================================================================
  // 1. SETUP
  // =====================================================================
  async create() {
    EventBus.emit("current-scene-ready", this);

    // Quit button / back to menu: stop the match so nothing keeps running
    const onQuit = () => {
      this.ready = false;
      this.sound.stopAll();
    };
    EventBus.on("back-to-menu", onQuit);

    this.events.once("shutdown", () => {
      EventBus.off("back-to-menu", onQuit);
      this.ready = false;
      this.sound.stopAll();
    });

    // start from a clean state (Phaser reuses this scene when you come back)
    this.ready = false;
    this.balls = [];
    this.bodies = new Map();
    this.turn = "player";
    this.shotInProgress = false;
    this.pocketedThisShot = false;
    this.group = { player: "", bot: "" };
    this.potted = { player: [], bot: [] };
    this.pullBack = 0;
    this.maxPulled = 0;
    this.wasPointerDown = false;
    this.activeFire = false;
    this.cueStart = { x: HEAD_LINE, y: TABLE_H / 2 };
    this.lastPos.clear();
    this.touching.clear();
    this.lastCollideAt = -1000;
    this.streak = 0;

    await RAPIER.init();

    // table and physics walls
    this.board = new Board(this, TABLE_W, TABLE_H);
    this.world = new RAPIER.World({ x: 0, y: 0 });
    buildWalls(this.world);

    // stick, guide line and texts
    this.stick = new Stick(this, 0, 0);
    this.guide = this.add.graphics().setDepth(50);
    this.fireEffect = this.add.graphics().setDepth(19); // just under the balls (20)
    this.fireCoat = this.add.graphics().setDepth(21); // just over the balls
    this.fireEffect.setBlendMode(Phaser.BlendModes.ADD);
    this.fireCoat.setBlendMode(Phaser.BlendModes.ADD);

    this.forceText = this.add
      .text(0, 0, "Force: 0%", { color: "#ffffff", fontSize: "18px" })
      .setVisible(false);

    this.niceshotText = this.add
      .text(TABLE_W / 2, TABLE_H / 2, "Nice Shot!", {
        color: "#00ff00",
        fontSize: "24px",
      })
      .setOrigin(0.5)
      .setDepth(200)
      .setVisible(false);

    // shows which balls you are, after the first pot
    this.groupText = this.add
      .text(TABLE_W / 2, TABLE_H / 2 - 60, "", {
        color: "#ffffff",
        fontSize: "32px",
        backgroundColor: "#000000cc",
        padding: { x: 20, y: 10 },
      })
      .setOrigin(0.5)
      .setDepth(210)
      .setVisible(false);

    // balls
    this.createBalls();

    this.updateStreak(); // combo container starts at 0/3

    // tell the React panel whose turn it is
    EventBus.emit("change-player", {
      turn: "your-turn",
      playerScore: 0,
      opponentScore: 0,
    });
    this.sendTrays();

    this.ready = true;
  }

  // creates the white ball and the 15 balls, both the picture and the physics
  createBalls() {
    // white ball
    this.me = new Ball(this, HEAD_LINE, TABLE_H / 2, 0xffffff);
    this.balls.push(this.me);
    this.addBody(0, HEAD_LINE, TABLE_H / 2);

    const ballGap = 32;
    const startX = TABLE_W * 0.72;
    const startY = TABLE_H / 2;

    const objectColors = [
      0xffd700, 0x0057b8, 0xd90429, 0x7b2cbf, 0xf77f00, 0x008000, 0x8b4513,
      0x000000, 0xffd700, 0x0057b8, 0xd90429, 0x7b2cbf, 0xf77f00, 0x008000,
      0x8b4513,
    ];

    const positions: { x: number; y: number }[] = [];
    for (let row = 0; row < 5; row++) {
      for (let col = 0; col <= row; col++) {
        positions.push({
          x: startX + row * (ballGap * 0.9),
          y: startY - (row * ballGap) / 2 + col * ballGap,
        });
      }
    }

    const rackOrder = [0, 1, 2, 3, 7, 4, 5, 6, 8, 9, 10, 11, 12, 13, 14];

    for (let i = 0; i < 15; i++) {
      const pos = positions[i];
      const colorIndex = rackOrder[i];
      const num = colorIndex + 1;
      const isStripe = colorIndex >= 8;

      this.balls.push(
        new Ball(this, pos.x, pos.y, objectColors[colorIndex], isStripe, num),
      );
      this.addBody(num, pos.x, pos.y);
    }
  }

  // one physics body for one ball
  addBody(num: number, x: number, y: number) {
    const rb = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(toPhysics(x), toPhysics(y))
        .setLinearDamping(BALL_LINEAR_DAMPING)
        .setAngularDamping(2.2)
        .setCcdEnabled(true)
        .setAdditionalMass(0.17),
    );

    this.world.createCollider(
      RAPIER.ColliderDesc.ball(toPhysics(R))
        .setRestitution(0.92)
        .setFriction(0.08),
      rb,
    );

    this.bodies.set(num, rb);
  }

  // =====================================================================
  // 2. EVERY FRAME
  // =====================================================================
  update() {
    if (!this.ready) return;

    // the player aims and shoots only on their turn
    if (this.turn === "player" && !this.shotInProgress) {
      this.handlePlayerShot();
    }

    // run the physics while balls are moving
    if (this.shotInProgress) this.stepPhysics();

    // the fire follows the white ball while it moves
    if (this.shotInProgress && this.activeFire) this.fireTrail();
    // 3 pots in a row: the white ball glows while you aim the fire shot
    else if (!this.shotInProgress) this.chargedGlow();

    // the pictures follow the physics
    for (const b of this.balls) b.smooth();

    // ball hits ball -> collide sound
    this.checkCollisions();
  }

  // plays the collide sound when two balls touch for the first time
  // (louder when they hit harder, silent for balls that only rest together)
  checkCollisions() {
    const speeds = new Map<number, number>();

    // how far each ball moved since the last frame
    for (const b of this.balls) {
      const last = this.lastPos.get(b.num);
      let d = last ? Math.hypot(b.x - last.x, b.y - last.y) : 0;
      if (d > 45) d = 0; // a jump (like the white ball coming back), not a hit
      speeds.set(b.num, d);
      this.lastPos.set(b.num, { x: b.x, y: b.y });
    }

    for (let i = 0; i < this.balls.length; i++) {
      for (let j = i + 1; j < this.balls.length; j++) {
        const a = this.balls[i];
        const b = this.balls[j];
        const key = a.num + "-" + b.num;
        const isTouching = Math.hypot(a.x - b.x, a.y - b.y) < R * 2 + 1;

        if (isTouching && !this.touching.has(key)) {
          this.touching.add(key);

          const hit = (speeds.get(a.num) ?? 0) + (speeds.get(b.num) ?? 0);
          const now = this.time.now;

          if (hit > 1 && now - this.lastCollideAt > 40) {
            this.lastCollideAt = now;
            this.sound.play("collide", {
              volume: Phaser.Math.Clamp(hit / 25, 0.1, 1),
            });
          }
        } else if (!isTouching) {
          this.touching.delete(key);
        }
      }
    }
  }

  // =====================================================================
  // 3. THE PLAYER'S SHOT
  //    mouse down = lock the target, drag back = power, release = fire
  // =====================================================================
  handlePlayerShot() {
    const pointer = this.input.activePointer;

    let angle = Phaser.Math.Angle.Between(
      this.me.x,
      this.me.y,
      pointer.worldX,
      pointer.worldY,
    );

    const justPressed = pointer.isDown && !this.wasPointerDown;
    const justReleased = this.wasPointerDown && !pointer.isDown;

    // pressing down locks the target (no sound here)
    if (justPressed) {
      this.lockedAngle = angle;
      this.dragStartX = pointer.worldX;
      this.dragStartY = pointer.worldY;
      this.maxPulled = 0;
    }

    // while the button is down (and on the frame you let go), keep the locked angle
    if (pointer.isDown || justReleased) {
      angle = this.lockedAngle;
    }

    this.drawGuide(angle);

    if (pointer.isDown) {
      // dragging back pulls the cue
      const moveX = pointer.worldX - this.dragStartX;
      const moveY = pointer.worldY - this.dragStartY;
      const backwards = -(moveX * Math.cos(angle) + moveY * Math.sin(angle));

      this.pullBack = Math.min(Math.max(backwards, 0), MAX_PULLBACK);

      if (this.pullBack > this.maxPulled) {
        this.maxPulled = this.pullBack;
      }

      this.forceText.setVisible(this.maxPulled > 0);
      this.forceText.setText(
        `Force: ${Math.round((this.maxPulled / MAX_PULLBACK) * 100)}%`,
      );
    } else if (justReleased) {
      // letting go fires the shot (only if you pulled back enough)
      const power = this.maxPulled / MAX_PULLBACK;
      const enough = this.maxPulled >= this.minPull;

      this.pullBack = 0;
      this.maxPulled = 0;
      this.forceText.setVisible(false);
      this.wasPointerDown = false;

      if (enough) {
        this.fire(angle, power);
        return;
      }
    } else {
      this.pullBack = 0;
      this.maxPulled = 0;
      this.forceText.setVisible(false);
    }

    this.showStick(angle, this.pullBack);
    this.wasPointerDown = pointer.isDown;
  }

  // puts the stick behind the white ball
  showStick(angle: number, pullBack: number) {
    const gap = this.stickOffset + pullBack;
    const tipX = this.me.x - Math.cos(angle) * gap;
    const tipY = this.me.y - Math.sin(angle) * gap;

    this.stick.Aimat(tipX, tipY, angle);
    this.forceText.setPosition(tipX + 15, tipY - 15);
  }

  // =====================================================================
  // 4. FIRING THE WHITE BALL (used by the player and by the bot)
  // =====================================================================
  fire(angle: number, power: number) {
    if (!this.ready) return; // the match was quit
    if (this.shotInProgress) return;

    // remember where the white ball is now, in case it falls in a hole
    this.cueStart = this.ballPos(0);

    // same speed and same direction as before
    const speed = computeShotSpeed(power * MAX_PULLBACK, MAX_PULLBACK);

    this.bodies.get(0)!.setLinvel(
      {
        x: toPhysics(Math.cos(angle) * speed),
        y: toPhysics(Math.sin(angle) * speed),
      },
      true,
    );

    // the strike sound: only here, when the shot is really fired
    this.sound.play("strike");

    // fire only on the player's shot, after 3 pots in a row:
    // a burst on the ball now, then fire on the ball while it moves
    this.activeFire = this.turn === "player" && this.streak >= 3;
    if (this.activeFire) {
      this.fireBurst();
      this.cameras.main.shake(120, 0.004);
      EventBus.emit("combo-fire"); // the combo container shows the fire shot
    }

    this.guide.clear();
    this.forceText.setVisible(false);
    this.showStick(angle, 0);

    this.shotInProgress = true;
    this.pocketedThisShot = false;
  }

  // =====================================================================
  // 5. PHYSICS, POCKETS AND THE END OF A SHOT
  // =====================================================================
  stepPhysics() {
    this.world.step();

    let allStopped = true;

    for (const [num, rb] of [...this.bodies]) {
      const p = rb.translation();
      const x = toPixels(p.x);
      const y = toPixels(p.y);

      const inHole = HOLES.some(
        (h) => Math.hypot(x - h.x, y - h.y) < POCKET_CATCH,
      );
      const outside = x < 0 || x > TABLE_W || y < 0 || y > TABLE_H;

      if (inHole || outside) {
        if (num === 0) {
          // white ball fell in: put it back where it was before the shot
          const spot = this.freeSpot();
          rb.setTranslation(
            { x: toPhysics(spot.x), y: toPhysics(spot.y) },
            true,
          );
          rb.setLinvel({ x: 0, y: 0 }, true);
          rb.setAngvel(0, true);
          this.me.setTarget(spot.x, spot.y);
        } else {
          this.pocketBall(num);
        }
        continue;
      }

      // the picture follows this position
      const ball = this.balls.find((b) => b.num === num);
      if (ball) ball.setTarget(x, y);

      const v = rb.linvel();
      if (!isBallStopped(v.x, v.y)) allStopped = false;
    }

    if (allStopped) this.endShot();
  }

  // where the white ball comes back after falling in a hole:
  // 1. where it was before the shot, 2. the start line, 3. slide back until free
  freeSpot() {
    const first = this.cueStart;
    if (this.spotIsFree(first.x, first.y)) return first;

    const start = { x: HEAD_LINE, y: TABLE_H / 2 };
    if (this.spotIsFree(start.x, start.y)) return start;

    for (let x = HEAD_LINE; x > 60; x -= 10) {
      if (this.spotIsFree(x, TABLE_H / 2)) return { x, y: TABLE_H / 2 };
    }
    return start;
  }

  // true if no other ball is touching this spot
  spotIsFree(x: number, y: number) {
    for (const [num, rb] of this.bodies) {
      if (num === 0) continue;
      const p = rb.translation();
      if (Math.hypot(toPixels(p.x) - x, toPixels(p.y) - y) < R * 2 + 2) {
        return false;
      }
    }
    return true;
  }

  // a coloured ball fell in a hole
  pocketBall(num: number) {
    // remove the physics body
    this.world.removeRigidBody(this.bodies.get(num)!);
    this.bodies.delete(num);

    // remove the picture, with the falling animation and sound
    const i = this.balls.findIndex((b) => b.num === num);
    if (i >= 0) {
      this.playFallAnimation(this.balls[i]);
      this.balls.splice(i, 1);
    }
    this.sound.play("hole");

    this.niceshotText.setVisible(true);
    this.time.delayedCall(1000, () => this.niceshotText.setVisible(false));

    this.scoreBall(num);
  }

  // the ball keeps rolling into the hole, then shrinks and fades behind it
  playFallAnimation(ball: Ball) {
    let hole = this.board.holes[0];
    let best = Infinity;
    for (const h of this.board.holes) {
      const d = Phaser.Math.Distance.Between(
        ball.container.x,
        ball.container.y,
        h.x,
        h.y,
      );
      if (d < best) {
        best = d;
        hole = h;
      }
    }

    const c = ball.container;
    const sx = c.x;
    const sy = c.y;

    c.setDepth(6.5);

    const t = { p: 0 };
    this.tweens.add({
      targets: t,
      p: 1,
      duration: 600,
      ease: "Linear",
      onUpdate: () => {
        const p = t.p;

        const m = 1 - Math.pow(1 - Math.min(p / 0.65, 1), 2);
        c.setPosition(sx + (hole.x - sx) * m, sy + (hole.y - sy) * m);

        const d = Math.max(0, (p - 0.3) / 0.7);
        c.setScale(1 - 0.8 * Math.pow(d, 1.4));
        const v = Math.round(255 * (1 - 0.9 * d));
        ball.body.setTint(Phaser.Display.Color.GetColor(v, v, v));

        c.setAlpha(1 - Math.max(0, (p - 0.8) / 0.2));

        ball.updateRoll();
      },
      onComplete: () => c.destroy(),
    });
  }
  // shows "You are COLORED" or "You are STRIPES" for 3 seconds
  showGroupText(group: string) {
    const label = group === "solid" ? "You are COLORED" : "You are STRIPES";
    this.groupText.setText(label).setVisible(true);
    this.time.delayedCall(3000, () => {
      this.groupText.setVisible(false);
    });
  }

  // the first ball potted decides solids or stripes
  scoreBall(num: number) {
    if (num === 8) return; // 8-ball rules come later

    const shooter = this.turn;
    const other: Who = shooter === "player" ? "bot" : "player";
    const ballGroup = num >= 9 ? "stripe" : "solid";

    if (this.group[shooter] === "") {
      this.group[shooter] = ballGroup;
      this.group[other] = ballGroup === "solid" ? "stripe" : "solid";

      // the groups were just decided: tell the player which one they are
      this.showGroupText(this.group.player);
    }

    // the ball goes in the tray of whoever owns that group
    const owner: Who = this.group.player === ballGroup ? "player" : "bot";
    this.potted[owner].push(num);

    // the shooter keeps the turn only for potting their own group
    if (this.group[shooter] === ballGroup) this.pocketedThisShot = true;

    this.sendTrays();
  }

  // all balls have stopped
  endShot() {
    this.shotInProgress = false;

    // the fire shot uses up the streak; otherwise count pots in a row
    const wasFire = this.activeFire;
    this.activeFire = false;
    this.fireEffect.clear();
    this.fireCoat.clear();

    if (this.turn === "player") {
      this.streak = wasFire ? 0 : this.pocketedThisShot ? this.streak + 1 : 0;
      this.updateStreak();
    }

    // no ball potted: the other player shoots
    if (!this.pocketedThisShot) {
      this.turn = this.turn === "player" ? "bot" : "player";
    }
    this.pocketedThisShot = false;

    EventBus.emit("change-player", {
      turn: this.turn === "player" ? "your-turn" : "opponent-turn",
      playerScore: 0,
      opponentScore: 0,
    });

    if (this.turn === "bot") {
      this.time.delayedCall(this.level.thinkMs, () => this.botShoot());
    }
  }

  // sends the trays to the React panel: each player's group as 7 slots,
  // the ball number while it is on the table, 0 (an empty hole) once potted
  sendTrays() {
    const slots = (group: string): number[] => {
      const nums =
        group === "solid"
          ? [1, 2, 3, 4, 5, 6, 7]
          : group === "stripe"
            ? [9, 10, 11, 12, 13, 14, 15]
            : [];

      const gone = nums.filter((n) => !this.bodies.has(n)).length;
      return nums.map((n, i) => (i < gone ? 0 : n));
    };

    EventBus.emit("trays-changed", {
      mine: slots(this.group.player),
      theirs: slots(this.group.bot),
      myGroup: this.group.player,
    });
  }

  // =====================================================================
  // 6. THE BOT
  // =====================================================================
  botShoot() {
    if (!this.ready) return; // the match was quit
    if (this.shotInProgress || this.turn !== "bot") return;

    const cue = this.ballPos(0);

    // which balls the bot may aim at
    let nums = [...this.bodies.keys()].filter((n) => n !== 0);
    const open = nums.filter((n) => n !== 8);
    const own = open.filter(
      (n) => (n >= 9 ? "stripe" : "solid") === this.group.bot,
    );
    if (this.group.bot === "" && open.length) nums = open;
    else if (own.length) nums = own;
    else if (nums.includes(8)) nums = [8];

    // find the ball + hole pair that is close, straight and not blocked
    let best = { angle: 0, score: Infinity, dist: 0 };

    for (const n of nums) {
      const b = this.ballPos(n);

      for (const h of HOLES) {
        // direction from the ball to the hole
        const bhx = h.x - b.x;
        const bhy = h.y - b.y;
        const bh = Math.hypot(bhx, bhy) || 1;
        const ux = bhx / bh;
        const uy = bhy / bh;

        // the spot behind the ball where the white ball must touch it
        const gx = b.x - ux * 2 * R;
        const gy = b.y - uy * 2 * R;
        const cgx = gx - cue.x;
        const cgy = gy - cue.y;
        const cg = Math.hypot(cgx, cgy) || 1;

        const straight = (cgx / cg) * ux + (cgy / cg) * uy; // 1 = straight shot
        if (straight < 0.3) continue; // too thin a cut

        if (this.pathBlocked(cue.x, cue.y, gx, gy, [0, n])) continue;
        if (this.pathBlocked(b.x, b.y, h.x, h.y, [0, n])) continue;

        const score = cg + bh + (1 - straight) * 300;
        if (score < best.score) {
          best = { angle: Math.atan2(cgy, cgx), score, dist: cg + bh };
        }
      }
    }

    // no clean pocket shot: hit the nearest ball
    if (!isFinite(best.score) || Math.random() < this.level.mistakeChance) {
      let nearest = Infinity;
      for (const n of nums) {
        const b = this.ballPos(n);
        const d = Math.hypot(b.x - cue.x, b.y - cue.y);
        if (d < nearest) {
          nearest = d;
          best = {
            angle: Math.atan2(b.y - cue.y, b.x - cue.x),
            score: d,
            dist: d,
          };
        }
      }
    }

    // a little error so the bot is not perfect, and the bot's own power
    const angle = best.angle + (Math.random() - 0.5) * 2 * this.level.error;
    const power = Math.min(
      this.level.maxPower,
      Math.max(this.level.minPower, 0.3 + best.dist / 1000),
    );
    // show the bot aiming: the stick pulls back slowly, with the guide line
    this.drawGuide(angle);
    const steps = 16;
    for (let i = 1; i <= steps; i++) {
      this.time.delayedCall(i * 50, () => {
        this.showStick(angle, (power * MAX_PULLBACK * i) / steps);
      });
    }

    // then shoot
    this.time.delayedCall(steps * 50 + 150, () => this.fire(angle, power));
  }

  // where a ball is right now, in pixels
  ballPos(num: number) {
    const p = this.bodies.get(num)!.translation();
    return { x: toPixels(p.x), y: toPixels(p.y) };
  }

  // true if another ball is in the way between two points
  pathBlocked(
    ax: number,
    ay: number,
    bx: number,
    by: number,
    ignore: number[],
  ) {
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy || 1;

    for (const n of this.bodies.keys()) {
      if (ignore.includes(n)) continue;

      const p = this.ballPos(n);
      const t = Math.max(
        0,
        Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy) / len2),
      );
      const d = Math.hypot(p.x - (ax + dx * t), p.y - (ay + dy * t));
      if (d < R * 1.9) return true;
    }
    return false;
  }

  // =====================================================================
  // 7. THE AIM LINE (white, or red when aiming at the other player's group)
  //    works for both the player and the bot
  // =====================================================================
  drawGuide(angle: number) {
    const g = this.guide;
    g.clear();

    const ox = this.me.x;
    const oy = this.me.y;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);

    let bestT = 1500; // how far the line goes if it hits nothing
    let hitBall: Ball | null = null;

    // other balls: the white ball touches when the centres are 2R apart
    for (const b of this.balls) {
      if (b === this.me) continue;

      const fx = ox - b.x;
      const fy = oy - b.y;
      const bb = fx * dx + fy * dy;
      const c = fx * fx + fy * fy - 4 * R * R;
      const disc = bb * bb - c;
      if (disc < 0) continue;

      const t = -bb - Math.sqrt(disc);
      if (t > 0 && t < bestT) {
        bestT = t;
        hitBall = b;
      }
    }

    // cushions: each one grown by R, so the ball's edge stops at the cushion
    for (const c of getCushions()) {
      const hw = c.w / 2 + R;
      const hh = c.h / 2 + R;

      let tMin = -Infinity;
      let tMax = Infinity;

      if (Math.abs(dx) < 1e-6) {
        if (ox < c.x - hw || ox > c.x + hw) continue;
      } else {
        const t1 = (c.x - hw - ox) / dx;
        const t2 = (c.x + hw - ox) / dx;
        tMin = Math.max(tMin, Math.min(t1, t2));
        tMax = Math.min(tMax, Math.max(t1, t2));
      }

      if (Math.abs(dy) < 1e-6) {
        if (oy < c.y - hh || oy > c.y + hh) continue;
      } else {
        const t1 = (c.y - hh - oy) / dy;
        const t2 = (c.y + hh - oy) / dy;
        tMin = Math.max(tMin, Math.min(t1, t2));
        tMax = Math.min(tMax, Math.max(t1, t2));
      }

      if (tMax >= tMin && tMin > 0 && tMin < bestT) {
        bestT = tMin;
        hitBall = null;
      }
    }

    const ex = ox + dx * bestT;
    const ey = oy + dy * bestT;

    // red when the ball being aimed at is NOT in the shooter's group
    // (the shooter is the player on their turn, the bot on its turn)
    const shooterGroup = this.group[this.turn];
    let color = 0xffffff;
    let wrongBall = false;

    if (hitBall && shooterGroup && hitBall.num !== 8) {
      const hitGroup = hitBall.num >= 9 ? "stripe" : "solid";
      if (hitGroup !== shooterGroup) {
        color = 0xff2222;
        wrongBall = true;
      }
    }

    // main line
    g.lineStyle(2, color, 0.8);
    g.beginPath();
    g.moveTo(ox + dx * R, oy + dy * R);
    g.lineTo(ex, ey);
    g.strokePath();

    // ghost white ball where it will touch
    g.lineStyle(2, color, 0.9);
    g.strokeCircle(ex, ey, R);

    // direction the hit ball will roll
    if (hitBall) {
      const nx = hitBall.x - ex;
      const ny = hitBall.y - ey;
      const len = Math.hypot(nx, ny) || 1;

      g.lineStyle(2, color, 0.6);
      g.beginPath();
      g.moveTo(hitBall.x, hitBall.y);
      g.lineTo(hitBall.x + (nx / len) * 45, hitBall.y + (ny / len) * 45);
      g.strokePath();

      // red ring around the wrong ball so it is easy to see
      if (wrongBall) {
        g.lineStyle(3, 0xff2222, 0.9);
        g.strokeCircle(hitBall.x, hitBall.y, R + 3);
      }
    }
  }

  // =====================================================================
  // 8. THE FIRE EFFECT (pictures only, no physics)
  // =====================================================================

  // one small flame piece that drifts, shrinks and fades away
  spark(
    x: number,
    y: number,
    color: number,
    vx: number,
    vy: number,
    size: number,
    life: number,
  ) {
    const dot = this.add.circle(x, y, size, color).setDepth(24);
    this.tweens.add({
      targets: dot,
      x: x + vx,
      y: y + vy,
      scale: 0,
      alpha: 0,
      duration: life,
      onComplete: () => dot.destroy(),
    });
  }

  // a ring of flames that bursts out of the white ball at the strike
  fireBurst() {
    const colors = [0xff3b00, 0xff9500, 0xffd60a];
    const p = this.ballPos(0);

    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      const d = Phaser.Math.Between(35, 75);
      this.spark(
        p.x,
        p.y,
        Phaser.Utils.Array.GetRandom(colors),
        Math.cos(a) * d,
        Math.sin(a) * d,
        Phaser.Math.Between(4, 9),
        500,
      );
    }
  }

  // fire ON the white ball: a glow around it, flames on top of it,
  // and flames streaming out behind it (the way it came from)
  fireTrail() {
    const p = this.ballPos(0);
    const x = p.x;
    const y = p.y;
    const v = this.bodies.get(0)!.linvel();
    const speed = Math.hypot(v.x, v.y);

    // the direction BEHIND the ball
    const bx = speed > 0 ? -v.x / speed : 0;
    const by = speed > 0 ? -v.y / speed : -1;
    const px = -by; // sideways
    const py = bx;

    const flicker = 0.5 + 0.5 * Math.sin(this.time.now / 45);

    // 1. behind the ball: flame tongues (big orange, then yellow, then white-hot)
    const back = this.fireEffect;
    back.clear();
    const tongues = [
      { len: 70, w: 15, color: 0xff3b00, a: 0.55 },
      { len: 52, w: 11, color: 0xff9500, a: 0.6 },
      { len: 34, w: 7, color: 0xffe066, a: 0.7 },
    ];
    for (const t of tongues) {
      for (let k = -1; k <= 1; k++) {
        const len =
          t.len * (0.75 + 0.5 * Math.random()) * (speed > 0 ? 1 : 0.4);
        const off = k * 8;
        back.fillStyle(t.color, t.a);
        back.fillTriangle(
          x + px * (off - t.w),
          y + py * (off - t.w),
          x + px * (off + t.w),
          y + py * (off + t.w),
          x + bx * len + px * off * 0.4,
          y + by * len + py * off * 0.4,
        );
      }
    }
    // glow around the ball
    back.fillStyle(0xff5a00, 0.28 + 0.12 * flicker);
    back.fillCircle(x, y, R + 14);
    back.fillStyle(0xff9500, 0.3 + 0.1 * flicker);
    back.fillCircle(x, y, R + 8);

    // 2. on top of the ball: the ball itself burns
    const top = this.fireCoat;
    top.clear();
    top.fillStyle(0xff7a00, 0.28 + 0.14 * flicker);
    top.fillCircle(x, y, R);
    top.fillStyle(0xffd60a, 0.18 + 0.1 * flicker);
    top.fillCircle(x - 3, y - 3, R * 0.55);
    // small flames licking up from the ball's edge
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2 + this.time.now / 160;
      const r1 = R * 0.85;
      const r2 = R + 5 + 6 * Math.random();
      top.fillStyle(k % 2 ? 0xffb02e : 0xff5a00, 0.7);
      top.fillTriangle(
        x + Math.cos(a - 0.25) * r1,
        y + Math.sin(a - 0.25) * r1,
        x + Math.cos(a + 0.25) * r1,
        y + Math.sin(a + 0.25) * r1,
        x + Math.cos(a) * r2,
        y + Math.sin(a) * r2,
      );
    }

    // 3. sparks that fly off the ball
    for (let i = 0; i < 2; i++) {
      this.spark(
        x + Phaser.Math.Between(-6, 6),
        y + Phaser.Math.Between(-6, 6),
        Phaser.Utils.Array.GetRandom([0xff3b00, 0xff9500, 0xffd60a]),
        bx * Phaser.Math.Between(10, 40) + Phaser.Math.Between(-14, 14),
        by * Phaser.Math.Between(10, 40) + Phaser.Math.Between(-14, 14),
        Phaser.Math.Between(4, 8),
        420,
      );
    }
  }

  // after 3 pots in a row the white ball glows, so you know the next shot is on fire
  chargedGlow() {
    const top = this.fireCoat;
    const back = this.fireEffect;

    if (!(this.turn === "player" && this.streak >= 3)) {
      top.clear();
      back.clear();
      return;
    }

    const p = this.ballPos(0);
    const pulse = 0.5 + 0.5 * Math.sin(this.time.now / 160);

    back.clear();
    back.fillStyle(0xff5a00, 0.25 + 0.15 * pulse);
    back.fillCircle(p.x, p.y, R + 10 + 4 * pulse);
    back.fillStyle(0xff9500, 0.3);
    back.fillCircle(p.x, p.y, R + 5);

    top.clear();
    top.fillStyle(0xffa000, 0.18 + 0.1 * pulse);
    top.fillCircle(p.x, p.y, R);
  }
}
