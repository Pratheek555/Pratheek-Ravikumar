---
title: "Starting a blog: notes on building and shipping"
date: 2026-12-07
summary: "Why I added a writing space to my portfolio, what I plan to write about, and how posts are structured here."
tags: [Notes, Web]
---

Building things is usually how I figure out how they work, and writing down what broke—and how it got fixed—helps keep those lessons around longer than a commit message.

I wanted a quiet place directly inside my portfolio to share technical notes without pulling in a heavy CMS or leaving the site's monochrome layout behind.

## What I plan to write about

- **Frontend craft & UI details**: keeping interfaces fast, accessible, and readable without unnecessary bloat.
- **Open-source debugging**: stepping through unfamiliar codebases, isolating edge cases, and sending small fixes upstream.
- **Systems & developer tooling**: practical workflows across containers, deployment pipelines, and local dev environments.

> Good engineering writing feels like sitting next to someone at a whiteboard: clear context, honest trade-offs, and nothing padded out.

## How posts work here

Each article lives as a plain `.md` file inside `src/content/blog/` with a short frontmatter header. Adding a new post only requires dropping a file like this into the folder:

```markdown
---
title: "My post title"
date: 2026-12-07
summary: "A one-sentence overview of what the post covers."
tags: [Engineering, Notes]
---

Write standard Markdown here—headings, lists, tables, and code blocks all render statically with the site's typography and theme.
```

Keeping posts as local Markdown files means everything ships as part of the repository, works in both dark and light mode, and stays easy to maintain over time.
