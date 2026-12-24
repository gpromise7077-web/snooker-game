import { useRef } from "react";
import { IRefPhaserGame, PhaserGame } from "./PhaserGame";
import Playersturn from "./players_turn";
import Menu from "./MainMenu";

function App() {
  //  References to the PhaserGame component (game and scene are exposed)
  const phaserRef = useRef<IRefPhaserGame | null>(null);

  // the screen is one column: the player bar on top, the table fills the rest
  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden bg-black">
      <Playersturn />

      {/* the table gets all the space that is left, and the game fits inside it */}
      <div className="relative min-h-0 flex-1">
        <PhaserGame ref={phaserRef} />
      </div>

      <Menu />
    </div>
  );
}

export default App;
