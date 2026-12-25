import { Match, NO_INPUT } from "@gamerr/kit";
import { setup } from "@gamerr/kit/testing";
import { expect, it } from "vitest";
import { GAMES } from "./games.ts";
import { cues, medals, reaction } from "./reactions.ts";

it("covers the catalogue", () => expect(Object.keys(cues).sort()).toEqual(GAMES.map((g) => g.id).sort()));
it.each(GAMES)("reacts to real $id play", (game) => {
  const match = new Match(game, setup(game.fillTo, 5));
  const moves = new Set<string>();

  while (!match.result && match.seconds < 240)
    match.step(
      () => NO_INPUT,
      (e) => {
        const cue = reaction(game.id, e);
        if (cue) moves.add(cue.move);
      },
    );

  expect(moves.size).toBeGreaterThanOrEqual(3);
});
it("selects ranked, cooperative and team performers", () => {
  const rows = [0, 1, 2, 3].map((seat) => ({ seat, place: seat + 1, score: 4 - seat }));
  expect(medals(rows, null)).toEqual([0, 1, 2]);
  expect(medals(rows, { won: false, id: "loss", stars: 0 })).toEqual([]);
  expect(medals(rows, { won: true, id: "win", stars: 2 })).toEqual([0, 1, 2, 3]);
  expect(
    medals(
      rows.map((r) => ({ ...r, team: { id: String(r.seat % 2), won: r.seat % 2 === 0 } })),
      null,
    ),
  ).toEqual([0, 2]);
});
