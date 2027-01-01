# THT CRM — site

The browser half of the CRM, published with GitHub Pages. Merging to `main` publishes, so treat every merge as going
straight to production. This repository is public: no keys, no customer data, no names or amounts in files, commit
messages or pull requests. Last checked against the code: 1 January 2027.

## Release

```bash
git switch -c my-change        # work, commit
git push -u origin my-change
./deploy.sh "what changed"     # runs the checks and opens the pull request
```

Merge when the check is green. The publish job builds a folder with only what a browser needs and stamps this
commit's time as the cache token, so nobody bumps tokens by hand; `version.json` makes open tabs reload.
`deploy.sh` never commits, resets, merges or pushes to `main`; it refuses when work is uncommitted or unpushed.
Roll back with a pull request that reverts the change.

## Layout

| Path | What |
|---|---|
| `index.html`, `css/` | the shell and styles |
| `js/` | ES modules, no framework, no build step for development |
| `data/geo/` | county outlines for the maps |
| `scripts/` | checks, tests and the publish build (`verify.mjs` lists every check) |

Starting points in `js/`: `render.js` (screen), `deals.js` (board actions), `deal-modal.js` (card),
`cold-calling-tab.js`, `lead-tracker.js`, `settings.js`, `api.js` (database calls), `app.js` and `state.js`
(state), `auth.js` (sign-in and roles).

Only what `PUBLISH` in `scripts/build-site.mjs` covers is published. Every file in git is in `PUBLISH` or in
`NOT_PUBLISHED`; `scripts/check-site.mjs` fails on any other, so a new folder or kind of file is decided once.

## Server side is elsewhere

Database, permissions, scheduled jobs and functions are in the private backend repository. Nothing here can change
them, and a change to a table or a permission starts there.

## Rules

- Sign-in is Google through Supabase Auth. Roles: `admin`, `employee`, `sdr`; there is no client role. Check every
  change for all three. The database decides what each may read and write; the screen only follows.
- Keep the `?v=` token on every module import. The same module imported with and without it is loaded twice.
- Anything from the database or a lead is escaped before it goes into HTML (`esc`, `jsArg`).
- A read that can exceed 1,000 rows is read in pages (`selectAllPages` in `paging.js`).
- A failed save is shown to the person; a failed read is not "nothing there".
- Buttons that send or bill stay disabled while the request runs; the server refuses a repeat.
- Functions set on `window` are called from `onclick` text: renaming one breaks the button without any import error.

## Checks

```bash
node scripts/verify.mjs        # the same list CI runs
```

End-to-end tests against a local database live in the backend repository (`e2e/`).
