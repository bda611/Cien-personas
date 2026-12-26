// Shapes shared by server and browser. Nothing in here reveals hidden answers.
export type Lang = 'es' | 'en';
export type Team = 0 | 1;
export type Text = { es: string; en: string };

export interface Settings {
  mode: 'teams' | 'together'; // together: everyone on one side, for small groups
  length: 'normal' | 'short';
  pace: 'normal' | 'relaxed' | 'slow';
  topics: 'mix' | 'mx' | 'universal' | 'family';
}
export const SETTING_OPTIONS: { [K in keyof Settings]: Settings[K][] } = {
  mode: ['teams', 'together'],
  length: ['normal', 'short'],
  pace: ['normal', 'relaxed', 'slow'],
  topics: ['mix', 'mx', 'universal', 'family'],
};
export const CHEERS = ['👏', '😂', '🔥', '😱', '❤️', '🌶️'];
export interface Cheer {
  pid: string;
  k: number;
  at: number;
}

export type Phase =
  | 'lobby'
  | 'intro' // round title card
  | 'buzz' // face-off: waiting for a buzz
  | 'face' // face-off: someone is answering
  | 'choose' // pass or play
  | 'play' // main round turns
  | 'steal'
  | 'reveal' // remaining answers flip one by one
  | 'roundEnd'
  | 'fmPick' // winners volunteer for Fast Money
  | 'fmReady'
  | 'fmPlay'
  | 'fmReveal'
  | 'fmReview' // a last chance to defend rejected Fast Money answers
  | 'over';

export interface GameEvent {
  n: number;
  t:
    | 'start' | 'intro' | 'buzz' | 'correct' | 'strike' | 'miss' | 'control' | 'choice' | 'steal' | 'stolen'
    | 'defended' | 'reveal' | 'roundEnd' | 'win' | 'fmStart' | 'fmReveal' | 'jackpot' | 'fmLost' | 'appeal' | 'appealYes' | 'appealNo' | 'skip';
  pid?: string;
  team?: Team;
  text?: string;
  points?: number;
  strikes?: number;
  why?: 'wrong' | 'dup' | 'time';
  choice?: 'play' | 'pass';
}

export interface PublicPlayer {
  id: string;
  name: string;
  team: Team;
  online: boolean;
}

export type Slot = { es: string; en: string; points: number; guessed: boolean } | null;

export interface RoundView {
  n: number;
  sudden: boolean;
  mult: number;
  retry: boolean; // the round started over because a board was skipped
  canSkip: boolean; // everyone has had a go and the board is still empty
  question: Text | null;
  board: Slot[];
  strikes: number;
  bank: number;
  control: Team | null;
  reps: [string | null, string | null];
  rosters: [string[], string[]];
  award: { team: Team; points: number; stolen: boolean } | null;
  last: boolean; // nothing left to play after this round
  wrong: { es: string; en: string }[]; // guesses that weren't on the board, newest first, each once
  rejects: Reject[]; // only filled in at the end of the round
  paid: number[]; // tiles already granted by a vote
  appeal: Appeal | null;
}
export interface Reject {
  pid: string;
  team: Team;
  text: string;
  how: 'face' | 'play' | 'steal';
  done: boolean;
}
export interface Appeal {
  i: number; // which rejected answer
  slot: number; // the tile it should have matched
  by: string;
  yes: string[];
  no: string[];
}

export interface FastCell {
  text: string;
  points: number;
  match: Text | null;
}
export interface FastView {
  volunteers: string[];
  players: string[];
  turn: 0 | 1;
  seconds: number;
  questions: Text[] | null;
  mine: (string | null)[] | null; // what the active player has answered so far
  answered: number;
  cells: [(FastCell | null)[], (FastCell | null)[]];
  step: number;
  total: number;
  top: { es: string; en: string; points: number }[] | null;
  jackpot: boolean | null;
  review: FastReview | null; // only while answers can be defended
}
export interface FastReview {
  rejects: { cell: number; pid: string; text: string; done: boolean }[]; // cell: 0-4 Player 1, 5-9 Player 2
  boards: (Slot[] | null)[]; // the answers to each question that has something to defend
  appeal: Appeal | null; // here `i` is the cell
}

export interface View {
  v: number;
  now: number;
  code: string;
  you: string;
  creator: string;
  isHost: boolean;
  phase: Phase;
  turnId: number;
  turn: string | null; // player who must act now
  turnTeam: Team | null;
  startedAt: number;
  deadline: number | null;
  paused: { by: string; at: number } | null; // every clock stands still at `at`
  buzzAt: number | null; // when the buzzers unlock; null outside the face-off race
  teamNames: [string, string];
  scores: [number, number];
  players: PublicPlayer[];
  round: RoundView | null;
  fast: FastView | null;
  winner: Team | null;
  events: GameEvent[];
  settings: Settings;
  family: string | null; // the linked family's name
  tv: boolean; // a big screen is showing this game
  cheers: Cheer[];
  seen: string[]; // question ids used in this room, so the creator's phone can avoid them next time
}

export type Action =
  | { type: 'start' | 'next' | 'rematch' | 'toLobby' | 'fmGo' | 'shuffleTeams' }
  | { type: 'skip'; turnId: number }
  | { type: 'buzz'; turnId: number }
  | { type: 'answer'; turnId: number; text: string }
  | { type: 'choose'; turnId: number; choice: 'play' | 'pass' }
  | { type: 'fmAnswer'; turnId: number; index: number; text: string }
  | { type: 'volunteer'; on: boolean }
  | { type: 'fmConfirm' }
  | { type: 'teamName'; team: Team; name: string }
  | { type: 'setTeam'; team: Team }
  | { type: 'settings'; patch: Partial<Settings> }
  | { type: 'appeal'; i: number; slot: number }
  | { type: 'vote'; yes: boolean }
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'leave' }
  | { type: 'remove'; pid: string };

export interface ActionResult {
  ok: boolean;
  error?: string;
  duplicate?: boolean; // Fast Money "try again"
}

// ------------------------------------------------ what a family keeps (opt-in)

export interface FamilyAnswer {
  es: string;
  en: string;
  points: number;
  syn: string[];
}
export interface FamilyQuestion {
  id: string;
  kind: 'main' | 'fast';
  q: Text;
  answers: FamilyAnswer[]; // empty while the survey is collecting them
}
export interface GameRecord {
  at: number;
  together: boolean;
  teamNames: [string, string];
  players: [string[], string[]];
  scores: [number, number];
  winner: Team;
  fast: number;
  fastPlayers: string[];
  jackpot: boolean;
}
export interface FamilyPage {
  name: string;
  survey: string;
  people: number;
  questions: (FamilyQuestion & { ready: boolean; replies: number; groups: { label: string; n: number; also: string[] }[] })[];
  missed: { qid: string; q: Text; text: string; n: number }[];
  games: GameRecord[];
}
export type FamilyAction =
  | { type: 'rename'; name: string }
  | { type: 'question'; question: Partial<FamilyQuestion> }
  | { type: 'removeQuestion'; id: string }
  | { type: 'accept'; qid: string; text: string; answer: string }
  | { type: 'dismiss'; qid: string; text: string }
  | { type: 'delete' };
export interface SurveyPage {
  name: string;
  answered: number;
  questions: { id: string; q: Text }[];
}
