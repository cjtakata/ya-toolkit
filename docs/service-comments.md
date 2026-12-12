# Comments on services

A service's page has three tabs: Order, Team and **Comments**. Leaders and
anyone on the service can leave comments there, @mention people or a whole
team, reply, and like.

Code: `src/components/ServiceComments.jsx` (the tab, the box to write, the
threads), `src/components/serviceComments.js` (who can be mentioned, threads,
counts), `api/_lib/serviceComments.js` (saving, mentions, pushes, bulk
delete), `api/_lib/push.js` ("Service comments": storage and unread rules),
routes in `api/notes.js`.

## What it does

- A comment is about **the whole service** or **one item** in the order (the
  "About" picker). Items with comments show a count in the Order list, and an
  item's sheet lists its comments with a box to add one.
- **One level of replies.** A reply is about the same item as the comment it
  answers.
- **Like** any comment. **Edit or delete your own.** Toolkit admins can delete
  any. Deleting a comment deletes its replies.
- **@mentions:** a team on this service (`@Band` reaches everyone on Band
  this service who hasn't declined), anyone on the service, or any YA leader.
  View-only accounts can mention people, not whole teams.

## Who hears about it

| Who | Push | Home row | Clears when |
|-----|------|----------|-------------|
| Someone @mentioned, or on an @mentioned team | Right away | "Tyler mentioned you / Band on Thu, Dec 17" | They open that service's Comments tab |
| The author of the comment a reply answers | Right away | "Tyler replied to you on…" | Same |
| Everyone else scheduled on the service (not declined, not the author) | None | "3 new comments on Thu, Dec 17" | Same, or 7 days pass |

No texts. Each row counts once in the app-icon badge (docs/needs-you.md).

## Where it's kept

Only in the Toolkit's private Vercel Blob store, never in Planning Center
(its plan and item notes have no threads, replies, likes or mentions, and
Planning Center Chat has no API). Each comment shows the leader's real name.

Everything sits under one prefix and every record has a `type`:

| Path | What | type |
|------|------|------|
| `service-comments/plans/<planId>.json` | One service's comments | file `service-comments`; each comment `service-comment` |
| `service-comments/index.json` | Recent comments per service, for "new comments" | `service-comments-index` |
| `service-comments/seen/<pcoId>.json` | When each person last opened each service's Comments tab | `service-comments-seen` |
| `mentions/<pcoId>.json` (shared with guest mentions) | Unread service mentions and replies | each entry `type: 'service-comment'`, `kind: 'svc-mention'` |

## Bulk delete

Every service comment can be removed at once, without touching guest notes or
guest mentions:

- **From the app's API (Toolkit admins only):** while signed in, POST
  `/api/notes` with `{ "action": "svc-purge" }` to see how many files,
  comments and unread entries a delete would remove (nothing is deleted).
  Send `{ "action": "svc-purge", "confirm": "DELETE ALL SERVICE COMMENTS" }`
  to delete them all. From the browser console on the Toolkit:

  ```js
  await (await fetch('/api/notes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'svc-purge' }) })).json()
  ```

- **By hand in Vercel:** delete everything under `service-comments/` in the
  project's Blob store. Leftover service rows in people's `mentions/` files
  then open an empty Comments tab and clear when tapped; the API way above
  removes those too.

There's no undo for a bulk delete.
