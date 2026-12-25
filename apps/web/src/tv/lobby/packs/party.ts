import { Group } from "three";
import { Cast } from "../../../shared/avatars.ts";
import { Gesture } from "../../../shared/gesture.ts";
import party from "../../../shared/party.json";
import type { CharacterPack, Figure, Motion } from "../dancers.ts";
import { OriginalPack } from "./original.ts";

export class PartyPack implements CharacterPack {
  readonly id = party.id;
  private readonly original = new OriginalPack();
  private readonly figures: PartyFigure[] = [];
  private readonly cast = new Cast();

  create(seat: number) {
    const figure = new PartyFigure(seat, this.original.create(seat));
    this.figures[seat] = figure;
    return figure;
  }

  choose(seat: number, id: string) {
    const figure = this.figures[seat]!;
    if (figure.id === id) return;
    figure.select(id);
    if (id === "original") return;
    void this.cast.get(id).then((model) => {
      if (model && figure.id === id && !figure.model) figure.mount(model);
    });
  }

  dispose() {
    this.original.dispose();
    this.cast.dispose();
  }
}

class PartyFigure implements Figure {
  readonly group = new Group();
  private readonly seat: number;
  private readonly fallback: Figure;
  private away = false;
  id = "";
  model: Gesture | null = null;
  private readonly pivot = new Group();

  constructor(seat: number, fallback: Figure) {
    this.seat = seat;
    this.fallback = fallback;
    this.group.add(fallback.group, this.pivot);
  }

  select(id: string) {
    this.id = id;
    this.model?.dispose();
    this.pivot.clear();
    this.model = null;
    this.fallback.group.visible = true;
  }

  mount(model: Group) {
    this.model = new Gesture(model);
    this.pivot.add(this.model.group);
    this.fallback.group.visible = false;
  }

  set(here: boolean, away: boolean) {
    this.away = away;
    this.fallback.set(here, away);
  }

  pose(m: Motion) {
    if (!this.model) {
      const root = this.fallback.group;
      root.position.set(0, 0, 0);
      root.rotation.y = 0;
      this.fallback.pose(m);
      this.group.position.x += root.position.x;
      this.group.position.y += root.position.y;
      this.group.rotation.y += root.rotation.y;
      root.position.set(0, 0, 0);
      root.rotation.y = 0;
      return;
    }
    const { beat, energy, dancing, calm, flying, here } = m;
    this.model.pose(m.dt, calm || this.away, here);
    const scale = this.away ? 0.63 : here ? 1 : 0.78;
    const sway = calm || this.away ? 0 : Math.sin(beat * Math.PI + this.seat * 0.4) * (dancing ? 0.15 : 0.035);
    // Face the next seat in pairs. The second dancer answers a beat later.
    const side = this.seat % 2 === 0 ? 1 : -1;
    const time = (beat + Math.floor(this.seat / 2) * 4) % 16;
    const greeting = calm || this.away || flying || time > 4 ? 0 : Math.sin((Math.PI * time) / 4);
    const nod = Math.max(0, 1 - Math.abs(time - (side > 0 ? 1.4 : 2.6)) * 2) * greeting;
    this.pivot.rotation.set(nod * 0.25, side * (greeting * 0.8 - 0.04), sway);
    this.pivot.scale.setScalar(scale);
    if (dancing && !flying) this.group.position.y += Math.abs(sway) * energy * 0.85;
  }

  dispose() {
    this.select("");
    this.fallback.dispose();
  }
}
