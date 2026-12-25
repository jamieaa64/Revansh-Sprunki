export const en = {
  title: "Shove",
  tagline: "Barge your friends into the bath. Mind the floor.",
  how: {
    goal: "Push rivals into the water, and be the last one dry.",
    play: "Move with the stick. Hold Shove to charge up, let go to barge.",
    tip: "A full charge breaks the floor where you land, so keep moving.",
  },
  awards: {
    crownThief: "Crown thief",
    lastOneDry: "Last one dry",
    biggestBelly: "Biggest belly",
    floorBreaker: "Floor breaker",
    gapLeaper: "Gap leaper",
    keenestSwimmer: "Keenest swimmer",
    driestFeet: "Driest feet",
    cleanestHippo: "Cleanest swimmer",
  },
  floors: { bigBath: "The Big Bath", plughole: "The Plughole", twinTubs: "Twin Tubs", cross: "The Cross" },

  // Phone
  watching: "Watching",
  shove: "Shove",
  points: (n: number) => (n === 1 ? "1 point" : `${n} points`),
  lastRoundNext: "The last round is next.",
  nextFloor: "Next floor coming up.",
  lastDry: "Last one dry!",
  out: "Out. Have a swim!",
  stayDry: "Stay dry!",
  watchDecider: "Watch the decider",
  swim: (seconds: number) => `Swim! Back in ${seconds}`,
  splash: "Splash!",

  // Phone and TV
  lastStand: "Last stand!",

  // TV
  go: "Shove!",
  deciderCall: "Decider!",
  decider: "Decider",
  deciderPrize: "Last one dry wins it all",
  standPrize: (points: number) => `Last one dry gets ${points}`,
  /** Under the winner's name in large letters. `points` has its sign: "+2". */
  winsStand: (points: string) => `is the last one dry  ${points}`,
  winsDecider: "wins the decider",
  round: (n: number, of: number) => `Round ${n}/${of}`,
  afterRound: (n: number, of: number) => `After round ${n} of ${of}`,
  lastRoundPrize: (points: number) => `Last round: the last one dry gets ${points}`,
};

export type Text = typeof en;
