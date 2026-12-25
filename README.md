# Restaurant waitlist

A waitlist and table screen for restaurants. One server runs many restaurants.

- **Guests** scan a QR code at the door, join, and see their place live on their own phone. They can ask for more time, come back later, or leave.
- **Hosts** see the queue and the floor plan side by side. The app suggests which party fits which free table. One tap holds the table and prepares the WhatsApp message.
- **Managers** draw the floor plan, set the rules and message texts, print the QR poster, and connect host tablets.

All screens update in under a second. The app never gives one table to two parties.

## Try it on a laptop

You need Docker.

```sh
docker build -t waitlist .
docker run -d --name waitlist -p 3000:3000 -v waitlist:/data waitlist
```

Open http://localhost:3000 and press **Try the demo**. To use tablets and phones in the same Wi-Fi, open the laptop's network address on all of them, for example http://192.168.1.20:3000.

## Put it online

### Render

`render.yaml` describes the whole setup. In Render choose **New > Blueprint**, pick this repository, and confirm. It creates one paid web service with a 1 GB disk. The database runs inside the app, so there is nothing else to set up.

The free plan does not work for this: it has no disk, so all data is lost when the service sleeps.

### Your own server

Any Linux server with Docker works.

```sh
cp .env.example .env        # fill in the two secrets and your domain
docker compose --profile https up -d --build
```

This starts the app, Postgres, and a web server that gets the https certificate.

Backup: `docker compose exec db pg_dump -U waitlist waitlist > backup.sql`

## Show it to a restaurant

1. Open the site on a tablet and press **Try the demo**. Each demo is its own restaurant in the middle of a busy evening.
2. In **Setup > Restaurant**, type their name and pick their colour.
3. Press the QR button at the top. Let them scan it and join with their own phone.
4. On the tablet, tap the table button in their row. Their phone changes at once.
5. Tap **Send WhatsApp** in the message at the bottom. WhatsApp opens with the text ready.
6. In **Setup > Floor plan**, move and add a few tables to match their room.

**Setup > Restaurant > Start the demo again** brings the busy evening back. Demos are deleted after 7 days.

## WhatsApp

It works in two ways. Each restaurant chooses its own in **Setup > Messages**.

| | Host taps to send | Automatic |
|---|---|---|
| Setup | None | WhatsApp Business account at Meta, four approved templates |
| Sender | The WhatsApp on the host's device | The restaurant's business number |
| Messages | Joined, table ready | Joined, nearly your turn, table ready, reminder |
| Guest answers | Normal chat | Buttons that update the waitlist |

See [docs/whatsapp.md](docs/whatsapp.md) for the automatic setup.

## Settings

All are optional, except `APP_SECRET` when you use Postgres.

| Variable | Meaning |
|---|---|
| `DATABASE_URL` | Postgres address. Without it the app uses a built-in database in `DATA_DIR`. |
| `DATA_DIR` | Folder for the built-in database. `/data` in Docker. |
| `APP_SECRET` | Encrypts WhatsApp access tokens. Never change it later. |
| `PUBLIC_URL` | The https address for QR codes and links. Render sets it by itself. |
| `ALLOW_SIGNUP`, `ALLOW_DEMO` | `false` turns off new restaurants or demos. |
| `DEMO_DAYS` | Days until a demo is deleted. Default 7. |
| `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN` | For automatic WhatsApp messages. |

The built-in database allows one app process. For many restaurants, or more than one app process, use Postgres.

## Support

- Lost password: run `node dist/server/main.js reset-password owner@example.com` inside the running container.
- Health check: `GET /healthz`.

## Development

```sh
npm install
npm run dev        # http://localhost:5173
npm test
npm run typecheck
```

| Folder | Content |
|---|---|
| `shared/` | Table suggestions, wait times and floor plan rules. Used by the server and the screens. |
| `server/` | API, live updates, database, WhatsApp. Start with `app.ts`, then `waitlist.ts`. |
| `web/` | Screens for staff and guests. |

Tests use the built-in database. Set `TEST_DATABASE_URL` to run them on Postgres.
