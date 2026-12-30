import { Scene } from "phaser";
import { EventBus } from "../EventBus";
import RAPIER from "@dimforge/rapier2d-compat";

export class Boot extends Scene {
  constructor() {
    super("Boot");
  }
  preload() {
    this.load.setPath("assets");
  }

  create() {
    EventBus.emit("current-scene-ready", this);
    this.initializeRapier();

    // the menu asks "which scene is ready?" when it opens.
    // on the live site the menu opens AFTER this scene was created, so answer again
    const announce = () => EventBus.emit("current-scene-ready", this);
    EventBus.on("menu-ready", announce);
    this.events.once("shutdown", () => EventBus.off("menu-ready", announce));
  }

  async initializeRapier() {
    await RAPIER.init();
  }
}
