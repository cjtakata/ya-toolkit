# "Needs you" on Home

The block at the top of Home lists everything waiting on the signed-in leader
right now. No history, no bell: once something is handled it drops off.
Tapping a row opens that guest (a request to serve opens its service's Team
tab, where Accept and Decline are; a service comment opens its service's
Comments tab).

Code: `src/components/needsYou.js` (what's listed and in what order),
`src/components/HomeTab.jsx` (the rows), `api/_lib/push.js` (unread mentions
and crew notes, and service comments), `api/_lib/mentions.js` (`recordCrewNote`),
`api/_lib/serviceComments.js` (comments on services; see docs/service-comments.md).

## What's listed, in this order

| # | Row | Who sees it | Clears when |
|---|-----|-------------|-------------|
| 1 | **Overdue** · "Follow up with Katelyn" or "Katelyn still needs a leader" | Overdue cards you claimed; overdue unclaimed cards in your Home crew (or with no crew yet) | The card is texted, released/re-claimed (clock restarts), snoozed or removed |
| 2 | **Mentioned you** · "Ana mentioned you on Katelyn" | Leaders @mentioned in a note, and every leader of an @mentioned crew | You open that guest |
| 3 | **Service mention or reply** · "Tyler mentioned you on Thu, Dec 17" / "…mentioned Band…" / "Tyler replied to you on…" | Whoever a service comment @mentioned (a person, or everyone on an @mentioned team who hasn't declined), and the author of the comment a reply answers | You open that service's Comments tab |
| 4 | **Asked to serve** · "Asked to serve: Band · Vocals" | Whoever Planning Center sent the request to, for the upcoming YA services (the 8 the Services list shows) | You accept or decline it (in the Toolkit or Planning Center), or the service passes |
| 5 | **Yours to text** · "Text Katelyn" | Cards you claimed that aren't overdue yet | The card is marked texted or released (or it turns overdue and moves to row 1) |
| 6 | **New card** · "Katelyn filled out a card" | Unclaimed cards in your Home crew (or with no crew yet) that aren't overdue yet | Someone claims it (or it turns overdue and moves to row 1) |
| 7 | **New notes** · "Ana left a note on Katelyn" / "3 new notes on Katelyn" | Leaders of the guest's crew, plus admins | You open that guest, or 7 days pass |
| 8 | **New service comments** · "Ana commented on Thu, Dec 17" / "3 new comments on Thu, Dec 17" | Everyone scheduled on that service who hasn't declined, except the author and anyone that comment @mentioned or replied to | You open that service's Comments tab, or 7 days pass |

Within a group: overdue and cards oldest first, requests to serve soonest
service first, mentions, notes and comments newest first.
Six rows show; "Show all" opens the rest. Empty: "You're all caught up."

## The rules behind each row

- **Overdue** is the same rule as the 9 AM reminder push
  (`src/components/overdue.js`): open, not snoozed, and 24 hours or more in its
  step. A claimed card counts from its latest claim; an unclaimed card from when
  it reached Waiting for Claim. A card is listed once: as overdue if it is,
  otherwise as yours to text or new.
- **Your Home crew** is the crew picker on Home. "All crews" shows every
  unclaimed card. Cards someone else claimed are never listed (that's their
  row); nudge them with an @mention.
- **New notes** are notes left on a guest whose Crew field is your crew (or,
  with no Crew set, the crew for their age, as for new guests). Not listed for
  the note's author, or for anyone that note @mentioned (they get the mention
  row instead). Several notes on one guest fold into one row with a count.
  These send no push and no text; they only wait on Home.
- **Service mentions and replies** send a push right away (no texts, no quiet
  hours). **New service comments** send no push: one row per service, with a
  count, and the service's Comments tab shows its comment count highlighted.
  Who's "on the service" is read when the comment is posted.
- **Asked to serve** means Unconfirmed and sent: a penciled-in request that
  Planning Center hasn't sent yet isn't listed, since you haven't been asked.
  A push goes out once per request (`api/_lib/serveAsks.js`). The Services tab
  icon shows the same count, and the service page has Accept and Decline.
- **Admins** (YA_ADMIN_PCO_IDS, else Connor) also get every new note, matching
  "admins hear about everything".

## The badge

The app-icon badge is the same number as the rows: each card row, each mention,
each guest with new notes, each request to serve, each service mention or
reply and each service with new comments counts once. (Pushes read
the requests to serve at most every 5 minutes, so a badge sent with a push can
lag a just-answered request by that much.)

## Not listed (on purpose)

- Guests someone else claimed and hasn't texted (Home's "Claimed by others" list).
- Likes, check-ins, status changes and other history.
