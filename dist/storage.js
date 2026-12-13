import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync, } from "node:fs";
import { dirname, resolve, sep } from "node:path";
export function outside(dir, root) {
    let parent = dir;
    while (!existsSync(parent))
        parent = resolve(parent, "..");
    const canonical = realpathSync(parent) + dir.slice(parent.length);
    const repository = realpathSync(root);
    if (canonical === repository ||
        canonical.startsWith(repository.endsWith(sep) ? repository : repository + sep))
        throw Error(`Storage directory must be outside the repository: ${dir}`);
}
export function atomicFile(file) {
    const read = () => existsSync(file) ? readFileSync(file, "utf8") : undefined;
    let last = read();
    return {
        raw: last,
        write(next) {
            mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
            const lock = file + ".lock", tmp = file + "." + randomUUID();
            writeFileSync(lock, String(process.pid), { flag: "wx", mode: 0o600 });
            try {
                if (read() !== last)
                    throw Error(`State changed in another session. Reopen before continuing: ${file}`);
                writeFileSync(tmp, next, { flag: "wx", mode: 0o600 });
                renameSync(tmp, file);
                last = next;
            }
            finally {
                if (existsSync(tmp))
                    unlinkSync(tmp);
                unlinkSync(lock);
            }
        },
    };
}
