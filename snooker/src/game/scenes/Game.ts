import { GameObjects, Scene } from "phaser";
import { EventBus } from "../EventBus";
import * as Phaser from "phaser";
import { Ball } from "../ball";
import { Board } from "./board";
import { Stick } from "./stick";
import { Room } from "@colyseus/sdk";
import { TABLE_W, TABLE_H, HEAD_LINE, getCushions } from "../table";

export class Game extends Scene {
  cursor: Phaser.Types.Input.Keyboard.CursorKeys;
  board: Board;
  stick: Stick;
  private wasPointerDown = false;
  me: Ball;

  isBeenShot = false;
  forceText: GameObjects.Text;
  niceshotText: GameObjects.Text;
  groupText: GameObjects.Text;
  guide: GameObjects.Graphics;
  room: Room;
  isWaitingForServer = false;
  isMyTurn = false;

  private balls: Ball[] = [];
  private lastTrays = "";
  private myGroup = "";
  private theirGroup = "";
  private lastMyGroup = "";
  private lastStrikeAt = -1000; // NEW: stops the strike sound playing twice
  private lastPos = new Map<number, { x: number; y: number }>(); // each ball last frame
  private touching = new Set<string>(); // pairs of balls touching right now
  private lastCollideAt = -1000;

  lastTime: number = -1;
  lockedAngle = 0;
  dragStartX = 0;
  dragStartY = 0;
  maxPulled = 0;
  minPull = 25;
  pullBack = 0;
  stickOffset = 20;
  Max_pullback = 150;

  constructor() {
    super("Game");
  }

  init(data: { room: Room }) {
    this.room = data.room;
  }

  preload() {
    this.load.setPath("assets");
    this.load.audio("hole", "hole.mp3");
    this.load.audio("strike", "strike.mp3");
    this.load.audio("collide", "collide.mp3");
  }

  create() {
    EventBus.emit("current-scene-ready", this);

    // start every match from a clean state
    this.balls = [];
    this.isBeenShot = false;
    this.isWaitingForServer = false;
    this.isMyTurn = false;
    this.pullBack = 0;
    this.wasPointerDown = false;
    this.lastTrays = "";
    this.lastTime = -1;
    this.myGroup = "";
    this.theirGroup = "";
    this.lastMyGroup = "";
    this.lastStrikeAt = -1000;
    this.lastPos.clear();
    this.touching.clear();
    this.lastCollideAt = -1000;

    // Create board
    const gameWidth = TABLE_W;
    const gameHeight = TABLE_H;
    const midY = gameHeight / 2;

    this.board = new Board(this, gameWidth, gameHeight);

    // Cue ball
    this.me = new Ball(this, HEAD_LINE, midY, 0xffffff);
    this.balls.push(this.me);

    this.stick = new Stick(this, 0, 0);
    this.guide = this.add.graphics().setDepth(50);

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

    // Create object balls
    const ballGap = 32;
    const startX = gameWidth * 0.72;
    const startY = midY;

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
      const color = objectColors[colorIndex];
      const isStripe = colorIndex >= 8;

      this.balls.push(
        new Ball(this, pos.x, pos.y, color, isStripe, colorIndex + 1),
      );
    }

    // Server state: whose turn it is, the timer, where every ball is, the trays
    const readState = (state: any) => {
      this.isMyTurn = this.room.sessionId === state.currentTurn;

      if (state.turnTime !== this.lastTime) {
        this.lastTime = state.turnTime;
        EventBus.emit("turn-timer", { seconds: state.turnTime });
      }

      // wait until the server's first state has arrived
      if (!state.balls || state.balls.size === 0) return;

      // ---------- ball trays ----------
      // the balls still on the table, according to the server
      const onTable = new Set<number>();
      state.balls.forEach((bs: any) => onTable.add(bs.num));

      // a player's group is shown as 7 slots: the ball number while it is
      // still on the table, and 0 (an empty hole) once it has been potted
      const slots = (group: string): number[] => {
        const nums =
          group === "solid"
            ? [1, 2, 3, 4, 5, 6, 7]
            : group === "stripe"
              ? [9, 10, 11, 12, 13, 14, 15]
              : [];

        // how many of this group are gone from the table
        const gone = nums.filter((n) => !onTable.has(n)).length;

        // the top `gone` holes are empty, the rest stay filled
        return nums.map((n, i) => (i < gone ? 0 : n));
      };
      let myGroup = "";
      let theirGroup = "";
      state.players.forEach((p: any, id: string) => {
        if (id === this.room.sessionId) myGroup = p.group;
        else theirGroup = p.group;
      });

      this.myGroup = myGroup;
      this.theirGroup = theirGroup;

      // the server just decided my group -> tell me for 3 seconds
      if (myGroup && !this.lastMyGroup) {
        const label =
          myGroup === "solid" ? "You are COLORED" : "You are STRIPES";
        this.groupText.setText(label).setVisible(true);
        this.time.delayedCall(3000, () => {
          this.groupText.setVisible(false);
        });
      }
      this.lastMyGroup = myGroup;

      const mine = slots(myGroup);
      const theirs = slots(theirGroup);

      // only tell React when something changed (this runs 30 times a second)
      const key = JSON.stringify([mine, theirs, myGroup]);
      if (key !== this.lastTrays) {
        this.lastTrays = key;
        EventBus.emit("trays-changed", { mine, theirs, myGroup });
      }

      // ---------- balls ----------
      const seen = new Set<number>();

      state.balls.forEach((bs: any) => {
        seen.add(bs.num);
        const ball = this.balls.find((b) => b.num === bs.num);
        if (ball) ball.setTarget(bs.x, bs.y);
      });

      // a ball the server removed was potted
      for (let i = this.balls.length - 1; i >= 0; i--) {
        const ball = this.balls[i];
        if (!seen.has(ball.num)) {
          this.pocketBall(ball);
          this.sound.play("hole");
          this.balls.splice(i, 1);

          this.niceshotText.setText("Nice Shot!");
          this.niceshotText.setVisible(true);
          this.time.delayedCall(1000, () => {
            this.niceshotText.setVisible(false);
          });
        }
      }
    };

