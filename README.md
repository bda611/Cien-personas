# Cien Personas Dijeron

A bilingual (Mexican Spanish / English) survey party game for the family. Everyone plays on their own iPhone from a shared link: no app, no accounts, no host. The full specification is in [SPEC.md](SPEC.md).

## Put it online (free)

The app runs on Vercel and keeps game rooms in an Upstash Redis database. Both have free plans.

The Vercel project `cien-personas` already exists and republishes on every push to this repository's default branch. What's left is the database:

1. In Vercel, open **cien-personas → Storage → Create Database → Upstash → Redis**. Choose the **Free** plan and the **US East (iad1 / N. Virginia)** region, and connect it to the project for all environments.
2. Go to **Deployments → ⋯ on the newest one → Redeploy**, so the app picks up the database.

To start from scratch in another account, first use **Add New → Project** and pick this repository.

Then share **https://cien-personas-ebon.vercel.app**. Links to individual deployments may ask visitors to log in to Vercel.

Until the database is connected the site opens but shows "The database isn't connected yet" when you create a game.

### Environment variables

Connecting the database sets these; you don't type them in.

| Variable | Purpose |
| --- | --- |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | Upstash Redis REST address and token |

`UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` work too, and so does a custom prefix added by Vercel (such as `STORAGE_KV_REST_API_URL`).

## Add your own questions

Everything is in one text file: [`data/questions.txt`](data/questions.txt). You can edit it on github.com, even from a phone; saving to the deployed branch republishes the game.

```
## main cocina
ES: Menciona algo que encuentras en una cocina.
EN: Name something you find in a kitchen.
28 | Refrigerador | Refrigerator | refri, nevera, congelador | fridge, freezer, icebox
25 | Estufa | Stove | horno, parrilla, hornilla | oven, range, burner
…
```

- `## main <id>` is a main-round question, `## fast <id>` a Fast Money question. The id must be unique. Add `mx` after it for Mexican culture and family life.
- Each answer is `points | Spanish | English | Spanish synonyms | English synonyms`.
- 5 to 8 answers, most points first, adding up to exactly 100, with at least one synonym in each language.
- Don't list accents, capitals, articles, plurals or misspellings; the game handles those. Do list different **words** for the same idea.
- The same word can't belong to two answers of one question.

This repository is public, so a curious player could read the answers here. Make it private on GitHub (Settings → General → Danger Zone) if that matters.

If something is off, the build stops, says which line to fix, and the live game stays as it was. To check it yourself: `npm run questions`.

The pack has 64 main questions and 30 Fast Money questions, about a third of each on Mexican culture. All of them, and their point values, were written for this game. No survey was actually taken.

## How it works

```
iPhone (Next.js page)  ──POST action──▶  API function ──▶ rulebook ──▶ Redis
        ▲                                (any number of servers)          │
        └────────── live stream of what this player may see ◀─────────────┘
```

| File | Job |
| --- | --- |
| `lib/engine.ts` | All the rules, as a pure state machine, and `viewFor`, which decides what each phone may see |
| `lib/match.ts` | Answer judging |
| `lib/store.ts` | Redis storage (in-memory when run locally without Redis) |
| `lib/hub.ts` | Applies actions, runs the clocks, pushes updates to connected phones |
| `app/api/[...path]/route.ts` | HTTP endpoints |
| `components/`, `lib/client.ts`, `lib/i18n.ts`, `lib/sound.ts` | Screens, connection handling, every UI string in both languages, synthesized sounds |

**Why Vercel + Redis instead of Supabase, PartyKit or Ably.** Those mainly relay messages between phones, and something still has to own the rules. Here the server owns them and Redis holds the only copy of each room. Every change is a compare-and-swap on the room's version number, so when two phones buzz at once, or two servers see a clock expire, exactly one wins and the other sees the result. Any server can serve any phone, so a restart or a reconnect elsewhere loses nothing. It also needs only the Vercel account and its Upstash add-on, rather than one more service. The closest alternative, Cloudflare Durable Objects (PartyKit), would work well but needs a separate account.

**Clocks** are deadlines stored in the room. Any server with a connected phone advances an expired clock, so a player who drops out never stalls the game. If every phone disconnects, the game waits.

**Live updates** use a streaming HTTP response that is renewed every 4.5 minutes, with automatic reconnection and a plain-request fallback. Phones on the acting player's server update at once, the rest within about 0.4 s.

**Secrets.** Unrevealed answers, points and synonyms never leave the server. Fast Money questions are visible only to Player 1 until that turn ends.

**Privacy.** A room holds display names and game state and is deleted after 6 hours without activity. Each phone remembers its own name, language, mute setting, seat, and which question ids it has seen.

### How answers are judged

In order, stopping at the first match: the same words ignoring accents, capitals, punctuation, articles and plurals; the same words in another order; the same after dropping filler ("ir a la playa" = "playa"); a longer phrase containing a whole multi-word answer; Spanish sound-alikes ("baca" = "vaca"); then typos: one edit for 4–7 letters, two for 8 or more. Real words from the question pack or a list of common words are never treated as typos, so "gato" isn't accepted for "pato".

## Decisions where the spec was open

- **Buzz order** is the order in which buzzes reach Redis, a single point shared by all servers.
- **Face-off:** if both miss, the same two players alternate. After three misses each, the team that buzzed first takes control. If nobody buzzes twice in a row (20 s each), the game picks who answers.
- **Turn order** starts with the teammate after the face-off player.
- **Steal:** the stolen answer's points count toward the round.
- **Ties** play a sudden-death face-off that decides the winner without adding points.
- **Clock at zero:** whatever is typed is sent automatically, and the server allows 0.7 s for it to arrive.
- **Nothing waits forever:** pass-or-play defaults to Play after 15 s, the next round starts after 30 s, and Fast Money picks its own players after 60 s if nobody confirms.
- **Creator offline:** the longest-seated connected player gets the start, next and rematch buttons.
- **Lost seat:** rejoining a started game with the same name as an offline player takes back that seat, for example when the link is reopened in another browser.
- **One-person teams** work; that person plays both Fast Money turns.
- **Fresh questions:** a room doesn't repeat questions until the pack runs out, and the creator's phone remembers recent ones for new rooms.
- **Look:** generic game-show staging (spotlights, bulb-lit board, boxed X's) with papel picado and an original wordmark. No name, logo, lettering, music or set design from any TV show is used.

## Development

```
npm install
npm run dev                  # http://localhost:3000, rooms kept in memory
npm test                     # rules, judging and question pack
npm run build && npm run test:e2e              # everything below, side by side (about 90 s)
npm run test:e2e -- mobile   # just one: fullGame, reconnect, secrets, mobile, fastMoney
```

The end-to-end tests need `redis-server` and Playwright with Chromium. They start two app servers that share one Redis, spread the phones across both, and save screenshots in `test-results/`.

## Free-plan limits

A game uses roughly 15,000 Redis commands an hour per active server, and Upstash's free plan has a monthly allowance (check your plan; 500,000 would be about 15 to 30 hours of play a month). If it runs out, the game stops working until the next month or a paid plan.
