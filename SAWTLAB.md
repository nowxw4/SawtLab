# SawtLab

SawtLab is a changed version of [OpenLabanda.Studio](https://github.com/jayp-st-author/OpenLabanda), from its commit
`78731cb`. It was changed from December 2026 on: the look, the studio's layout, effect cards, the Correct Tune panel,
the grid, the delay test, the install help, accounts and working together, and the public pages. Like the original it is under the GNU AGPL, version 3 or later (see LICENSE).

To run it: `npm ci`, then `npm run dev`. To make the website: `npm run site`.

## Putting it online

`npm run site` makes the folder `../SawtLab-website` for Cloudflare Pages. Its `_worker.js` (from `server/worker.js`)
keeps accounts, songs, revisions and who works on them in an R2 bucket. In the Pages project it needs:

| Setting | Value |
| --- | --- |
| R2 bucket binding `BUCKET` | the bucket |
| Secret `INVITE` | a long code that new people have to type, such as four random words |
| `TOTAL_GB`, optional | when everybody together is stopped; 9 if missing |
| `PERSON_GB`, optional | when one person is stopped; 1 if missing |

Settings count from the next upload on. Without them the site works, without accounts.
`npm run site:try` shows the folder on this computer with storage in memory; its invite code is `try-it`.
