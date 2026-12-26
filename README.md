# Cien Personas Dijeron

A bilingual (Mexican Spanish / English) survey party game for the family. Everyone plays on their own iPhone from a shared link: no app, no accounts, no host. The full specification is in [SPEC.md](SPEC.md).

## Put it online (free)

The app runs on Vercel and keeps game rooms in an Upstash Redis database. Both have free plans.

The Vercel project `cien-personas` already exists and republishes on every push to this repository's default branch. Its database is connected. To set up a new one:

1. Open [vercel.com/marketplace/upstash](https://vercel.com/marketplace/upstash), choose **Redis**, the **Free** plan and the **US East (iad1 / N. Virginia)** region, and connect it to the project for all environments.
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

## What you can do with it

- **Play:** create a game, share the link or QR code, and start. The lobby's **Game settings** choose two teams or everyone together (for one to three people, or anyone who'd rather cooperate), 4 or 2 rounds, normal / relaxed / double answer time, and which questions to use.
- **TV:** open `/tv` on a TV or laptop browser and type the room code. It shows the board, plays the music and reads the questions aloud; the phones buzz and type. Tap or click it once so the browser allows sound. For another game, use **Change code** at the top.
- **"That should count!"** At the end of a round, a team can pick one of its rejected answers and say which answer it meant. The other team votes, and more than half must agree. It waits until the round ends because it would otherwise reveal hidden answers. It doesn't cover sudden death.
- **Fast Money review:** if the total is under 200 and an answer was rejected, the winning team gets 30 seconds to defend it the same way before the verdict. The other team votes. Each answer gets one try, and two players can't both be paid for the same answer.
- **Reactions and voice:** six emoji while you wait, and an optional reading voice on each phone (in the menu).
- **Family page** (`/familia`, optional): your own questions, a survey link for relatives, answers that were rejected, game history and best Fast Money scores.

## Add your own questions

The family page is the easy way: write a question with its answers, or leave the answers empty and let the survey fill them in. Those questions are private to your family. To change the built-in pack, edit the file below.

The built-in pack is one text file: [`data/questions.txt`](data/questions.txt). You can edit it on github.com, even from a phone; saving to the deployed branch republishes the game.

```
## main cocina
ES: Menciona algo que encuentras en una cocina.
EN: Name something you find in a kitchen.
28 | Refrigerador | Refrigerator | refri, nevera, congelador | fridge, freezer, icebox
25 | Estufa | Stove | horno, parrilla, hornilla | oven, range, burner
…
```

- `## main <id>` is a main-round question, `## fast <id>` a Fast Money question. The id must be unique. Add `mx` after it for Mexican culture and family life, or `us` for American culture; every game mixes both with general questions.
- Each answer is `points | Spanish | English | Spanish synonyms | English synonyms`.
- 5 to 8 answers, most points first, adding up to exactly 100, with at least one synonym in each language.
- A synonym must *be* the answer: another name for it or a kind of it ("salsa verde" for Salsa), never something merely related. Cucumber is not cantaloupe.
- Don't list accents, capitals, articles, plurals or misspellings; the game handles those. Do list different **words** for the same idea.
- The same word can't belong to two answers of one question.

This repository is public, so a curious player could read the answers here. Make it private on GitHub (Settings → General → Danger Zone) if that matters.

If something is off, the build stops, says which line to fix, and the live game stays as it was. To check it yourself: `npm run questions`.

The pack has 182 main questions and 161 Fast Money questions: about 30% on Mexican culture, 15% on American culture and the rest general. Memes, social media and pop culture are spread across all three. The "Everything" setting draws from all three in every full game, and "General" leaves out only the Mexican ones. All of them, and their point values, were written for this game. No survey was actually taken, but your family's survey shifts the points: once five people have named an answer on the board, their votes are blended with the original points (which weigh as much as 12 votes).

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
| `lib/family.ts`, `lib/family-store.ts`, `lib/survey.ts` | Family page, survey, history, and turning votes into points |
| `lib/hub.ts` | Applies actions, runs the clocks, pushes updates to connected phones |
| `app/api/[...path]/route.ts` | HTTP endpoints |
| `components/`, `lib/client.ts`, `lib/i18n.ts`, `lib/sound.ts`, `lib/voice.ts` | Screens, connection handling, every UI string in both languages, synthesized sounds, reading voice |

