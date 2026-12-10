import { VERSION, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  decodeKittyPrintable,
  isKeyRelease,
  parseKey,
  truncateToWidth,
  type Component,
} from "@earendil-works/pi-tui";
import { createScreen } from "../../screen.ts";
import { clean } from "../../diff-pane.ts";
import { piAgent } from "./agent.ts";
import { registerTodoExport, saveTodo, todoPath } from "./todos.ts";

type Screen = Awaited<ReturnType<typeof createScreen>>;
function input(screen: Screen, data: string) {
  if (isKeyRelease(data)) return;
  if (data.startsWith("\x1b[200~")) {
    screen.paste(
      data
        .slice(6)
        .replace(/\x1b\[201~$/, "")
        .replace(/\r\n?/g, "\n"),
    );
    return;
  }
  const parts = parseKey(data)?.toLowerCase().split("+") ?? [];
  const name = parts.pop();
  const ch =
    decodeKittyPrintable(data) ??
    (/^[^\x00-\x1f\x7f]+$/u.test(data) ? data : "");
  screen.handle(ch, {
    name: name === "enter" ? "return" : name,
    ctrl: parts.includes("ctrl"),
    meta: parts.includes("alt"),
    shift: parts.includes("shift"),
  });
}
export function registerPear(pi: ExtensionAPI) {
  registerTodoExport(pi);
  const bind = piAgent(pi);
  let screen: Screen | undefined,
    mounting = false,
    loading = false,
    error = "",
    generation = 0,
    mountId = 0;
  let repaint: (() => void) | undefined, close: (() => void) | undefined;
  let viewInfo: (() => string) | undefined;
  function reset() {
    generation++;
    close?.();
    close = repaint = viewInfo = undefined;
    mounting = loading = false;
    error = "";
    const old = screen;
    screen = undefined;
    old?.dispose();
  }
  pi.on("session_shutdown", reset);
  pi.on("session_tree", reset);
  pi.registerCommand("pear", {
    description: "Open Pear Review here (q returns to Pi)",
    async handler(args, ctx) {
      if (ctx.mode !== "tui" || args.trim()) {
        ctx.ui.notify(
          "Run /pear without arguments in interactive Pi 1.6.0.",
          "error",
        );
        return;
      }
      if (mounting) return;
      const agent = bind(ctx),
        gen = generation,
        id = ++mountId;
      function release() {
        if (gen === generation && id === mountId) {
          mounting = false;
          repaint = close = viewInfo = undefined;
        }
      }
      mounting = true;
      error = "";
      // Do not await the interaction in the slash command: turns outlive this mount.
      void ctx.ui
        .custom<void>((tui, theme, _keys, done) => {
          repaint = () => tui.requestRender();
          close = () => {
            release();
            done();
          };
          if (screen)
            void screen.remount(ctx.cwd).catch((e) => {
              if (gen === generation && id === mountId)
                ctx.ui.notify(`Cannot revalidate Pear: ${e}`, "error");
            });
          else if (!loading) {
            loading = true;
            void createScreen(
              ctx.cwd,
              agent,
              {
                name: "Pi",
                version: VERSION,
                todoPath: todoPath(agent.binding.session),
                saveTodo: (todo) => saveTodo(pi, ctx, todo),
                viewInfo: () => viewInfo?.() ?? "View closed",
              },
              () => {
                if (gen === generation) repaint?.();
              },
              () => {
                if (gen === generation) close?.();
              },
            )
              .then((s) => {
                if (gen === generation) screen = s;
                else s.dispose();
              })
              .catch((e) => {
                if (gen === generation) error = String(e);
              })
              .finally(() => {
                if (gen === generation) {
                  loading = false;
                  repaint?.();
                }
              });
          }
          // The inline dialog keeps its place in Pi's focus stack. Paint the
          // viewport separately: a capturing overlay would cover host prompts.
          const dialog = {
            focused: false,
            capturesViewportInput: true,
            invalidate() {},
            render: () => [],
            handleInput(data: string) {
              if (screen) input(screen, data);
              else if (["q", "escape", "ctrl+c"].includes(parseKey(data) ?? ""))
                close?.();
            },
            dispose() {
              overlay.hide();
              release();
            },
          };
          const surface: Component = {
            invalidate() {},
            render(width) {
              const rows = Math.max(1, tui.terminal.rows);
              if (!screen) {
                const message = theme.fg(
                  error ? "error" : "accent",
                  clean(error || "Pear · capturing changes…") +
                    " · q returns to Pi",
                );
                return [
                  truncateToWidth(message, width),
                  ...Array<string>(rows - 1).fill(""),
                ];
              }
              return screen.frame(width, rows, (s) =>
                process.env.NO_COLOR === undefined ? theme.fg("text", s) : s,
              );
            },
            handleMouse(e) {
              if (
                e.type === "click" &&
                e.button === "left" &&
                screen?.click(e.x + 1, e.y + 1)
              )
                return { handled: true, render: true };
            },
          };
          const overlay = tui.showOverlay(surface, {
            row: 0,
            col: 0,
            width: "100%",
            maxHeight: "100%",
            nonCapturing: true,
            visible: () => dialog.focused,
          });
          viewInfo = () => {
            const bounds = overlay.getBounds();
            const span = bounds
              ? `rows ${bounds.row + 1}–${bounds.row + bounds.height} of ${tui.terminal.rows}`
              : "no painted bounds";
            return `View: viewport overlay · ${tui.mode} · ${span}`;
          };
          return dialog;
        })
        .catch((e) => {
          if (gen === generation)
            ctx.ui.notify(`Cannot open Pear: ${e}`, "error");
        })
        .finally(release);
    },
  });
}
