import type { MenuCommand } from "@gamerr/kit";
import { Band } from "../shared/band.ts";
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
export function avatarButton(seat: number, id: string, muted: boolean, send: (m: MenuCommand) => void) {
  if (!current || current.seat !== seat || current.lang !== phoneLang()) {
    clearPicker();
    current = new Picker(seat, send);
  }
  current.sync(id, muted);
  return current.button;
}

class Picker {
  readonly seat: number;
  readonly lang = phoneLang();
  readonly button: HTMLElement;
  private id = "";
  private confirmed = "";
  private muted = false;
  private ctx?: AudioContext;
  private band?: Band;
  private readonly quiet = () => {
    if (document.hidden) this.band?.stop();
  };
  private readonly dialog = document.createElement("dialog");
  private readonly canvas = document.createElement("canvas");
  private readonly tiles = new Map<string, HTMLCanvasElement>();
  private readonly preview = h("div", { class: "avatar-stage" });
  private readonly title = h("h2", { "aria-live": "polite" });
  private readonly label = h("strong");
  private readonly choices = [...party.characters, { id: "original", name: text().originalShape }];
  private readonly buttons: HTMLElement[];
  private readonly grid = h("div", { class: "avatar-grid" });
  private readonly tabs: HTMLElement[];
  private bank = -1;
  private portrait?: Portrait;
  private disposed = false;

  private group(id: string) {
    const c = party.characters.find((v) => v.id === id);
    return c?.dino !== undefined ? 1 : c?.visitor ? 2 : 0;
  }

  private filter(id: string) {
    const bank = this.group(id);
    if (bank === this.bank) return;
    this.bank = bank;
    this.grid.classList.toggle("wide-tiles", bank === 1);
    this.tabs.forEach((tab, i) => {
      tab.setAttribute("aria-pressed", String(i === bank));
    });
    this.grid.replaceChildren(...this.buttons.filter((_, i) => this.group(this.choices[i]!.id) === bank));
    this.grid.scrollTop = 0;
    this.drawTiles();
  }

  private drawTiles() {
    if (!this.dialog.open) return;
    void this.portrait?.tiles(new Map([...this.tiles].filter(([id]) => this.group(id) === this.bank)));
  }

  constructor(seat: number, send: (m: MenuCommand) => void) {
    this.seat = seat;
    const choose = (id: string) => {
      this.show(id);
      if (this.muted || id === "original") {
        this.band?.stop();
        return;
      }
      if (typeof AudioContext === "undefined") return;
      this.ctx ??= new AudioContext();
      this.band ??= new Band(this.ctx.destination);
      void this.ctx.resume().catch(() => {});
      void this.band.play([id], true).catch(() => this.band?.stop());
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
    this.tabs = ["Vanilla", text().dinosaurs, text().friends].map((label, i) =>
      h(
        "button",
        {
          type: "button",
          click: () => {
            if (this.bank !== i) choose(this.choices.find((c) => this.group(c.id) === i)!.id);
          },
        },
        label,
      ),
    );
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
      else choose(this.id);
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
          h(
            "button",
            { class: "avatar-cancel", click: () => this.dialog.close(), "aria-label": text().cancelAvatar },
            "×",
          ),
          h(
            "button",
            {
              class: "avatar-done",
              click: () => {
                this.confirmed = this.id;
                send({ do: "avatar", id: this.id });
                this.dialog.close();
              },
            },
            text().goAvatar,
          ),
        ),
        h("div", { class: "avatar-hero" }, stage, this.title),
        h("div", { class: "avatar-library" }, h("div", { class: "avatar-tabs" }, ...this.tabs), this.grid),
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
          choose(this.confirmed);
          this.drawTiles();
        },
      },
      this.canvas,
      h("span", {}, text().avatar, this.label),
      h("b", { "aria-hidden": "true" }, "›"),
    );
    document.addEventListener("visibilitychange", this.quiet);
    this.dialog.addEventListener("close", () => {
      if (this.disposed || this.dialog.open) return;
      this.band?.stop();
      this.button.prepend(this.canvas);
      this.show(this.confirmed);
    });
    document.body.append(this.dialog);
    // The text buttons still work on phones that cannot draw WebGL.
    void import("./portrait.ts")
      .then(({ Portrait }) => {
        if (this.disposed) return;
        this.portrait = new Portrait(this.canvas, seat, () => this.band?.seconds ?? null);
        void this.portrait.show(this.id);
        if (this.dialog.open) this.drawTiles();
      })
      .catch(() => {
        this.canvas.hidden = true;
        this.dialog.classList.add("no-preview");
      });
  }

  sync(id: string, muted: boolean) {
    this.muted = muted;
    if (muted) this.band?.stop();
    this.confirmed = id;
    if (!this.dialog.open && this.id !== id) this.show(id);
  }

  private show(id: string) {
    this.id = id;
    this.filter(id);
    this.choices.forEach((c, i) => {
      this.buttons[i]!.setAttribute("aria-pressed", String(c.id === id));
      if (c.id === id) this.label.textContent = this.title.textContent = c.name;
    });
    if (this.dialog.open) {
      const current = this.grid.querySelector<HTMLElement>('[aria-pressed="true"]');
      current?.scrollIntoView({ block: "nearest" });
    }
    void this.portrait?.show(id);
  }

  dispose() {
    this.disposed = true;
    document.removeEventListener("visibilitychange", this.quiet);
    this.band?.stop();
    void this.ctx?.close();
    this.dialog.close();
    this.dialog.remove();
    this.portrait?.dispose();
  }
}
