import { greetPlayer } from '../src/hello';

describe('hello world', () => {
  test('greets a player by name', () => {
    expect(greetPlayer('Akshay')).toBe('Welcome to FLIP, Akshay!');
  });
});
