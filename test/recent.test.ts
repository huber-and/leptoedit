import { expect, it } from 'vitest';
import { recentLabel } from '../src/documents/recent';

it('shows the name before the folder', () => {
  expect(recentLabel('/Users/x/git/a.yaml', '/Users/x')).toBe('a.yaml — ~/git');
  expect(recentLabel('/Users/x/a.yaml', '/Users/x/')).toBe('a.yaml — ~');
  expect(recentLabel('/Users/xy/a.yaml', '/Users/x')).toBe('a.yaml — /Users/xy');
  expect(recentLabel('/a.yaml', '/Users/x')).toBe('a.yaml — /');
  expect(recentLabel('C:\\Users\\x\\d\\a.txt', 'C:\\Users\\x')).toBe('a.txt — ~\\d');
  expect(recentLabel(`/${'d'.repeat(80)}/a`, '')).toBe(`a — …${'d'.repeat(50)}`);
});
