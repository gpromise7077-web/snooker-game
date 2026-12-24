import { Room, Client, CloseCode } from "colyseus";
import RAPIER from "@dimforge/rapier2d-compat";
import {
  MyRoomState,
  MyRoomStateType,
  Player,
  BallState,
} from "./schema/MyRoomState.js";
import {
  BALL_LINEAR_DAMPING,
  toPhysics,
  toPixels,
  computeShotSpeed,
  isBallStopped,
} from "../shot.js";
import {
  buildWalls,
  HOLES,
  HEAD_LINE,
  TABLE_W,
  TABLE_H,
  HOLE_CAPTURE,
  POCKET_PULL_RANGE,
  POCKET_PULL,
} from "../table.js";

const BALL_RADIUS_PX = 15;
const MAX_PULLBACK = 150;
const TURN_SECONDS = 30;

export class MyRoom extends Room<{ state: MyRoomStateType }> {
  maxClients = 2;
  state = new MyRoomState();

  private world!: RAPIER.World;
  private bodies = new Map<number, RAPIER.RigidBody>();
  private shotInProgress = false;
  private pocketedThisShot = false;
  private cueStart = { x: HEAD_LINE, y: TABLE_H / 2 }; // where the white ball was before the shot
  private timer: { clear(): void } | null = null;

  async onCreate(_options: any) {
    await RAPIER.init();
    this.world = new RAPIER.World({ x: 0, y: 0 });
    buildWalls(this.world);
    this.spawnBalls();

    this.setPatchRate(1000 / 30);
    this.setSimulationInterval(() => this.tick(), 1000 / 60);

    this.onMessage("aim", (client, message) => {
      if (!this.state.started) return;
      if (client.sessionId !== this.state.currentTurn) return;
      if (!Number.isFinite(message.angle)) return;

      const pullBack = Math.min(
        Math.max(Number(message.pullBack) || 0, 0),
        MAX_PULLBACK,
      );

      this.broadcast(
        "aim",
        { angle: message.angle, pullBack },
        { except: client },
      );
    });

    this.onMessage("shoot", (client, message) => {
      if (!this.state.started) return;
      if (client.sessionId !== this.state.currentTurn) return;
      if (this.shotInProgress) return;
      if (!Number.isFinite(message.angle) || !Number.isFinite(message.power))
        return;

      const power = Math.min(Math.max(message.power, 0), 1);
      if (power <= 0) return;

      const speed = computeShotSpeed(power * MAX_PULLBACK, MAX_PULLBACK);

      const cue = this.bodies.get(0)!;

      // remember where the white ball is now, in case it falls in a hole
      const cp = cue.translation();
      this.cueStart = { x: toPixels(cp.x), y: toPixels(cp.y) };

      cue.setLinvel(
        {
          x: toPhysics(Math.cos(message.angle) * speed),
          y: toPhysics(Math.sin(message.angle) * speed),
        },
        true,
      );

      this.shotInProgress = true;
      this.pocketedThisShot = false;
      this.state.turnTime = 0; // clock paused while the balls move

      this.broadcast("shoot", {
        playerId: client.sessionId,
        angle: message.angle,
        power,
      });
    });
  }

