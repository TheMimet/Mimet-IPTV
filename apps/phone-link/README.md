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
