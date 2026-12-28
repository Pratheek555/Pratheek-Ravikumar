# Pratheek Ravikumar — Portfolio

Personal site for [pratheek.tech](https://pratheek.tech). It covers experience, education, open-source work, selected projects, and a Markdown blog.

## Stack

- React 19, TypeScript, Vite
- Tailwind CSS
- Vercel (static site plus serverless API routes for the blog editor)

## Local development

```bash
npm install
npm run dev
```

The app runs at `http://127.0.0.1:5173`.

```bash
npm run build    # typecheck and production build
npm run preview  # serve the production build
```

## Project layout

| Path | Role |
| --- | --- |
| `src/data.ts` | Profile, experience, education, skills, projects, and open-source entries |
| `src/App.tsx` | Home page layout and project cards |
| `src/content/blog/` | Markdown posts |
| `src/components/` | Blog views and the in-site editor |
| `api/` | Auth and post APIs used by `/blog/write` |

Projects are listed in `selectedWork` inside `src/data.ts`. Each entry has a `name`, `category`, `stack`, `description`, and `href`. GitHub links render as cards without a live site preview.

## Blog editor

`/blog/write` is a password-protected studio that commits Markdown posts to this repository. Copy `.env.example` to `.env.local` (or set the same variables in Vercel) before using it:

- `BLOG_ADMIN_PASSWORD` — login password
- `GITHUB_TOKEN` — fine-grained token with Contents read/write on this repo
- `GITHUB_REPO` — optional, defaults to `Pratheek555/Pratheek-Ravikumar`
- `GITHUB_BRANCH` — optional, defaults to `main`
- `BLOG_SESSION_SECRET` — optional session signing secret

Never commit real secret values.

## Deploy

The site is deployed on Vercel. Pushes to `main` publish to [pratheek.tech](https://pratheek.tech).
