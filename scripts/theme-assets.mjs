// Regenerate the shipped color data after upgrading the pinned @shikijs/themes.
// Shiki modules include token grammars/colors Pear doesn't need at runtime.
import { writeFileSync } from "node:fs";
import { themeNames } from "@shikijs/themes";
const keys = [
  "editor.background",
  "editor.foreground",
  "focusBorder",
  ...["Blue", "Yellow", "Magenta", "Green", "Red", "Cyan"].map(
    (k) => "terminal.ansi" + k,
  ),
];
const assets = await Promise.all(
  themeNames.map(async (id) => {
    const { default: t } = await import("@shikijs/themes/" + id);
    if (t.name !== id) throw Error("Unexpected theme ID: " + t.name);
    const colors = { ...t.colors };
    colors["editor.foreground"] ??=
      colors["terminal.foreground"] ?? colors.foreground;
    return {
      name: id,
      displayName: t.displayName,
      type: t.type,
      colors: Object.fromEntries(
        keys
          .filter((k) => typeof colors[k] === "string")
          .map((k) => [k, colors[k]]),
      ),
    };
  }),
);
writeFileSync(
  new URL("../src/theme-assets.json", import.meta.url),
  JSON.stringify(assets, null, 2) + "\n",
);
