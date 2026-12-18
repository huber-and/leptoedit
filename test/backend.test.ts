import { expect, it } from 'vitest';
import main from '../src-tauri/src/main.rs?raw';
import { BACKEND_COMMANDS } from '../src/platform/backend';

it('knows every command the backend offers, and no other', () => {
  const handler = /generate_handler!\[([^\]]*)\]/.exec(main)![1]!;
  const offered = handler.split(',').map((entry) => entry.trim().split('::').pop()!).filter(Boolean);
  expect([...BACKEND_COMMANDS, 'save_file'].sort()).toEqual(offered.sort());
});
