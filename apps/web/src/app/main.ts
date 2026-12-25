import "../shared/base.css";
import "./app.css";
import { text } from "../phone/language.ts";
import { findApp } from "../shared/app.ts";
import { h } from "../shared/dom.ts";
import wordmark from "../shared/wordmark.svg";

/** How the Android TV app gets onto a TV. People open this page on a phone, a computer or the TV itself. */
const words = text().app;
const app = await findApp();

// Whoever types an address without http:// may be sent to https, which a server at home does not have.
const site = location.protocol === "https:" ? location.host : location.origin;
const address = (of: string) => h("strong", { class: "type" }, of);

/** Android without "Mobile" is a TV or a tablet. There the file is wanted right here. */
const onTv = /Android(?!.*Mobile)/.test(navigator.userAgent);
const download =
  app &&
  h(
    "a",
    { class: onTv ? "get first" : "get", href: "/app.apk" },
    words.download,
    h("small", {}, words.version(app.version)),
  );

const steps = h(
  "section",
  {},
  h("h2", {}, words.onTv),
  h("ol", {}, ...words.steps.map((step, i) => h("li", {}, step, i === 1 && address(`${site}/app.apk`)))),
  h("p", {}, words.again),
);

document.title = words.title;
document.body.append(
  h(
    "main",
    {},
    h("img", { src: wordmark, alt: "Sprunki Revansh" }),
    h("h1", {}, words.title),
    ...(app
      ? [
          h("p", {}, words.about),
          ...(onTv ? [download, steps] : [steps, download]),
          h("p", {}, words.others, address(site)),
          h("p", {}, words.phones),
        ]
      : [h("p", {}, words.none, address(site))]),
  ),
);
if (onTv) document.querySelector<HTMLElement>(".get")?.focus();
