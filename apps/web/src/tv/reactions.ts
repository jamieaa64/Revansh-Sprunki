import type { GameEvent, Outcome, Result } from "@gamerr/kit";

export type Move = "spring" | "spin" | "duck" | "lean" | "nod" | "shake" | "cheer";
type Cues = Partial<Record<Move, string[]>>;
/** Public activity only. Never look at guesses, submitted text, or hidden roles.
 * A star means the whole cast reacts to a public milestone. */
export const cues: Record<string, Cues> = {
  "axe-throw": { lean: ["throw"], spring: ["stick", "clash"], cheer: ["bounty"], shake: ["knocked", "miss"] },
  "block-builders": { lean: ["throw", "catch"], spring: ["place", "saved"], cheer: ["*house"], duck: ["knock"] },
  "bluff-club": { nod: ["answered"], lean: ["*truth"], spring: ["*marked"], cheer: ["*scores"] },
  "board-dash": { spring: ["*hop"], spin: ["gift"], duck: ["knocked"], cheer: ["won"] },
  "bomb-maze": { duck: ["boom", "fell"], spring: ["return", "parcel"], spin: ["steal"], cheer: ["won"] },
  bowling: { lean: ["roll", "bend"], shake: ["gutter"], spring: ["hit"], cheer: ["first"] },
  "bumper-arena": { spring: ["leap", "climb"], spin: ["launch"], duck: ["splash"], cheer: ["point"] },
  "card-clash": { lean: ["play"], duck: ["knocked"], nod: ["stood"], cheer: ["standing"] },
  "crowd-meter": { nod: ["answered"], lean: ["*challenge"], spring: ["*paid"], cheer: ["duelEnd"] },
  "dark-rescue": { lean: ["take", "whistle"], spring: ["up", "free"], duck: ["down"], cheer: ["*saved"] },
  "doodle-bluff": { lean: ["*draw"], nod: ["answered"], spring: ["extra"], cheer: ["*pay"] },
  "doodle-relay": { lean: ["scribble"], nod: ["done"], spring: ["*arrive"], cheer: ["*results"] },
  "echo-clue": { lean: ["listen"], nod: ["written"], shake: ["*meet"], cheer: ["*found"] },
  "games-day": { spring: ["hop", "jump"], spin: ["spin"], duck: ["duck", "trip"], cheer: ["finish", "home"] },
  "hex-tactics": { spring: ["raid", "slam"], duck: ["hit", "splash"], spin: ["pincer"], cheer: ["win"] },
  "kart-racer": { lean: ["boost"], spin: ["piece"], spring: ["leap"], shake: ["crash", "wall"] },
  "last-guest": { lean: ["*door"], nod: ["locked"], spin: ["swap"], cheer: ["*right"] },
  "light-trails": { spring: ["claim", "shield"], spin: ["burst"], shake: ["snag", "sink"], cheer: ["end"] },
  "micro-racers": { lean: ["boost"], spring: ["hop", "lap"], shake: ["bump", "wall"], cheer: ["finish"] },
  "mind-dial": { nod: ["clue"], lean: ["*locked"], spring: ["*reveal"], cheer: ["*win"] },
  "mini-golf": { lean: ["putt"], duck: ["splash"], spin: ["gold", "pocketOut"], cheer: ["in", "*fewest"] },
  "number-bets": { nod: ["answered"], lean: ["*dive"], spring: ["*paid"], cheer: ["duelEnd"] },
  "penalty-duel": { lean: ["run"], spring: ["strike"], spin: ["dive"], cheer: ["save"] },
  "puck-league": { lean: ["take", "lunge"], duck: ["tackle"], spring: ["save"], cheer: ["goal"] },
  "quip-duel": { nod: ["done"], lean: ["*read"], spring: ["*result"], cheer: ["*scores"] },
  "rope-climbers": {
    spring: ["jump", "bounce"],
    shake: ["dizzy", "*twang"],
    duck: ["fallen"],
    cheer: ["bell", "*won"],
  },
  "signal-words": { nod: ["clue"], lean: ["*given"], spring: ["*right"], spin: ["*turn"] },
  "sketch-off": { lean: ["*draw"], nod: ["*letter"], spring: ["solved"], cheer: ["*reveal"] },
  "sky-brawl": { spring: ["bounce", "swat"], spin: ["clash"], duck: ["out"], cheer: ["win"] },
  "slipper-fight": { spring: ["jump", "catch"], lean: ["throw"], shake: ["slap"], cheer: ["points"] },
  "tank-arena": { lean: ["fire"], spring: ["loaded", "shield"], duck: ["wreck"], cheer: ["points"] },
  "the-outsider": { lean: ["turn"], nod: ["ready"], spring: ["*count"], shake: ["caught"] },
  "three-turns": { lean: ["ready"], spring: ["got"], shake: ["skip"], cheer: ["*win"] },
  "tower-stack": { lean: ["turn"], duck: ["topple"], spring: ["firm"], cheer: ["bell"] },
  "trap-builders": { spring: ["back", "button"], shake: ["flop"], duck: ["out"], cheer: ["win"] },
  "trivia-show": { lean: ["*answer"], nod: ["locked"], spring: ["*points"], cheer: ["end"] },
  "word-traps": { lean: ["turn"], nod: ["word"], shake: ["wrong"], spring: ["placed"], cheer: ["duelEnd"] },
};

export function reaction(game: string, event: GameEvent) {
  const actions = cues[game];
  if (!actions) return null;
  for (const [move, names] of Object.entries(actions)) {
    if (names.includes(`*${event.type}`)) return { move: move as Move, seat: null };
    if (event.seat !== undefined && names.includes(event.type)) return { move: move as Move, seat: event.seat };
  }
  return null;
}

export function medals(result: Result, outcome: Outcome | null) {
  if (outcome) return outcome.won ? result.map((r) => r.seat) : [];
  if (result[0]?.team) return result.filter((r) => r.team?.won).map((r) => r.seat);
  return result.filter((r) => r.place <= 3).map((r) => r.seat);
}
