# Phone link page

The page people open on their phone to type IPTV details for a TV, desktop or
mobile app ("From phone" / "Add from phone"). It is served as static files at
`https://mimet-baglan.vercel.app` (constant `PHONE_LINK_PAGE` in
`libs/shared/interfaces/src/lib/phone-link.ts`).

- The app shows an 8-letter code (and a QR code with the code in the URL hash).
- The page derives a key and a relay topic from the code, seals the source with
  it and posts it to the public relay (`PHONE_LINK_RELAY`, ntfy.sh). The relay
  only sees ciphertext; the hash never reaches a server.
- The app polls the topic every 5 s, opens the message and answers on
  `<topic>_ok` (`saved`, `received`, `rejected` or `cancelled`).

Build: `pnpm nx build phone-link` writes `apps/phone-link/site/`, which is
committed and deployed as-is (Vercel project `mimet-baglan`, root directory
`apps/phone-link/site`, no build step). Rebuild and commit `site/` after any
change to the page or to `phone-link.ts`.

Local testing: on `localhost` the page accepts `?relay=http://localhost:PORT`.

## Watch sync (`/api/sync`)

The same Vercel project serves `api/sync.js`. Sources are in `api/`; the build
bundles them with `@vercel/blob` into one file, `site/api/sync.js`, because
the Vercel project installs nothing for this folder. The TV, desktop and mobile apps send where films
and episodes were stopped and read what the other devices played; devices of
the same Xtream account find each other through an id derived from the server,
user name and password (client and wire format:
`libs/shared/interfaces/src/lib/watch-sync.ts`). Titles travel sealed.

- Storage: one private Vercel Blob per account (`watch/<id>.json`), store
  `mimet-izleme-sync`, connected to the project (`BLOB_READ_WRITE_TOKEN`).
  Merge rules in `api/_watch-core.js`.
- Budget: Hobby Blob allows about 2,000 writes a month, so the apps push at most
  every 10 minutes while playing and at once when playback stops or the app is
  hidden; the service stops writing an account after 1,200 writes a month.
- Testing: `localStorage['mimet:watch-sync-endpoint']` points an app at a local
  service; automated browsers stay off the real one without it.

## Remote detour (`/api/relay`)

The phone remote talks to the TV through ntfy.sh. When the phone cannot reach
it, or the TV does not answer there, the phone sends the same sealed message
through `api/relay.js`, which passes it on to ntfy.sh, and reads the TV's answers
the same way. The TV needs nothing new. Only the remote's own topics pass.
Tests point the apps elsewhere with localStorage `mimet:relay-detour`.

## Popular titles (`/api/popular`)

`api/popular.js` reads the "popular" browse pages of Rotten Tomatoes (at home,
in theaters, series) and adds Turkish and original names from Wikidata. The TV
and PC home screens keep only the titles their source has. There is no official
API behind it: when the page layout changes, `parseBrowsePage` returns nothing,
the answer is a 502 and the clients show their last list for up to 14 days.
Tests point clients at another address with localStorage
`mimet:popular-endpoint`.