**Why Vercel + Redis instead of Supabase, PartyKit or Ably.** Those mainly relay messages between phones, and something still has to own the rules. Here the server owns them and Redis holds the only copy of each room. Every change is a compare-and-swap on the room's version number, so when two phones buzz at once, or two servers see a clock expire, exactly one wins and the other sees the result. Any server can serve any phone, so a restart or a reconnect elsewhere loses nothing. It also needs only the Vercel account and its Upstash add-on, rather than one more service. The closest alternative, Cloudflare Durable Objects (PartyKit), would work well but needs a separate account.

**Clocks** are deadlines stored in the room. Any server with a connected phone advances an expired clock, so a player who drops out never stalls the game. If every phone disconnects, the game waits.

**Live updates** use a streaming HTTP response that is renewed every 4.5 minutes, with automatic reconnection and a plain-request fallback. Every change is announced on a Redis channel, so servers fetch a room when it changes instead of asking all the time. If an announcement goes missing, the server goes back to checking about twice a second.

**Secrets.** Unrevealed answers, points and synonyms never leave the server. Fast Money questions are visible only to Player 1 until that turn ends.

**Privacy.** A room holds display names and game state and is deleted after 6 hours without activity. Each phone remembers its own name, language, sound settings, seat, and which question ids it has seen.

The family page is the exception, and only if someone creates one: it keeps your questions, survey answers, rejected answers (without names), and the results of games linked to it (with display names) until 400 days pass without use, or until you press **Delete everything**. Its link works like a password: anyone who has it can read and change the page. The survey link is separate and shows only questions.

### How answers are judged

In order, stopping at the first match: the same words ignoring accents, capitals, punctuation, articles and plurals; the same words in another order; the same after dropping filler ("ir a la playa" = "playa"); a longer phrase containing a whole multi-word answer; Spanish sound-alikes ("baca" = "vaca"); then typos: one edit for 4–7 letters, two for 8 or more. Real words (the question pack, `data/words.txt` and the 19,000 common English and Spanish words in `data/common-words.txt`) are never treated as typos, so "gato" isn't accepted for "pato".

## Decisions where the spec was open

