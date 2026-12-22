import { schema, t, type SchemaType } from "@colyseus/schema";

export const Player = schema({
  id: t.string(),
  name: t.string(),
  seat: t.number().default(0),
  group: t.string().default(""),
  potted: t.array("number"),
});
export type Player = SchemaType<typeof Player>;

export const BallState = schema({
  num: t.number(),
  x: t.number(),
  y: t.number(),
});
export type BallState = SchemaType<typeof BallState>;

export const MyRoomState = schema({
  players: t.map(Player),
  balls: t.map(BallState),
  currentTurn: t.string().default(""),
  started: t.boolean().default(false),
  turnTime: t.number().default(30),
});
export type MyRoomStateType = SchemaType<typeof MyRoomState>;
