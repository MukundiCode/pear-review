import bundled from "./theme-assets.json" with { type: "json" };

type Asset = {
  name: string;
  displayName?: string;
  type?: string;
  colors?: Record<string, string | undefined>;
};
const assets: Asset[] = bundled;
export const themes = [
  { id: "inherit", name: "Inherit host/terminal" },
  ...assets.map((t) => ({ id: t.name!, name: t.displayName || t.name! })),
];
function rgb(hex: string) {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
}
function luminance(channels: number[]) {
  return channels.reduce((sum, value, i) => {
    const c = value / 255;
    return (
      sum +
      [0.2126, 0.7152, 0.0722][i] *
        (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
    );
  }, 0);
}
// Editor foregrounds weren't designed for Pear's tinted selection and diff bands.
// Keep the upstream hue unchanged where possible; otherwise shift its brightness.
function legible(fg: string, backgrounds: string[], light: boolean) {
  const start = fg.split(";").map(Number),
    limit = light ? 0 : 255;
  const bands = backgrounds.map((bg) => luminance(bg.split(";").map(Number)));
  for (let step = 0; step < 16; step++) {
    const channels = start.map((n) =>
      Math.round(n + ((limit - n) * step) / 16),
    );
    const y = luminance(channels);
    if (
      bands.every(
        (b) => (Math.max(b, y) + 0.05) / (Math.min(b, y) + 0.05) >= 4.5,
      )
    )
      return channels.join(";");
  }
  return [limit, limit, limit].join(";");
}
function palette(t: Asset) {
  const c = t.colors || {},
    light = t.type === "light";
  const pick = (key: string, backup: string) => {
    const hex = c[key] || "";
    if (/^#[\da-f]{3,4}$/i.test(hex))
      return (
        "#" + [...hex.slice(1, 4)].map((digit) => digit.repeat(2)).join("")
      );
    return /^#[\da-f]{6}([\da-f]{2})?$/i.test(hex) ? hex.slice(0, 7) : backup;
  };
  const base = pick("editor.background", light ? "#ffffff" : "#202020"),
    text = pick("editor.foreground", light ? "#202020" : "#eeeeee");
  const tint = (color: string, weight: number) =>
    rgb(base)
      .map((n, i) => Math.round(n * (1 - weight) + rgb(color)[i] * weight))
      .join(";");
  const ansi = (key: string, fallback: string) =>
    pick("terminal.ansi" + key, fallback);
  const green = ansi("Green", "#39875a"),
    red = ansi("Red", "#c04858");
  const blend = (from: string, to: string, w: number) =>
    rgb(from)
      .map((n, i) => Math.round(n * (1 - w) + rgb(to)[i] * w))
      .join(";");
  const result = {
    addedText: blend(text, green, 0.28),
    deletedText: blend(text, red, 0.28),
    muted: tint(text, 0.8),
    card: tint(text, 0.09),
    input: tint(text, 0.05),
    status: rgb(ansi("Cyan", text)).join(";"),
    background: rgb(base).join(";"),
    text: rgb(text).join(";"),
    panel: tint(text, 0.08),
    border: tint(text, 0.65),
    accent: rgb(pick("focusBorder", ansi("Blue", text))).join(";"),
    selection: tint(text, 0.24),
    add: tint(green, 0.18),
    del: tint(red, 0.18),
    focusAdd: tint(green, 0.37),
    focusDel: tint(red, 0.37),
    owners: ["Blue", "Yellow", "Magenta", "Green", "Red", "Cyan"].map((k) =>
      rgb(ansi(k, text)).join(";"),
    ),
  };
  const panels = [
    result.background,
    result.selection,
    result.panel,
    result.card,
    result.input,
  ];
  result.text = legible(result.text, panels, light);
  result.accent = legible(result.accent, panels, light);
  result.addedText = legible(
    result.addedText,
    [result.background, result.add, result.focusAdd],
    light,
  );
  result.deletedText = legible(
    result.deletedText,
    [result.background, result.del, result.focusDel],
    light,
  );
  return result;
}
const palettes = new Map(assets.map((t) => [t.name, palette(t)]));
export let colors: ReturnType<typeof palette> | undefined;
export function useTheme(id: string) {
  colors = palettes.get(id);
}
// Restore the pane palette after a nested component resets SGR or a terminal erases to EOL.
export function themedRow(line: string) {
  if (!colors || process.env.NO_COLOR !== undefined) return line + "\x1b[K";
  const fg = `\x1b[38;2;${colors.text}m`,
    bg = `\x1b[48;2;${colors.background}m`;
  return (
    fg +
    bg +
    line
      .replaceAll("\x1b[0m", "\x1b[0m" + fg + bg)
      .replaceAll("\x1b[39m", fg)
      .replaceAll("\x1b[49m", bg) +
    "\x1b[K\x1b[0m"
  );
}