    if (this.room.state) {
      readState(this.room.state);
    }
    this.room.onStateChange((state: any) => readState(state));

    this.room.onMessage("aim", (message) => {
      // Don't update stick if it's my turn (I already control it)
      if (this.isMyTurn) return;

      const angle = message.angle;
      const pullBack = message.pullBack ?? 0;

      this.drawGuide(angle);

      const gap = this.stickOffset + pullBack;
      const tipX = this.me.x - Math.cos(angle) * gap;
      const tipY = this.me.y - Math.sin(angle) * gap;

      this.stick.Aimat(tipX, tipY, angle);

      if (pullBack > 0) {
        const forcePercent = (pullBack / this.Max_pullback) * 100;
        this.forceText.setText(`Force: ${Math.round(forcePercent)}%`);
        this.forceText.setPosition(tipX + 15, tipY - 15);
        this.forceText.setVisible(true);
      } else {
        this.forceText.setVisible(false);
      }
    });

    // When someone shoots (the server moves the balls, this is only the stick)
    // this message only arrives after the player RELEASES, so this is the
    // one and only place the strike sound is played
    this.room.onMessage("shoot", (message) => {
      this.playStrike();
      this.guide.clear();
      const angle = message.angle;

      this.isBeenShot = true;
      this.isWaitingForServer = false;

      const gap = this.stickOffset;
      const tipX = this.me.x - Math.cos(angle) * gap;
      const tipY = this.me.y - Math.sin(angle) * gap;

      this.stick.Aimat(tipX, tipY, angle);
      this.forceText.setPosition(tipX + 15, tipY - 15);
      this.forceText.setVisible(false);
    });

    // Turn changed (also happens when a player's time runs out)
    this.room.onMessage("turn-changed", (message) => {
      this.guide.clear();

      // if the clock ran out while holding the mouse, drop the pull
      this.pullBack = 0;
      this.wasPointerDown = false;
      this.forceText.setVisible(false);

      const myId = this.room.sessionId;

      this.isMyTurn = message.currentTurn === myId;
      this.isBeenShot = false;
      this.isWaitingForServer = false;

      const myScore = message.scores?.[myId] ?? 0;

      let opponentScore = 0;
      if (message.scores) {
        for (const id in message.scores) {
          if (id !== myId) {
            opponentScore = message.scores[id];
            break;
          }
        }
      }

      EventBus.emit("change-player", {
        turn: this.isMyTurn ? "your-turn" : "opponent-turn",
        playerScore: myScore,
        opponentScore: opponentScore,
      });
    });

    this.cursor = this.input.keyboard!.createCursorKeys();

    // the other player left: show a message, then go back to the menu
    let leaving = false;
    const goBack = () => {
      if (leaving) return;
      leaving = true;

      this.add
        .text(TABLE_W / 2, TABLE_H / 2, "Opponent left the match", {
          color: "#ffffff",
          fontSize: "32px",
          backgroundColor: "#000000cc",
          padding: { x: 20, y: 12 },
        })
        .setOrigin(0.5)
        .setDepth(400);

      this.time.delayedCall(2500, () => EventBus.emit("back-to-menu"));
    };

    // the server sends "player-left"
    this.room.onMessage("player-left", goBack);
    this.room.onLeave(goBack); // also covers the connection dropping

    // when I leave myself (Quit button or menu), tell the server right away
    // and don't show "Opponent left"
    let left = false;
    const leaveRoom = () => {
      if (left) return;
      left = true;
      leaving = true;
      this.room.leave?.();
    };

    EventBus.on("back-to-menu", leaveRoom);

