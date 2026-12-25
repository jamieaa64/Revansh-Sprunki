import "../shared/base.css";
import "../app/app.css";
import "./host.css";
import { phoneLang, text } from "../phone/language.ts";
import { h } from "../shared/dom.ts";
import { qr } from "../shared/qr.ts";
import wordmark from "../shared/wordmark.svg";

/** The public repository, such as "https://github.com/example/revansh". Null until there is one. */
const SOURCE: string | null = null;

const DOCKER = "https://docs.docker.com/get-started/get-docker/";

/** How to run Revansh at home. The TV page of the public server links here. */
const words = text().host;
const here = `${location.origin}/host`;

document.title = words.title;
document.body.append(
  h(
    "main",
    {},
    h("img", { src: wordmark, alt: "Sprunki Revansh" }),
    h("h1", {}, words.title),
    h("p", {}, words.about),
    // A TV is a poor place to follow steps. Shown on wide screens only.
    h(
      "aside",
      {},
      qr(`${here}?lang=${phoneLang()}`, here),
      h("p", {}, words.onPhone, h("strong", {}, here.replace(/^https?:\/\//, ""))),
    ),
    h("section", {}, h("h2", {}, words.need), h("ul", {}, ...words.needs.map((need) => h("li", {}, need)))),
    h(
      "section",
      {},
      h("h2", {}, words.setUp),
      h(
        "ol",
        {},
        h("li", {}, words.docker, " ", h("a", { href: DOCKER }, "docs.docker.com")),
        h(
          "li",
          {},
          words.start,
          " ",
          SOURCE ? h("a", { href: `${SOURCE}#play` }, words.github) : h("strong", {}, words.soon),
        ),
        h("li", {}, words.open, h("strong", { class: "type" }, "http://192.168.1.20:5173")),
      ),
      h("p", {}, words.app),
    ),
  ),
);
