import { actions } from "./pane-controls.js";
import { homedir } from "node:os";
import { writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { atomicFile, outside } from "./storage.js";
export const defaults = {
    theme: "inherit",
    layout: "unified",
    wrap: true,
    numbers: true,
    sidebar: true,
    explanations: false,
    foldContext: true,
    filesExpanded: true,
    restore: true,
    bindings: {},
};
export function preferences(root) {
    const dir = resolve(process.env.XDG_CONFIG_HOME || resolve(homedir(), ".config"), "pear-review"), file = resolve(dir, "preferences.json");
    let value = { ...defaults }, error = "", disk, readable;
    try {
        outside(dir, root);
        const check = (readable = atomicFile(file));
        if (check.raw !== undefined) {
            const p = JSON.parse(check.raw);
            if (p?.version !== 1)
                throw Error("Unsupported preferences version");
            for (const k of Object.keys(p)) {
                if (k === "version")
                    continue;
                if (k === "bindings") {
                    if (!p.bindings ||
                        typeof p.bindings !== "object" ||
                        Array.isArray(p.bindings) ||
                        Object.entries(p.bindings).some(([name, key]) => !/^alt\+[a-z]$/.test(name) ||
                            (key !== "A" && key !== "t" && !actions.some((a) => a[2] === key))))
                        throw Error("Invalid bindings: use alt+a through alt+z mapped to an action shortcut");
                    // An alias for the retired discussion pane must not invalidate other preferences.
                    p.bindings = Object.fromEntries(Object.entries(p.bindings).filter(([, key]) => key !== "t" && key !== "A"));
                    continue;
                }
                if (!Object.hasOwn(defaults, k) ||
                    typeof p[k] !== typeof defaults[k] ||
                    (k === "layout" && !["unified", "split"].includes(p[k])))
                    throw Error(`Invalid preference ${k}`);
            }
            const { version, ...saved } = p;
            value = { ...defaults, ...saved };
        }
        disk = check;
    }
    catch (e) {
        error = `${e}; left untouched: ${file}`;
    }
    return {
        file,
        get error() {
            return error;
        },
        get value() {
            return value;
        },
        reset() {
            if (disk) {
                this.save({ ...defaults });
                return "";
            }
            if (readable?.raw === undefined)
                throw Error(error);
            const backup = file + ".invalid-" + randomUUID();
            writeFileSync(backup, readable.raw, { mode: 0o600, flag: "wx" });
            readable.write(JSON.stringify({ version: 1, ...defaults }, null, 2) + "\n");
            disk = readable;
            value = { ...defaults };
            error = "";
            return backup;
        },
        save(next) {
            if (!disk)
                throw Error(error);
            disk.write(JSON.stringify({ version: 1, ...next }, null, 2) + "\n");
            value = next;
        },
    };
}
