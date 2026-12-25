// Shapes shared by server and browser. Nothing in here reveals hidden answers.
export type Lang = 'es' | 'en';
export type Team = 0 | 1;
export type Text = { es: string; en: string };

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
  | 'over';

export interface GameEvent {
  n: number;
  t:
    | 'start' | 'intro' | 'buzz' | 'correct' | 'strike' | 'miss' | 'control' | 'choice' | 'steal' | 'stolen'
    | 'defended' | 'reveal' | 'roundEnd' | 'win' | 'fmStart' | 'fmReveal' | 'jackpot' | 'fmLost';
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
  question: Text | null;
  board: Slot[];
  strikes: number;
  bank: number;
  control: Team | null;
  reps: [string | null, string | null];
  rosters: [string[], string[]];
  award: { team: Team; points: number; stolen: boolean } | null;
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
  questions: Text[] | null;
  mine: (string | null)[] | null; // what the active player has answered so far
  answered: number;
  cells: [(FastCell | null)[], (FastCell | null)[]];
  step: number;
  total: number;
  top: { es: string; en: string; points: number }[] | null;
  jackpot: boolean | null;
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
  teamNames: [string, string];
  scores: [number, number];
  players: PublicPlayer[];
  round: RoundView | null;
  fast: FastView | null;
  winner: Team | null;
  events: GameEvent[];
  seen: string[]; // question ids used in this room, so the creator's phone can avoid them next time
}

export type Action =
  | { type: 'start' | 'next' | 'rematch' | 'toLobby' | 'fmGo' }
  | { type: 'buzz'; turnId: number }
  | { type: 'answer'; turnId: number; text: string }
  | { type: 'choose'; turnId: number; choice: 'play' | 'pass' }
  | { type: 'fmAnswer'; turnId: number; index: number; text: string }
  | { type: 'volunteer'; on: boolean }
  | { type: 'fmConfirm' }
  | { type: 'teamName'; team: Team; name: string }
  | { type: 'setTeam'; team: Team }
  | { type: 'leave' }
  | { type: 'remove'; pid: string };

export interface ActionResult {
  ok: boolean;
  error?: string;
  duplicate?: boolean; // Fast Money "try again"
}
