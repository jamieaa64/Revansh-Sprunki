import { mountAvatar, type Poster } from "@gamerr/kit/stage";
import { buildKart, inkSteps, pilot } from "./view/kart.ts";

/** Two soapbox racers, one in the wind shadow of the other. */
export const avatarCount = 2;
export const poster: Poster = (avatars = []) =>
  [0, 1].map((seat, i) => {
    const model = buildKart(seat, inkSteps());
    const { group, shadow } = model;
    mountAvatar(model.body, avatars[i], pilot(model));
    shadow.visible = false;
    group.position.set(i === 0 ? 0.7 : -1.1, 0, i === 0 ? 1.3 : -1.5);
    group.rotation.y = -0.75;
    return group;
  });
