# Pear Review design decisions

## Show pear ownership in the diff gutter

Use the whole-file example in wireframe sheet 2, “Inspect Evidence,” as the reference. A file can contain hunks from several pears. Readers should be able to match each hunk to its pear without repeated titles or badges interrupting the code.

- Give each pear a small themeable color marker beside its title in the pear list. Leave the title itself in the normal text color.
- Draw a one-character vertical bar immediately left of the diff line numbers for the extent of each owned hunk. Match the bar to that pear’s list marker, including when the same pear appears in another file. Leave space outside hunks blank.
- Use `┃` for the active pear and `│` for other pears so the active hunk group is distinguishable in monochrome. Keep `+`/`-` and line selection independent: they describe edits and focus, not ownership.
