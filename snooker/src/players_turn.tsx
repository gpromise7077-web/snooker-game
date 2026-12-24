import { useState, useEffect } from "react";
import { FaUserAstronaut, FaUser, FaRobot, FaSignOutAlt } from "react-icons/fa";
import { EventBus } from "./game/EventBus";
import ComboBar from "./comboBar";

// the colour of each ball number (the 8 is black)
const BALL_COLORS = [
  "#ffd700",
  "#0057b8",
  "#d90429",
  "#7b2cbf",
  "#f77f00",
  "#008000",
  "#8b4513",
  "#000000",
];

// 30 -> "0:30"
function formatTime(s: number) {
  const m = Math.floor(s / 60);
  const sec = String(s % 60).padStart(2, "0");
  return `${m}:${sec}`;
}

// one tray = a row of 7 holes, a ball sits in each hole that was filled
// (small on phones, bigger on tablets and computers)
function Tray({ balls }: { balls: number[] }) {
  const holes = [0, 1, 2, 3, 4, 5, 6];

  return (
    <div className="flex items-center justify-center gap-1 sm:gap-1.5">
      {holes.map((i) => {
        const num = balls[i];

        // nothing potted yet: an empty black hole
        if (!num) {
          return (
            <div
              key={i}
              className="h-5 w-5 rounded-full border border-gray-600 bg-black sm:h-7 sm:w-7 short:h-4 short:w-4"
            ></div>
          );
        }

        const color = BALL_COLORS[(num - 1) % 8];
        const isStripe = num >= 9;

        return (
          <div
            key={i}
            className="flex h-5 w-5 items-center justify-center rounded-full sm:h-7 sm:w-7 short:h-4 short:w-4"
            style={{
              background: isStripe
                ? `linear-gradient(#f4f4ee 0 25%, ${color} 25% 75%, #f4f4ee 75%)`
                : color,
            }}
          >
            {/* the number is only shown when there is room for it */}
            <div className="hidden h-3.5 w-3.5 items-center justify-center rounded-full bg-white text-[10px] font-bold text-black sm:flex">
              {num}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// a player: name card (lit up on their turn) with their tray under it
function PlayerCard({
  name,
  nameColor,
  icon,
  active,
  balls,
}: {
  name: string;
  nameColor: string;
  icon: React.ReactNode;
  active: boolean;
  balls: number[];
}) {
  return (
    <div className="flex flex-col items-center gap-1 short:flex-row short:gap-2">
      <div
        className={
          active
            ? "flex items-center gap-2 rounded-sm bg-amber-800 px-3 py-1 text-white"
            : "flex items-center gap-2 rounded-sm bg-gray-200 px-3 py-1 text-red-500"
        }
      >
        {icon}
        {/* on a phone held sideways there is no room for the name */}
        <p className={`text-sm sm:text-base short:hidden ${nameColor}`}>
          {name}
        </p>
      </div>
      <Tray balls={balls} />
    </div>
  );
}

export default function Playersturn() {
  const [turn, setTurn] = useState<"player" | "opponent">("player");
  const [isBot, setIsBot] = useState(false);
  const [myBalls, setMyBalls] = useState<number[]>([]);
  const [theirBalls, setTheirBalls] = useState<number[]>([]);
  const [seconds, setSeconds] = useState(0);

  useEffect(() => {
    const changePlayer = (data: any) => {
      setTurn(data.turn === "opponent-turn" ? "opponent" : "player");
    };

    const changeTrays = (data: any) => {
      setMyBalls(data.mine ?? []);
      setTheirBalls(data.theirs ?? []);
    };

    const changeTimer = (data: any) => {
      setSeconds(data.seconds ?? 0);
    };

    // a new match: clear the trays and the timer
    const reset = (bot: boolean) => {
      setIsBot(bot);
      setMyBalls([]);
      setTheirBalls([]);
      setTurn("player");
      setSeconds(0);
    };
    const startPvp = () => reset(false);
    const startBot = () => reset(true);

    EventBus.on("change-player", changePlayer);
    EventBus.on("trays-changed", changeTrays);
    EventBus.on("turn-timer", changeTimer);
    EventBus.on("start-game", startPvp);
    EventBus.on("start-bot-game", startBot);

    return () => {
      EventBus.off("change-player", changePlayer);
      EventBus.off("trays-changed", changeTrays);
      EventBus.off("turn-timer", changeTimer);
      EventBus.off("start-game", startPvp);
      EventBus.off("start-bot-game", startBot);
    };
  }, []);

  // quit in the middle of a match and go back to the menu page
  const quit = () => {
    EventBus.emit("back-to-menu");
  };

  return (
    <>
      {/* player bar.
          phone: the middle row (quit, timer, combo) on top, the two players under it
          tablet / computer: you | middle | opponent, all in one row */}
      <header className="flex w-full flex-wrap items-start justify-between gap-y-1 bg-gray-900 px-3 py-1 sm:flex-nowrap sm:items-center sm:px-6 sm:py-2 short:py-1">
        {/* you */}
        <div className="order-2 sm:order-1">
          <PlayerCard
            name="You"
            nameColor="text-red-500"
            icon={<FaUserAstronaut size={20} />}
            active={turn === "player"}
            balls={myBalls}
          />
        </div>

        {/* middle: quit, countdown (online only), combo */}
        <div className="order-1 flex w-full items-center justify-center gap-2 sm:order-2 sm:w-auto sm:gap-4">
          <button
            onClick={quit}
            title="Quit match"
            className="flex h-9 cursor-pointer items-center justify-center gap-2 rounded-md bg-red-600 px-3 text-white hover:bg-red-700 sm:h-10"
          >
            <FaSignOutAlt size={16} />
            <span className="text-sm font-medium short:hidden">Quit</span>
          </button>

          {!isBot && (
            <div
              className={`rounded-md px-3 py-1.5 text-sm font-medium tabular-nums ${
                seconds > 0 && seconds <= 5
                  ? "bg-red-500 text-white"
                  : "bg-gray-800 text-white"
              }`}
            >
              {seconds > 0 ? formatTime(seconds) : "--:--"}
            </div>
          )}

          <ComboBar />
        </div>

        {/* opponent, or bot in the bot game */}
        <div className="order-3">
          <PlayerCard
            name={isBot ? "Bot" : "Player2"}
            nameColor="text-blue-500"
            icon={isBot ? <FaRobot size={20} /> : <FaUser size={20} />}
            active={turn === "opponent"}
            balls={theirBalls}
          />
        </div>
      </header>

      {/* phone held upright: the table is small, so suggest turning it */}
      <p className="hidden bg-gray-900 pb-1 text-center text-[11px] text-gray-400 portrait:block sm:portrait:hidden">
        Turn your phone sideways for a bigger table
      </p>
    </>
  );
}
