import { mountAvatar, type Poster } from "@gamerr/kit/stage";
import { buildHippo, pilot } from "./view/hippo.ts";

/** Three players in swim rings, about to barge. */
export const avatarCount = 3;
export const poster: Poster = (avatars = []) =>
  [0, 5, 2].map((seat, i) => {
    const model = buildHippo(seat);
    const { group, body, halo, crown } = model;
    mountAvatar(model.body, avatars[i], pilot(model));
    halo.visible = false;
    crown.visible = i === 0;
    if (avatars[i]) crown.position.set(0, 2.62, 0);
    body.rotation.z = i === 0 ? 0 : 0.12;
    if (avatars[i]) group.position.set([0, -2.14, 2.14][i]!, 0, i === 0 ? 0.36 : 0);
    else group.position.set([0, -1.35, 1.35][i]!, 0, i === 0 ? 1.1 : -0.8);
    group.rotation.y = -Math.PI / 2 + ([0, 0.7, -0.7][i] as number);
    return group;
  });
