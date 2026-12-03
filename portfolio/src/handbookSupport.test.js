import { rememberReturnPath, takeReturnPath } from './handbookSupport';

const HOUR = 60 * 60 * 1000;

describe('handbook return path', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('round trip returns the path once, then null', () => {
    rememberReturnPath('ai-engineer', '/handbook/ai-engineer/what-is-an-llm/en', 1000);
    expect(takeReturnPath('ai-engineer', 2000)).toBe('/handbook/ai-engineer/what-is-an-llm/en');
    expect(takeReturnPath('ai-engineer', 3000)).toBeNull();
  });

  test('takeReturnPath ignores paths outside the handbook and expired entries', () => {
    const now = 10 * HOUR;
    rememberReturnPath('ai-engineer', '/elsewhere', now);
    expect(takeReturnPath('ai-engineer', now)).toBeNull();

    rememberReturnPath('ai-engineer', 'https://evil.example/handbook/ai-engineer/x', now);
    expect(takeReturnPath('ai-engineer', now)).toBeNull();

    rememberReturnPath('ai-engineer', '/handbook/ai-engineer/x', now - 7 * HOUR);
    expect(takeReturnPath('ai-engineer', now)).toBeNull();
  });

  test('rejects unsafe characters and other slugs', () => {
    const bad = [
      '/handbook/ai-engineer/a//b',
      '/handbook/ai-engineer/../x',
      '/handbook/ai-engineer/x?a=1',
      '/handbook/ai-engineer/x#top',
      '/handbook/ai-engineer/X',
      '/handbook/ai-engineer',
      '/handbook/other/x',
      '//evil.example/handbook/ai-engineer/x',
    ];
    bad.forEach((path) => {
      rememberReturnPath('ai-engineer', path, 1000);
      expect(takeReturnPath('ai-engineer', 1000)).toBeNull();
    });
  });

  test('a path remembered for another handbook is not returned', () => {
    rememberReturnPath('ai-engineer', '/handbook/ai-engineer/x', 1000);
    expect(takeReturnPath('other', 1000)).toBeNull();
  });

  test('keeps a path just under six hours old', () => {
    rememberReturnPath('ai-engineer', '/handbook/ai-engineer/x', 0);
    expect(takeReturnPath('ai-engineer', 6 * HOUR - 1)).toBe('/handbook/ai-engineer/x');
  });

  test('survives storage that throws', () => {
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(() => rememberReturnPath('ai-engineer', '/handbook/ai-engineer/x')).not.toThrow();
    expect(takeReturnPath('ai-engineer')).toBeNull();
  });
});
