import { forwardRef, useEffect, useLayoutEffect, useRef } from "react";
import StartGame from "./game/main";
import { EventBus } from "./game/EventBus";

export interface IRefPhaserGame {
  game: Phaser.Game | null;
  scene: Phaser.Scene | null;
}

interface IProps {
  currentActiveScene?: (scene_instance: Phaser.Scene) => void;
}

export const PhaserGame = forwardRef<IRefPhaserGame, IProps>(
  function PhaserGame({ currentActiveScene }, ref) {
    const game = useRef<Phaser.Game | null>(null!);
    let resizer: ResizeObserver | null = null;

    useLayoutEffect(() => {
      if (game.current === null) {
        game.current = StartGame("game-container");

        // when the space for the table changes (window resized, phone turned,
        // the player bar got taller) tell Phaser to fit the table again
        const box = document.getElementById("game-container");
        if (box) {
          resizer = new ResizeObserver(() => game.current?.scale.refresh());
          resizer.observe(box);
        }

        if (typeof ref === "function") {
          ref({ game: game.current, scene: null });
        } else if (ref) {
          ref.current = { game: game.current, scene: null };
        }
      }

      return () => {
        resizer?.disconnect();
        if (game.current) {
          game.current.destroy(true);
          if (game.current !== null) {
            game.current = null;
          }
        }
      };
    }, [ref]);

    useEffect(() => {
      const onReady = (scene_instance: Phaser.Scene) => {
        if (currentActiveScene && typeof currentActiveScene === "function") {
          currentActiveScene(scene_instance);
        }

        if (typeof ref === "function") {
          ref({ game: game.current, scene: scene_instance });
        } else if (ref) {
          ref.current = { game: game.current, scene: scene_instance };
        }
      };
      EventBus.on("current-scene-ready", onReady);
      return () => {
        // remove only this listener (not the menu's)
        EventBus.off("current-scene-ready", onReady);
      };
    }, [currentActiveScene, ref]);

    return (
      <div
        id="game-container"
        className="absolute inset-0 overflow-hidden"
      ></div>
    );
  },
);
