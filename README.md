# QR Ticketing on Cloudflare Workers

Ticket sales with single-use QR codes, a console for organizers and a door scanner that keeps working without signal. Runs on Cloudflare Workers + D1 on the free plan.

Originally built for a regional festival in Chihuahua, Mexico. This public copy replaces the event's name, branding and prices with sample data ("Demo Fest"). The UI is in Spanish.

## What it does

| Route | Who | What for |
| --- | --- | --- |
| `/` | public | Pick tickets and reserve them |
| `/compra/<key>` | buyer | See their tickets; the QR appears once payment is confirmed |
| `/admin` | organizers (one user each) | Mark payments, edit prices, capacity and hours, import tickets sold on another platform, export CSV |
| `/acceso` | door staff | Scan QR codes; keeps working offline |

## Highlights

- **Signed, single-use QR codes.** Each QR is signed with Ed25519; the private key lives only in the Worker. One entry per ticket is enforced by the database's primary key.
- **No overselling.** A database trigger (`boletos_cupo`) rejects a ticket once a type is sold out, counting paid orders and unexpired reservations.
- **Offline door scanner.** The scanner verifies signatures locally, syncs only changes every minute and the full list every half hour, so the door keeps working when signal drops.
- **Audit trail.** Each organizer signs in with their own user, and the console logs who marked each payment and who made each change.
- **Built for the free plan.** Pages are static files and the QR is drawn on the buyer's phone (10 ms CPU per request); scanner sync runs in batches of 15 and imports in chunks of 5 (50 D1 queries per request).

## Security

| Threat | Defense | Where |
| --- | --- | --- |
| Another site sends requests riding an organizer's Basic-auth session (CSRF) | Every `POST /api/*` must be `application/json` from the same origin (`Origin` / `Sec-Fetch-Site`), otherwise 403 | `worker/seguridad.ts` |
| Password guessing on `/admin` and `/acceso` | 10 failures in 15 minutes from one IP → 429 until the window passes; passwords are generated at random by the setup scripts | `worker/candado.ts`, `migrations/0003_seguridad.sql`, `scripts/contrasena.mjs` |
| Bots reserving all the capacity | Per IP: 3 attempts per minute and 12 per day; one pending order per phone number; optional Cloudflare Turnstile captcha | `worker/ventas.ts`, `worker/captcha.ts`, `src/Captcha.tsx` |
| Attendee names and ticket codes on door staff phones | The offline list is only served from one day before the first entry until 6 hours after closing; afterwards the scanner wipes its copy (once pending entries are synced) | `compartido/ventana.ts`, `worker/acceso.ts`, `src/Escaner.tsx` |
| A forwarded CSV leaking buyers' private links | The export no longer includes each order's secret `/compra/<key>` link | `worker/admin.ts` |
| Script injection and clickjacking | Content-Security-Policy, `X-Frame-Options: DENY`, HSTS, `nosniff` and `no-referrer` on pages and API | `public/_headers`, `worker/seguridad.ts` |

`scripts/prueba-seguridad.sh` runs 24 checks against the local server (CSRF, brute force, hoarding, sensitive data, headers):

```sh
npm run dev
bash scripts/prueba-seguridad.sh http://localhost:3002
```

To turn on the captcha, create a Turnstile widget in the Cloudflare dashboard and load its keys with `npx wrangler secret put TURNSTILE_SITIO` and `npx wrangler secret put TURNSTILE_SECRETO`. For local testing, Cloudflare's test keys work in `.dev.vars` (`1x00000000000000000000AA` / `1x0000000000000000000000000000000AA`).

## Run locally

```sh
npm install
npm run dev     # http://localhost:3002 with a local D1 database and test values in .dev.vars
npm run tipos   # type-check the browser app and the Worker
```

`.dev.vars` is created automatically with test keys and passwords, plus a clock that pretends it is 4:30 pm on event day (localhost only).

## Deploy (once)

Short version: `npx wrangler login`, then `npm run publicar`. The script runs the steps below in order, skips what is already done, asks for the usernames and generates random passwords (shown once).

Step by step:

1. Sign in to Cloudflare: `npx wrangler login`.
2. Create the database: `npx wrangler d1 create boletos-demo`, and copy the `database_id` it prints into `wrangler.jsonc`.
3. Load the signing keys: `npm run llaves`. Once per event: changing them invalidates every QR already issued.
4. Load usernames and long random passwords, each with `npx wrangler secret put <NAME>`: `ADMIN_USUARIO`, `ADMIN_PASSWORD`, `ACCESO_USUARIO`, `ACCESO_PASSWORD`.
5. Publish: `npm run deploy` (builds, applies migrations to the remote database and uploads the Worker).

## Organizers

```sh
npm run organizador -- agregar carlos   # generates a random password and shows it once
npm run organizador -- quitar carlos
npm run organizador -- lista
```

## Where each rule lives

- Single use: primary key of `entradas` (`migrations/0001_esquema_inicial.sql`).
- No overselling: `boletos_cupo` trigger in the same migration.
- Mark as paid: only `marcarPagada()` in `worker/ventas.ts`; that is where online payment will connect.
- Event data: `compartido/evento.ts` and the ticket-type rows in the migration.

---

Built by Jaime Chávez with AI-assisted development (Claude Code).
