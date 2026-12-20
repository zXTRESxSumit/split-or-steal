# BACKSTAB — Split or Steal: Country vs. Country

Simple enough to explain in **one tweet**:
> **Split or Steal — Country vs. Country.** 3 escalating rounds (`100 → 200 → 400`). One tap. Zero typing.

## Run Locally
```powershell
node server.mjs
```
Open `http://localhost:3060` in your browser.

## Features
- **Instant understanding:** Both Split = ½ each · Steal vs Split = ALL · Both Steal = 0.
- **3 escalating rounds** (`100` → `200` → `400` pts) with a `"STOLE LAST ROUND!"` grudge indicator.
- **4 one-tap bluff emotes** (zero typing, works in every language).
- **Live Karma Stamps** (`😇 Rookie`, `😇 3 Splits in a row`, `🗡️ Stole last 3`).
- **Real-time `?vs=` Friend Duels** via Server-Sent Events (SSE) — live bluff bubbles + simultaneous reveal!
- **World Betrayal Board:** Toggle `Biggest Backstabbers` vs `Most Trustworthy` + `Who Betrays Whom` rivalries.
- **Shareable `1200×630` PNG Result Card** + **1-click Post to X**.

*(Note: Seeded country counts in `public/data.js` are placeholder starting values for local preview—reset them to zero before public launch so every number is 100% real player data.)*
