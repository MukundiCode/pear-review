import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { dirname, join } from "node:path";
import { Type, type Static } from "typebox";
import { Value } from "typebox/value";
import { hash } from "../../git.ts";
import { stateDirectory } from "../../state.ts";
import { atomicFile, outside } from "../../storage.ts";

const entryType = "pear-review:todo";
const S = Type.String();
const Task = Type.Object({
  session: S, root: S, comparison: S, revision: S, pear: S, location: S, text: S,
});
export type ReviewTodo = Omit<Static<typeof Task>, "session">;

export function todoPath(session: string) {
  return join(stateDirectory(), "todos", `${hash(session)}.md`);
}

export function saveTodo(pi: ExtensionAPI, ctx: ExtensionContext, todo: ReviewTodo) {
  const session = ctx.sessionManager.getSessionId();
  const path = todoPath(session);
  outside(dirname(path), todo.root);
  // A custom session entry survives reload without starting a model turn.
  pi.appendEntry(entryType, { ...todo, session });
  return path;
}

const indent = (text: string) => text.replace(/\r\n?/g, "\n").replace(/\n/g, "\n  ");

export function registerTodoExport(pi: ExtensionAPI) {
  pi.on("session_shutdown", (event, ctx) => {
    if (event.reason !== "quit") return;
    const session = ctx.sessionManager.getSessionId();
    const path = todoPath(session);
    const items: { marker: string; body: string }[] = [];
    for (const entry of ctx.sessionManager.getEntries()) {
      if (entry.type !== "custom" || entry.customType !== entryType) continue;
      const todo = entry.data;
      if (!Value.Check(Task, todo) || todo.session !== session) continue;
      outside(dirname(path), todo.root);
      const marker = `<!-- pear-todo:${hash(entry.id)} -->`;
      const body = [
        `- [ ] ${indent(todo.text)}`,
        `  ${indent(todo.location)} · ${indent(todo.pear)}`,
        `  ${indent(todo.root)} · ${indent(todo.comparison)} · ${todo.revision.slice(0, 12)}`,
        `  ${marker}`,
      ].join("\n");
      items.push({ marker, body });
    }
    if (!items.length) return;
    const file = atomicFile(path);
    // Preserve checked boxes and user edits when a session resumes and quits again.
    const additions = items.filter(({ marker }) => !file.raw?.includes(marker));
    if (additions.length) {
      const previous = (file.raw ?? "# Pear Review tasks").trimEnd();
      file.write(previous + "\n\n" + additions.map(t => t.body).join("\n\n") + "\n");
    }
  });
}
