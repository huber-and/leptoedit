// @vitest-environment jsdom
import { beforeEach, expect, test } from 'vitest';
import { message, mock, reset, run, settle, type } from './start';

beforeEach(async () => {
  await reset();
  mock.newVersion = null;
  mock.log.length = 0;
});

const offer = () => document.querySelector<HTMLButtonElement>('.status-update');

test('says when the app is up to date', async () => {
  await run('checkUpdates');
  await settle();
  expect(message()).toBe('NabuEdit 0.1.0 is up to date.');
});

test('installs a new version after asking, then restarts', async () => {
  mock.newVersion = '0.3.0';
  mock.answers.push('Install');
  await run('checkUpdates');
  await settle(1700);
  const asked = mock.log.find((entry) => entry.includes('NabuEdit 0.3.0 is available'));
  expect(asked).toContain('0.1.0 is installed');
  expect(mock.log).toContain('plugin:updater|download');
  expect(mock.log).toContain('plugin:updater|install');
  expect(mock.log).toContain('restart');
});

test('keeps the offer in the status bar when the user says later, and asks about unsaved text first', async () => {
  mock.newVersion = '0.3.0';
  await run('checkUpdates');
  await settle();
  expect(mock.log).not.toContain('plugin:updater|download');
  expect(offer()?.textContent).toBe('Install version 0.3.0');

  type('unsaved');
  mock.answers.push('Install', 'Cancel');
  offer()!.click();
  await settle(1700);
  expect(mock.log.some((entry) => entry.includes('contains unsaved text'))).toBe(true);
  // Without leave to discard the text nothing is installed, and the offer stays.
  expect(mock.log).not.toContain('plugin:updater|install');
  expect(offer()?.textContent).toBe('Install version 0.3.0');
});
