import { describe, expect, it } from 'vitest';
import { teamName, translator } from '../lib/i18n';

const es = translator('es'), en = translator('en');
const name = (players: string[], t = es, all = false) => teamName(t, ['', ''], 0, players, all);

describe('team names', () => {
  it('come from the players unless the creator typed one', () => {
    expect(name(['Ana'])).toBe('Ana');
    expect(name(['Ana', 'Bob'])).toBe('Ana y Bob');
    expect(name(['Ana', 'Bob'], en)).toBe('Ana and Bob');
    expect(name(['Ana', 'Bob', 'Caro'])).toBe('Ana, Bob y Caro');
    expect(name(['Ana', 'Bob', 'Caro', 'Dan'])).toBe('Ana, Bob y 2 más');
    expect(name(['Ana', 'Bob', 'Caro', 'Dan'], es, true)).toBe('Ana, Bob, Caro y Dan');
    expect(name([])).toBe('Equipo 1');
    expect(teamName(es, ['Los Pérez', ''], 0, ['Ana', 'Bob'])).toBe('Los Pérez');
  });
  it('use "e" before an i sound in Spanish', () => {
    expect(name(['Ana', 'Irma'])).toBe('Ana e Irma');
    expect(name(['Ana', 'Hilda'])).toBe('Ana e Hilda');
    expect(name(['Ana', 'Ian'])).toBe('Ana y Ian');
    expect(name(['Ana', 'Irma'], en)).toBe('Ana and Irma');
  });
  it('agree with the verb', () => {
    expect(es('roundTo', { team: 'Ana', many: 0 })).toBe('Ana gana la ronda');
    expect(es('roundTo', { team: 'Ana y Bob', many: 1 })).toBe('Ana y Bob ganan la ronda');
    expect(en('teamWins', { team: 'Ana and Bob', many: 1 })).toBe('Ana and Bob win!');
  });
});
