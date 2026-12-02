---
theme: %%THEME%%
title: %%TITLE%%
author: %%AUTHOR%%
date: %%DATE%%
size: 16:9
%%PLUGINS%%# Insert a table of contents before every section (delete if not wanted)
insert:
  - before: { layout: section }
    slide: { layout: agenda }
    body: "::agenda"
---

::slide{layout=title}

# {{title}}

## Subtitle

---

::slide{layout=section toc="Introduction"}

# Introduction

---

# Slide basics

A line with only `---` separates slides. The first heading becomes the title; the rest is the body.

- Bullets. :accent[Character styles] are referred to by name
- Overflowing text is shrunk automatically (fit)
- Math works too: $E = mc^2$

Put the key point in a lead paragraph. {.lead}

::notes[Speaker notes. Press `p` in the presentation to open the presenter view.]

---

::slide{layout=two-col ratio=1:1}

# Two columns

:::left
The left column (the default slot).

- `ratio=2:1` changes the width ratio
:::/left

:::right
:::quote{by="Alan Kay"}
The best way to predict the future is to invent it.
:::/quote
:::/right

---

::slide{layout=section toc="Wrap-up"}

# Wrap-up

---

# Steps and diagrams

:::steps
- Items appear one at a time (→ / Space)
- Export shows every step on one page by default
:::/steps

:::diagram{type=process}
- Write
  edit slides.md
- Check
  make dev (editor) / make doctor
- Export
  make pdf
:::/diagram

---

::slide{layout=statement}

Thank you
