import { useState, useEffect } from "react";
import { FaFire } from "react-icons/fa";
import { EventBus } from "./game/EventBus";

const COMBO_NEEDED = 3; // pots in a row to charge the next shot

// a small bar: how many balls you potted in a row. At 3 the next shot is on fire.
// the game tells it with: EventBus.emit("combo-changed", { streak: 2 })
export default function ComboBar() {
  const [streak, setStreak] = useState(0);

  useEffect(() => {
    const change = (data: any) => setStreak(data.streak ?? 0);
    const reset = () => setStreak(0); // new match

    EventBus.on("combo-changed", change);
    EventBus.on("start-game", reset);
    EventBus.on("start-bot-game", reset);

    return () => {
      EventBus.off("combo-changed", change);
      EventBus.off("start-game", reset);
      EventBus.off("start-bot-game", reset);
    };
  }, []);

  const ready = streak >= COMBO_NEEDED;
  const slots = [0, 1, 2]; // they fill from the left

  return (
    <div
      className={`flex items-center gap-1.5 rounded-md border bg-gray-950 px-2 py-1 ${
        ready
          ? "border-orange-400 shadow-[0_0_12px_#ff7a00]"
          : "border-gray-700"
      }`}
    >
      <span className="hidden text-[10px] font-bold tracking-widest text-gray-300 md:block short:hidden">
        COMBO
      </span>

      {slots.map((i) => (
        <div
          key={i}
          className={`flex h-6 w-6 items-center justify-center rounded-full border transition-all duration-300 sm:h-8 sm:w-8 short:h-5 short:w-5 ${
            streak > i
              ? "border-orange-300 bg-orange-500 text-yellow-100"
              : "border-gray-600 bg-black text-gray-700"
          } ${ready ? "animate-pulse" : ""}`}
        >
          <FaFire size={14} />
        </div>
      ))}

      <span
        className={`min-w-8 text-center text-[11px] font-bold ${
          ready ? "animate-pulse text-orange-400" : "text-gray-400"
        }`}
      >
        {ready ? "FIRE!" : `${streak}/${COMBO_NEEDED}`}
      </span>
    </div>
  );
}
