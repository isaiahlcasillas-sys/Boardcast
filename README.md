# Boardcast

Play a digital Commander deck at a paper table. Your iPhone holds your deck, hand and controls. Your iPad is the playmat: it shows your battlefield, and with table controls on you can tap, untap and change counters there.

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

## Importing from Moxfield

Copy the deck's link in Safari, paste it under **Moxfield link**, and tap **Import from Moxfield**.

One-step import needs access approved by Moxfield, which gives each approved app its own User-Agent. Until the server has one, use the other way: in Moxfield choose **Export → Copy for Moxfield**, then paste under **Paste deck export**. If the export doesn't mark your commander, pick it on the next screen. Private decks always need the export.

Once Moxfield approves you, add the User-Agent in Render under **Environment** as `MOXFIELD_USER_AGENT`, exactly as they sent it, and redeploy. Treat it like a password: don't put it in this repository. At home, set it when you start the server:

```bash
MOXFIELD_USER_AGENT='what Moxfield sent you' npm start
```

The deck's link is saved with it on the phone. **Open deck in Moxfield** is in the game menu and on the import screen.

## Pairing

The first time you open Boardcast on a device, it asks whether that device is your **Hand** or the **Board**. Start with either one, and scan the code it shows with the other device's Camera app.

- **Board first:** scan the iPad's code with your iPhone, then choose **Connect with table controls** for your own iPad, or **Connect view only**.
- **Hand first:** scan the iPhone's code with your iPad. To tap and untap cards on the iPad, choose **Table controls → Enable table controls** before you scan.

The board appears when you start a game on the phone. Both devices remember their role and connection for later games. To add another screen, tap **Board: Synced** at the top of the phone. **View only** is right for anyone else's screen.

**Turn off table controls** cancels the table link, and **Make a new board link** cancels both. To choose again, use **Use this device as the board** in the phone's game menu, or open the address with `/?choose` at the end.

## Playing on the iPad

- **Touch a card** to tap or untap it. In a pile, that's one card per touch. **Read** opens it instead.
- **Select cards** lets you touch several, then **Tap**, **Untap** or change a counter. Touch a pile again to take one more from it.
- **Lock board** before you pass the iPad around. Touching a card then only opens it to read. Hold **Hold to unlock** for a second to go back.
- **Layout** lets you drag cards, and nothing taps while you do. Attached cards move with their target. **Fit board** zooms to fit, and **Reset layout** goes back to automatic rows. Positions are kept on that iPad, across reloads.

Every touch goes to the phone, which applies it, publishes the board and adds it to Undo. **So the phone has to be awake with Boardcast open.** On the hosted version it stays awake by itself; on home Wi-Fi, set its Auto-Lock to Never. If it can't confirm a touch within a few seconds, the iPad says so. A touch that is too old is dropped, never applied late.

Don't use a Private Browsing tab on the phone: the game is stored in Safari and would be lost.

## Good to know

- **Undo** covers every game action, up to 80 steps. It doesn't bring back a reveal you ended, and it can't make the table forget what it saw. A quick burst of life taps counts as one step.
- **Search** never shuffles by itself. Close with **Shuffle and close**, or turn on **Then shuffle library** before moving a card.
- **Library tools:** tap **Library** on the phone to draw, scry, surveil, look, mill, reveal or move cards from the top or bottom. **Cascade / Discover** and **Card of a type** reveal cards on the iPad until one fits; nothing moves until you choose where they go. **Keep top card visible** shows the top card to only you, or to everyone.
- **Full screen:** the iPad's bottom bar has a **Full screen** button where the browser supports it.
- **Ordering:** cards selected for the library go in the order you tap them, with number 1 nearest the top.
- **Commander tax** goes up when you cast from the command zone. Fix a miscount by tapping your life total.
- **Equipment and Auras:** the phone asks what to attach them to as they enter the battlefield. To move or detach one later, tap it under **Battlefield**.
- **Eriette:** use **+ Token → Opponent's card I control** to show a permanent you took, then attach your Aura to it. Or leave a public note such as "on Alex's Sol Ring".
- Planeswalkers enter with their printed loyalty. Nothing else is automatic.

## Privacy

- The phone keeps the private game in IndexedDB. `src/game/project.ts` builds the public board field by field, and `shared/snapshot.ts` makes the server reject anything with a missing or extra field.
- A face-down card is sent with a fixed label and a random ID that changes whenever the card moves, so it can't be traced.
- Link keys come after `#`, which browsers don't send in requests or referrers. The board key can only read. The table key can only ask for taps, untaps and counter changes, and is refused everywhere else. The phone's key can only write, and the room ID is derived from it, so someone with the board link can't take over the room after a restart.
- The code a board shows contains only a one-time secret: scanning it lets a phone offer that screen a board, and gives access to nothing. The iPad stores only its role, its board link, card positions under random IDs, and whether it's locked.
- Rooms live in server memory for up to a day after last use. There is no database, analytics or request logging. A Moxfield import passes through the server without being stored or logged, and the iPad never gets the deck link, name or list. Card lookups go straight from the phone to Scryfall, and both devices load images from Scryfall.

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
