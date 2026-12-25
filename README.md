# Boardcast

Play a digital Commander deck at a paper table. Your iPhone holds your deck, hand and controls. Your iPad shows the table your battlefield and can't change anything.

Needs Node 22.12 or newer.

| Command | What it does |
| --- | --- |
| `npm run dev` | Development server with live reload |
| `npm run build` | Type-check and build into `dist/` |
| `npm start` | Run the built app (`PORT` sets the port, default 3000) |
| `npm test` | Unit, privacy, server and sync tests |
| `npm run test:e2e` | Browser tests with separate phone and iPad contexts (see below) |

## 1. Test at home on the same Wi-Fi

```bash
npm ci
```

```bash
npm run build
```

```bash
npm start
```

The server listens on `0.0.0.0` and prints its addresses. On **both** devices, use the Mac's LAN address, in this form:

```
http://192.168.1.23:3000
```

Not `localhost`, which would mean the phone itself. To look the address up, run:

```bash
ipconfig getifaddr en0
```

If the devices can't connect, allow incoming connections for Node in the macOS firewall, and check that neither device is on a guest network. The Mac has to stay awake.

Home Wi-Fi uses plain HTTP, so Safari turns some things off: the iPad can't keep itself awake (set Auto-Lock to Never), and the phone can't reload the page while the server is down. The hosted version has both.

## 2. Bring just the phone and iPad

Deploy once to [Render](https://render.com), and then no Mac is needed. The phone and iPad can be on different networks.

1. Sign in to Render with GitHub.
2. Choose **New → Blueprint**, pick this repository and the branch with this code, and apply. `render.yaml` supplies everything below.
3. When the deploy finishes, open the `https://….onrender.com` address on the phone.

To set it up by hand, choose **New → Web Service** with these settings:

| Setting | Value |
| --- | --- |
| Runtime | Node |
| Build command | `npm ci --include=dev && npm run build` |
| Start command | `npm start` |
| Health check path | `/api/health` |
| Environment | `NODE_VERSION` = `22` (Render sets `PORT` itself) |
| Instances | 1 |

Free Render services sleep after about 15 minutes without traffic and take around a minute to wake. An open board keeps it awake. Open the address a few minutes before you play. If it does sleep or restart, the phone restores the room and the iPad's link keeps working.

A game started on the LAN address doesn't carry over to the hosted address, because Safari stores them separately. Import your deck on the address you'll play on.

## Pairing

1. On the phone, import a deck and tap **Create game**.
2. Tap **Board: Synced** at the top (or **Open or copy the iPad board link** under your opening hand).
3. Get the link to the iPad: scan the QR code with its camera, or copy the link and paste it (Universal Clipboard, Messages, AirDrop).

The same link works for later games. **Make a new board link** cancels the old one.

Don't use a Private Browsing tab on the phone: the game is stored in Safari and would be lost.

## Good to know

- **Undo** covers every game action, up to 80 steps. It doesn't bring back a reveal you ended, and it can't make the table forget what it saw. A quick burst of life taps counts as one step.
- **Search** never shuffles by itself. Close with **Shuffle and close**, or turn on **Then shuffle library** before moving a card.
- **Ordering:** cards selected for the library go in the order you tap them, with number 1 nearest the top.
- **Commander tax** goes up when you cast from the command zone. Fix a miscount by tapping your life total.
- **Eriette:** use **+ Token → Opponent's card I control** to show a permanent you took, then attach your Aura to it. Or leave a public note such as "on Alex's Sol Ring".
- Planeswalkers enter with their printed loyalty. Nothing else is automatic.

## Privacy

- The phone keeps the private game in IndexedDB. `src/game/project.ts` builds the public board field by field, and `shared/snapshot.ts` makes the server reject anything with a missing or extra field.
- A face-down card is sent with a fixed label and a random ID that changes whenever the card moves, so it can't be traced.
- The board link's key comes after `#`, which browsers don't send in requests or referrers. It can only read. The phone's key can only write, and the room ID is derived from it, so someone with the board link can't take over the room after a restart.
- Rooms live in server memory for up to a day after last use. There is no database, analytics or request logging. Card lookups go straight from the phone to Scryfall, and both devices load images from Scryfall.

## Browser tests

`npm run test:e2e` needs Playwright, which isn't a dependency, and internet access for Scryfall. To install it once:

```bash
npm install --no-save playwright && npx playwright install chromium webkit
```

To run the same tests in WebKit, the engine closest to Safari:

```bash
BROWSER=webkit npm run test:e2e
```

Card data and images come from [Scryfall](https://scryfall.com). Boardcast is unofficial fan content, not approved by Wizards of the Coast.