  private spawnBalls() {
    this.addBall(0, HEAD_LINE, TABLE_H / 2);

    const ballGap = 32;
    const startX = TABLE_W * 0.72;
    const startY = TABLE_H / 2;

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
      this.addBall(rackOrder[i] + 1, positions[i].x, positions[i].y);
    }
  }

  private addBall(num: number, x: number, y: number) {
    const rb = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(toPhysics(x), toPhysics(y))
        .setLinearDamping(BALL_LINEAR_DAMPING)
        .setAngularDamping(2.2)
        .setCcdEnabled(true)
        .setAdditionalMass(0.17),
    );

    this.world.createCollider(
      RAPIER.ColliderDesc.ball(toPhysics(BALL_RADIUS_PX))
        .setRestitution(0.92)
        .setFriction(0.08),
      rb,
    );

    this.bodies.set(num, rb);

    const s = new BallState();
    s.num = num;
    s.x = x;
    s.y = y;
    this.state.balls.set(String(num), s);
  }

  private tick() {
    if (!this.shotInProgress) return;

    this.world.step();

    let allStopped = true;

    for (const [num, rb] of [...this.bodies]) {
      const p = rb.translation();
      const x = toPixels(p.x);
      const y = toPixels(p.y);

      const inHole = HOLES.some(
        (h: { x: number; y: number }) =>
          Math.hypot(x - h.x, y - h.y) < HOLE_CAPTURE,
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

          const cb = this.state.balls.get("0")!;
          cb.x = spot.x;
          cb.y = spot.y;
        } else {
          this.world.removeRigidBody(rb);
          this.bodies.delete(num);
          this.state.balls.delete(String(num));

          this.scoreBall(num);
        }
        continue;
      }
      // gentle pull: a ball near a pocket mouth is nudged toward it
      if (num !== 0) {
        for (const h of HOLES) {
          const dx = h.x - x;
          const dy = h.y - y;
          const d = Math.hypot(dx, dy);
          if (d > 0 && d < POCKET_PULL_RANGE) {
            const v = rb.linvel();
            rb.setLinvel(
              {
                x: v.x + (dx / d) * toPhysics(POCKET_PULL),
                y: v.y + (dy / d) * toPhysics(POCKET_PULL),
              },
              true,
            );
            break;
          }
        }
      }

      const b = this.state.balls.get(String(num))!;
      b.x = x;
      b.y = y;

      const v = rb.linvel();
      if (!isBallStopped(v.x, v.y)) allStopped = false;
    }

    if (allStopped) this.endShot();
  }

  // where the white ball comes back after falling in a hole:
  // 1. where it was before the shot, 2. the start line, 3. slide back until free
  private freeSpot() {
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
  private spotIsFree(x: number, y: number) {
    for (const [num, rb] of this.bodies) {
      if (num === 0) continue;
      const p = rb.translation();
      if (
        Math.hypot(toPixels(p.x) - x, toPixels(p.y) - y) <
        BALL_RADIUS_PX * 2 + 2
      ) {
        return false;
      }
    }
    return true;
  }

  private endShot() {
    this.shotInProgress = false;

    // no ball potted: the other player shoots
    if (!this.pocketedThisShot) this.passTurn();

    this.pocketedThisShot = false;
    this.state.turnTime = TURN_SECONDS; // fresh clock for whoever shoots next

    // always sent, so the shooter's client can shoot again after potting
    this.broadcast("turn-changed", {
      currentTurn: this.state.currentTurn,
    });
  }

  private scoreBall(num: number) {
    if (num === 8) return; // 8-ball: no tray, rules for it come later

    const shooter = this.state.players.get(this.state.currentTurn);
    if (!shooter) return;

    const group = num >= 9 ? "stripe" : "solid";

    const all: any[] = [];
    this.state.players.forEach((p) => all.push(p));

    // first ball potted: the shooter picks this group, the opponent gets the other
    if (shooter.group === "") {
      for (const p of all) {
        p.group =
          p === shooter ? group : group === "solid" ? "stripe" : "solid";
      }
    }

    // the ball goes into the tray of whoever owns that group
    const owner = all.find((p) => p.group === group);
    if (owner) owner.potted.push(num);

    // the shooter keeps the turn only for potting their own group
    if (shooter.group === group) this.pocketedThisShot = true;
  }

  // runs once a second
  private countDown() {
    if (!this.state.started) return;
    if (this.shotInProgress) return; // the clock waits while the balls move

    this.state.turnTime -= 1;

    // time is up: the other player gets the turn
    if (this.state.turnTime <= 0) {
      this.passTurn();
      this.state.turnTime = TURN_SECONDS;

      this.broadcast("turn-changed", {
        currentTurn: this.state.currentTurn,
        reason: "timeout",
      });
    }
  }

  private passTurn() {
    let next = this.state.currentTurn;
    this.state.players.forEach((_, id) => {
      if (id !== this.state.currentTurn) next = id;
    });
    this.state.currentTurn = next;
  }

  onJoin(client: Client, _options: any) {
    const player = new Player();
    player.id = client.sessionId;
    player.name = `Player ${this.clients.length}`;
    this.state.players.set(client.sessionId, player);

    if (this.state.currentTurn === "") {
      this.state.currentTurn = client.sessionId;
    }

    if (this.state.players.size >= this.maxClients) {
      this.state.started = true;
      this.state.turnTime = TURN_SECONDS;

      if (!this.timer) {
        this.timer = this.clock.setInterval(() => this.countDown(), 1000);
      }
    }

    console.log(client.sessionId, "joined! Players:", this.state.players.size);
  }

  onLeave(client: Client, _code: CloseCode) {
    const wasPlaying = this.state.started;
    this.state.players.delete(client.sessionId);

    if (wasPlaying) {
      // a player quit mid match: stop the game, the other player goes to the menu
      this.state.started = false;
      this.shotInProgress = false;
      this.timer?.clear();
      this.timer = null;

      this.broadcast("player-left", { playerId: client.sessionId });
      this.clock.setTimeout(() => this.disconnect(), 500);
      return;
    }

    if (this.state.currentTurn === client.sessionId) {
      let nextPlayerId = "";
      this.state.players.forEach((_, id) => {
        if (id !== client.sessionId) nextPlayerId = id;
      });
      this.state.currentTurn = nextPlayerId;
    }
    if (this.state.players.size < this.maxClients) {
      this.state.started = false;
    }
    console.log(client.sessionId, "left!");
  }

  onDispose() {
    this.timer?.clear();
    console.log("Room disposed");
  }
}