- **Time to read:** the buzzers stay locked for 5 seconds after a question appears. The server enforces it.
- **Fast Money** lasts 40 seconds for the first player and 45 for the second (the spec said 20 and 25, which proved too short).
- **After buzzing in** a player has 45 seconds to answer (the spec said 15). Turns and steals also have 45 (the spec said 30).
- **Pause:** anyone can pause during a game and anyone can resume. All clocks stop, and the question is covered so nobody gets extra time to think.
- **Wrong guesses** stay listed under the board until the round ends, on every phone and the TV, each in its own language. The translation is a word list, `data/words.txt` (over 700 lines of everyday words, plus every answer in the pack), so nothing players type goes to an outside service. A guess it doesn't know is shown as typed; add a line to teach it.
- **Buzz order** is the order in which buzzes reach Redis, a single point shared by all servers.
- **Face-off:** if both miss, the next player on each team tries the same question, and so on until someone finds an answer on the board. Each team always gets one turn per pair, unless the #1 answer settles it. Offline players are passed over, and after six turns in a row without a word the team that buzzed first takes control. If nobody buzzes twice in a row (20 s each), the game picks who answers.
- **Skipping a question:** once every connected player on both teams has had a turn in the face-off and the board is still empty, a **Skip this question** button appears on every phone. Anyone can press it (it asks once more). The round starts over with a new question and a new pair, for the same points. It is hidden while someone types with the keyboard open.
- **One answer at a time:** "like, subscribe, follow" is not judged. The player is asked for just one and types again, with no strike and the clock still running. This happens whether or not any of them is right (`lib/list.ts` never checks), so it gives nothing away. Things with their own "and", like "mac and cheese", are fine.
- **Shuffle teams:** in the lobby, the creator can deal everyone into new random teams of equal size (or one apart). It needs three or more players, always changes who plays with whom, splits connected players evenly, and keeps any team names typed in.
- **Each round's face-off pair is random.** Everyone gets one before anyone gets a second, someone who joins late is next, and a rematch opens with other players than the last game did (if the team has more than one). In a team of two, one player may open twice in a row, because strict turns would pair the same rivals every time.
- **Within a round nothing is random.** Turns, and the next pair after both miss, follow the team's list as shown in the lobby, starting from the face-off player and going around.
- **Steal:** the stolen answer's points count toward the round.
- **Ties** play a sudden-death face-off that decides the winner without adding points.
- **Clock at zero:** whatever is typed is sent automatically, and the server allows 0.7 s for it to arrive.
- **Music** is written for this game and synthesized in the browser, like the sounds. It plays on the TV or, without one, on the creator's phone, so phones in one room don't clash; anyone can switch it on or off for their own phone in the lobby or menu. It stops while paused and gets quieter under the reading voice.
- **"¡Vamos a jugar!"** opens each game in a voice, whatever the language; screens in Spanish also show it on a banner. Every phone and TV says it once, even with question reading off; mute silences it. The clip is `public/vamos.mp3`, a computer-generated voice (Supertonic 3, OpenRAIL-M license). Replace that file with your own recording to change it. If it can't play, the device's own voice says it.
- **Wrong answers buzz on every phone**, even when a TV is making the other sounds. On iPhones (iOS 16.4 or later) the game plays even with the silent switch on; use its own mute button.
- **Teams go by their players' names** ("Ana y Bob") unless the creator types a team name in the lobby. Phones shorten four or more to "Ana, Bob y 2 más"; the TV lists everyone. "Team 1" and "Team 2" remain only where people pick a side, above the list of players.
- **Nothing waits forever:** pass-or-play defaults to Play after 15 s, the next round starts after 30 s, and Fast Money picks its own players after 60 s if nobody confirms.
- **Creator offline:** the longest-seated connected player gets the start, next and rematch buttons.
- **Lost seat:** rejoining a started game with the same name as an offline player takes back that seat, for example when the link is reopened in another browser.
- **Everyone together** has no face-off or steal: three strikes end the round and the points stay.
- **Voting** lasts 25 seconds. If nobody on the other team is connected, the answer is accepted. If a rejected steal is accepted, the whole round's points move.
- **One-person teams** work; that person plays both Fast Money turns.
- **Fresh questions:** a room doesn't repeat questions until the pack runs out, and the creator's phone remembers recent ones for new rooms.
- **Look:** generic game-show staging (spotlights, bulb-lit board, boxed X's) with papel picado and an original wordmark. No name, logo, lettering, music or set design from any TV show is used.

## Phones

Safari on iOS 14.5 or later, so an iPhone 12 works even if it was never updated. The layout is tested at iPhone SE, 12, 16 and 16 Pro Max sizes.

## Development

```
npm install
npm run dev                  # http://localhost:3000, rooms kept in memory
npm test                     # rules, judging and question pack
npm run build && npm run test:e2e              # everything below, side by side (about 90 s)
npm run test:e2e -- mobile   # just one: fullGame, reconnect, secrets, mobile, fastMoney, extras
xvfb-run -a node tests/e2e/webkit.mjs   # a round in WebKit, Safari's engine (needs webkit2gtk-driver)
```

`E2E_PUSH=off` or `E2E_PUSH=silent` runs the same tests with Redis announcements missing or lost.

The end-to-end tests need `redis-server` and Playwright with Chromium. They start two app servers that share one Redis, spread the phones across both, and save screenshots in `test-results/`.

## Free-plan limits

Upstash's free plan has a monthly command allowance, so check the usage graph in Upstash after a game night. If the allowance runs out, the game stops working until the next month or a paid plan. A game uses commands for every action, a heartbeat every few seconds per phone, and a slow background check; announcements replaced most of the constant checking that version 1 did.
