::slide{layout=section toc="Reuse"}

# Includes, components and the table of contents

---

# Splitting files (`::include`)

This section lives in `sections/reuse.md` and is pulled into the deck with `::include{src=sections/reuse.md}`.

- Included files may contain `---` and expand into several slides
- Relative paths resolve against the included file (images too)
- Warnings point at the included file and line

---

# Components

`components/quote.md` is a logic-less template written in Markdown.

:::quote{by="Alan Kay"}
The best way to predict the future is to invent it.
:::/quote

The table of contents slides are the built-in `::agenda`, inserted before each section by the `insert:` rule in the frontmatter. {.caption}
