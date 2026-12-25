import type { MenuCommand } from "@gamerr/kit";
import { badge, h } from "../shared/dom.ts";
import party from "../shared/party.json";
import { phoneLang, text } from "./language.ts";
import type { Portrait } from "./portrait.ts";

let current: Picker | undefined;

export function clearPicker() {
  current?.dispose();
  current = undefined;
}

/** The lobby is rebuilt on each vote. Keep its preview, scroll position and open dialog. */
export function avatarButton(seat: number, id: string, send: (m: MenuCommand) => void) {
  if (!current || current.seat !== seat || current.lang !== phoneLang()) {
    clearPicker();
    current = new Picker(seat, send);
  }
  if (current.id !== id) current.show(id);
  return current.button;
}

class Picker {
  readonly seat: number;
  readonly lang = phoneLang();
  readonly button: HTMLElement;
  id = "";
  private readonly dialog = document.createElement("dialog");
  private readonly canvas = document.createElement("canvas");
  private readonly tiles = new Map<string, HTMLCanvasElement>();
  private readonly preview = h("div", { class: "avatar-stage" });
  private readonly title = h("h2", { "aria-live": "polite" });
  private readonly label = h("strong");
  private readonly choices = [...party.characters, { id: "original", name: text().originalShape }];
  private readonly buttons: HTMLElement[];
  private portrait?: Portrait;
  private disposed = false;

  constructor(seat: number, send: (m: MenuCommand) => void) {
    this.seat = seat;
    const choose = (id: string) => {
      this.show(id);
      send({ do: "avatar", id });
    };
    const step = (direction: number) => {
      const index = this.choices.findIndex((c) => c.id === this.id);
      choose(this.choices[(index + direction + this.choices.length) % this.choices.length]!.id);
    };
    this.buttons = this.choices.map(({ id, name }) => {
      const original = id === "original";
      const tile = document.createElement("canvas");
      tile.width = tile.height = 128;
      if (!original) this.tiles.set(id, tile);
      return h(
        "button",
        {
          type: "button",
          class: original ? "avatar-original" : "avatar-tile",
          click: () => choose(id),
          "aria-label": name,
        },
        original ? (badge(seat) as Node) : tile,
        h("span", {}, name),
      );
    });
    const arrow = (dir: number, label: string) =>
      h("button", { class: "avatar-step", "aria-label": label, click: () => step(dir) }, dir < 0 ? "‹" : "›");
    const stage = h(
      "div",
      { class: "avatar-spot" },
      arrow(-1, text().prevAvatar),
      this.preview,
      arrow(1, text().nextAvatar),
    );
    let start = 0;
    this.preview.addEventListener("pointerdown", (e) => {
      start = e.clientX;
      this.preview.setPointerCapture(e.pointerId);
    });
    this.preview.addEventListener("pointerup", (e) => {
      const dx = e.clientX - start;
      if (Math.abs(dx) > 36) step(dx < 0 ? 1 : -1);
      else this.show(this.id);
    });
    this.dialog.className = "avatar-dialog";
    this.dialog.setAttribute("aria-label", text().avatar);
    this.dialog.append(
      h(
        "div",
        { class: "avatar-panel" },
        h(
          "div",
          { class: "avatar-heading" },
          h("h1", {}, text().avatar),
          h("button", { class: "avatar-done", click: () => this.dialog.close() }, text().done),
        ),
        h("div", { class: "avatar-hero" }, stage, this.title),
        h("div", { class: "avatar-grid" }, ...this.buttons),
      ),
    );
    this.canvas.setAttribute("aria-hidden", "true");
    this.button = h(
      "button",
      {
        class: "avatar-choice",
        "aria-haspopup": "dialog",
        click: () => {
          this.preview.append(this.canvas);
          this.dialog.showModal();
          void this.portrait?.tiles(this.tiles);
        },
      },
      this.canvas,
      h("span", {}, text().avatar, this.label),
      h("b", { "aria-hidden": "true" }, "›"),
    );
    this.dialog.addEventListener("close", () => {
      if (!this.disposed && !this.dialog.open) this.button.prepend(this.canvas);
    });
    document.body.append(this.dialog);
    // The text buttons still work on phones that cannot draw WebGL.
    void import("./portrait.ts")
      .then(({ Portrait }) => {
        if (this.disposed) return;
        this.portrait = new Portrait(this.canvas, seat);
        void this.portrait.show(this.id);
        if (this.dialog.open) void this.portrait.tiles(this.tiles);
      })
      .catch(() => {
        this.canvas.hidden = true;
        this.dialog.classList.add("no-preview");
      });
  }

  show(id: string) {
    this.id = id;
    this.choices.forEach((c, i) => {
      this.buttons[i]!.setAttribute("aria-pressed", String(c.id === id));
      if (c.id === id) this.label.textContent = this.title.textContent = c.name;
    });
    void this.portrait?.show(id);
  }

  dispose() {
    this.disposed = true;
    this.dialog.close();
    this.dialog.remove();
    this.portrait?.dispose();
  }
}
