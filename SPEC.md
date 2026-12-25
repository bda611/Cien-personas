# Build "Cien Personas Dijeron" — a bilingual Family Feud-style web game

Save this document as SPEC.md in the repository and commit it before building. Then build the complete game described below. Make reasonable decisions where choices are open, document them in the README, and do not ask me clarifying questions.

## What it is

A Family Feud-style party game — "Cien personas dijeron" ("100 people said") — that my family plays together, each person on their own iPhone, joined by a shared link. Fully bilingual Spanish/English: each player picks their language on their own phone, and answers are accepted in either language. Two teams, no human host — the app runs the game and judges answers. Full TV rules: face-off, pass-or-play, three strikes, steal, and Fast Money.

## Players and joining

- One player creates a game and gets a shareable link plus a short room code and QR code. Anyone opening the link on an iPhone joins in the browser — no app install, no account, no login.
- Joining asks only: display name, team (Team 1 / Team 2, with team names editable by the creator), and language (Español / English). Language can be switched anytime mid-game and affects only that player's phone: all UI text, questions, and board answers render in their chosen language.
- Support at least 12 players (6 per team); handle uneven teams gracefully. Players can join late between rounds and spectate during a round.
- The game creator is a player too, with only minimal extra controls: start game, next round, end/rematch. There is no host judging answers.
- Reconnect handling: if a phone locks, loses signal, or refreshes, the player rejoins the same seat with name/team/score intact. Game state is server-authoritative; a disconnect never stalls the game — if the current player disconnects, their turn timer still runs and play moves on.

## Game flow (full TV rules)

1. **Face-off:** One player from each team (rotating through the roster each round) sees the question and races to buzz in — big buzzer button, server timestamp decides who was first. The winner types an answer within 15 seconds. If it's the #1 answer, their team controls. Otherwise the opposing face-off player answers; higher-ranked answer wins control. If both miss, alternate until someone hits the board.
2. **Pass or play:** The controlling team's face-off player chooses Play or Pass.
3. **Main round:** Teammates take turns in roster order, each typing one answer with a 30-second turn timer (visible countdown; timeout = strike). Correct answers flip on the board with points and a sound; wrong or duplicate answers earn a strike (big X, buzzer sound, phone vibration where supported). Three strikes gives the other team one steal attempt: one player (their face-off player) types one answer in 30 seconds. Steal success takes the round's points; failure gives points to the controlling team. Remaining answers are then revealed.
4. **Rounds and scoring:** Four main rounds with point multipliers ×1, ×1, ×2, ×3 like the show. First team to 300 points, or highest score after four rounds, wins and advances to Fast Money. Ties go to a sudden-death face-off question.
5. **Fast Money:** Two players from the winning team (chosen by the team via tap-to-volunteer, creator confirms). Player 1 answers 5 questions in 20 seconds, typing quickly; answers hidden. Player 2 then answers the same 5 in 25 seconds, cannot repeat Player 1's answers (duplicate = "try again" prompt, clock keeps running). Points revealed one by one with drama; 200+ total wins the jackpot screen with confetti. Fast Money questions are separate from main-round questions, answers in either language accepted, top answers worth the most.

## Answer judging (critical — no human host)

- Each board answer has: display text in Spanish, display text in English, point value, and a generous synonym list in BOTH languages (e.g., "carro / coche / auto / car"). Claude: write synonyms thoroughly — this is what makes no-host judging feel fair.
- Matching must be forgiving: ignore accents (camion = camión), capitalization, articles (el/la/los/las/un/una/the/a), plural/singular, common spelling variants, and small typos (edit distance 1–2 depending on word length). Accept answers in either language regardless of the player's UI language.
- A wrong answer that is close to a board answer should still miss — no partial credit — but the reveal at round end shows both languages so players see what was wanted.
- Answers never ship to the client before reveal: the server holds the board and judges submissions, so players can't inspect page source to cheat. Synonym lists also stay server-side.

## Question pack

- Built-in, ready to play, at least 60 main-round questions and 30 Fast Money questions, each with 5–8 ranked answers whose points sum to 100.
- Every question and answer written in both Mexican Spanish and English — natural phrasing in each, not word-for-word translation. Survey style: "Name something you find in a kitchen" / "Menciona algo que encuentras en una cocina."
- Clean and family-friendly (kids play). Mix: roughly one-third Mexican culture, food, holidays, and family life (tamales, posadas, quinceañera, Día de Muertos, la abuela's house); the rest universal everyday topics both cultures share. Avoid questions whose answers differ so much by country that one side can't play.
- No repeats within a game; track recently played questions per room so rematches feel fresh. Question data in a single well-structured file so I can add my own later — document the format in the README.
- Do not copy actual Family Feud / 100 Latinos Dijeron questions, logos, music, or artwork. Original questions, original visuals, game-show feel without trademarked assets.

## Look, feel, and sound

- Game-show board aesthetic: big flip tiles, bold colors, strike X animation, score displays, confetti on wins. Works beautifully on iPhone Safari in portrait; large tap targets; text readable across a room on one phone.
- Sound effects generated in-browser (WebAudio): correct ding, strike buzzer, face-off buzz, Fast Money reveal, win fanfare. Mute toggle per player; sounds start only after first user tap (iOS requirement).
- Turn indicator is unmistakable: whose turn, which team, time left. Players not on turn see the board update live.
- Spanish UI text uses Mexican Spanish. English UI is plain and clear. Every string exists in both languages — no untranslated leftovers.

## Technical requirements

- Hosted online, shareable by link, free-tier friendly. Suggested: Next.js on Vercel with a realtime layer (Supabase Realtime, PartyKit, or Ably free tier) — choose the most reliable option for server-authoritative room state and justify it in the README.
- Rooms expire after inactivity (e.g., 6 hours). Room codes are short and unambiguous (no 0/O, 1/I).
- No accounts, no personal data beyond display names, nothing stored after room expiry except aggregate question-usage counts if needed for no-repeat logic.
- Performance: board updates feel instant on home Wi-Fi and LTE; answer submission round-trip under a second.

## Acceptance tests (run and report results)

1. Four simulated clients (2 per team, mixed languages) complete a full game: face-off, pass/play, strikes, steal, four rounds, Fast Money, rematch — no desync; every client sees identical board and scores at each step.
2. Answer matching: accents, articles, plurals, typos, and Spanish answers from English-UI players all judged correctly against a test set of at least 50 cases.
3. Disconnect/reconnect mid-turn restores seat and state; turn timer behavior verified.
4. Late joiner between rounds can play the next round.
5. Question pack validation: every question bilingual, 5–8 answers, points sum to 100, synonym lists present in both languages.
6. iPhone Safari viewport check: no horizontal scroll, buzzer and input usable one-handed, keyboard doesn't cover the board or timer.

## Deliverables

- Working deployed game URL (or exact deploy steps if deployment needs my account), README with architecture, question-file format, environment variables, and how to add questions.
- Final report: what was built, acceptance test results, decisions made where the spec left choices open, and anything I need to do (accounts, keys) to keep it running.