    this.events.once("shutdown", () => {
      EventBus.off("back-to-menu", leaveRoom);
      leaveRoom();
      this.sound.stopAll();
    });
  }

  // plays the collide sound when two balls touch for the first time
  // (louder when they hit harder, silent for balls that only rest together)
  private checkCollisions() {
    const R = Ball.RADIUS_PX;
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

  // NEW: plays the strike sound, but never twice for the same shot
  // (if the shoot message is handled twice, the second call is ignored)
  private playStrike() {
    const now = this.time.now;
    if (now - this.lastStrikeAt < 300) return;
    this.lastStrikeAt = now;
    this.sound.play("strike");
  }

  // aim line: from the cue ball to the first thing it will touch
  // (white normally, red when aiming at the other player's group)
  drawGuide(angle: number) {
    const g = this.guide;
    g.clear();

    const R = Ball.RADIUS_PX;
    const ox = this.me.x;
    const oy = this.me.y;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);

    let bestT = 1500; // how far the line goes if it hits nothing
    let hitBall: Ball | null = null;

    // 1. other balls: the cue ball touches when centres are 2R apart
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

    // 2. cushions: each one grown by R, so the ball's edge stops at the cushion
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
    // (on my turn that is my group, on the opponent's turn it is theirs)
    const shooterGroup = this.isMyTurn ? this.myGroup : this.theirGroup;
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

    // ghost cue ball where it will touch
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

  // plays the "falling into the pocket" animation, then removes the ball
  private pocketBall(ball: Ball) {
    this.playDrop(ball);
  }

  // the ball keeps rolling into the hole, then shrinks and fades behind it
  private playDrop(ball: Ball) {
    // closest hole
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

    // above the black hole, so you can see the ball go in
    c.setDepth(6.5);

    const t = { p: 0 };
    this.tweens.add({
      targets: t,
      p: 1,
      duration: 600,
      ease: "Linear",
      onUpdate: () => {
        const p = t.p;

        // moves in fast (keeps its momentum) and slows as it settles
        const m = 1 - Math.pow(1 - Math.min(p / 0.65, 1), 2);
        c.setPosition(sx + (hole.x - sx) * m, sy + (hole.y - sy) * m);

        // from 30% it drops: it shrinks and gets darker
        const d = Math.max(0, (p - 0.3) / 0.7);
        c.setScale(1 - 0.8 * Math.pow(d, 1.4));
        const v = Math.round(255 * (1 - 0.9 * d));
        ball.body.setTint(Phaser.Display.Color.GetColor(v, v, v));

        // fades only at the very end
        c.setAlpha(1 - Math.max(0, (p - 0.8) / 0.2));

        // the picture keeps rolling while it falls
        ball.updateRoll();
      },
      onComplete: () => c.destroy(),
    });
  }

  update(_time: number, _delta: number): void {
    if (this.balls.length === 0) return;

    // Only allow shooting on your turn
    if (this.isMyTurn && !this.isBeenShot && !this.isWaitingForServer) {
      this.handleShoot(this.me);
    }
    // Balls only follow what the server says
    for (const b of this.balls) b.smooth();

    // ball hits ball -> collide sound
    this.checkCollisions();
  }

  handleShoot(cueball: Ball) {
    const pointer = this.input.activePointer;

    let angle = Phaser.Math.Angle.Between(
      cueball.x,
      cueball.y,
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

      this.pullBack = Math.min(Math.max(backwards, 0), this.Max_pullback);

      if (this.pullBack > this.maxPulled) {
        this.maxPulled = this.pullBack;
      }

      const forcePercent = (this.maxPulled / this.Max_pullback) * 100;
      this.forceText.setVisible(this.maxPulled > 0);
      this.forceText.setText(`Force: ${Math.round(forcePercent)}%`);
    } else if (justReleased) {
      // letting go fires the shot (only if you pulled back enough)
      if (this.maxPulled >= this.minPull) {
        // send power (0..1), the server works out the speed
        this.room.send("shoot", {
          angle: angle,
          power: this.maxPulled / this.Max_pullback,
        });

        this.isWaitingForServer = true;
      }

      this.pullBack = 0;
      this.maxPulled = 0;
      this.forceText.setVisible(false);
    } else {
      this.pullBack = 0;
      this.maxPulled = 0;
      this.forceText.setVisible(false);
    }

    const gap = this.stickOffset + this.pullBack;
    const tipX = cueball.x - Math.cos(angle) * gap;
    const tipY = cueball.y - Math.sin(angle) * gap;

    this.stick.Aimat(tipX, tipY, angle);
    this.forceText.setPosition(tipX + 15, tipY - 15);
    this.wasPointerDown = pointer.isDown;

    if (this.isMyTurn && !this.isBeenShot) {
      this.room.send("aim", {
        angle: angle,
        pullBack: this.pullBack,
      });
    }
  }
}
