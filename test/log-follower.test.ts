// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Kube, DeploymentLogRef } from '../src/kube/kube';
import { LogFollower } from '../src/logs/log-follower';
import { GroupLogReader } from '../src/logs/pod-log';

const REF: DeploymentLogRef = { context: 'c', namespace: 'n', kind: 'Deployment', name: 'shop', selector: 'app=shop', severalContainers: false };
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it('joins new pods of a deployment and does not repeat anything', async () => {
  let names = ['shop-a'];
  let offline = false;
  const streams: Array<{ onText: (text: string) => void; stopped: boolean }> = [];
  const kube = {
    logReader: (_ref: unknown, position: never) => new GroupLogReader('shop', false, position),
    pods: () => (offline ? Promise.reject(new Error('offline')) : Promise.resolve(names.map((name) => ({ name, containers: [{ name: 'app', started: 't' }] })))),
    followLog: (_ref: unknown, _position: unknown, { onText }: { onText: (text: string) => void }) => {
      const stream = { onText, stopped: false };
      streams.push(stream);
      return () => (stream.stopped = true);
    },
  } as unknown as Kube;
  let shown = '';
  const problems: unknown[] = [];
  const follower = new LogFollower(kube, REF, undefined, { onText: (text) => (shown += text), onInterrupted: (problem) => problems.push(problem), onError: (problem) => problems.push(problem) });
  await vi.advanceTimersByTimeAsync(0);
  const first = '[pod/shop-a/app] 2026-12-16T10:00:00Z INFO 1\n';
  streams[0]!.onText(first);
  await vi.advanceTimersByTimeAsync(20_000);
  offline = true;
  await vi.advanceTimersByTimeAsync(20_000);
  offline = false;
  expect(streams).toHaveLength(1);

  names = ['shop-a', 'shop-b'];
  await vi.advanceTimersByTimeAsync(10_000);
  expect(streams.map(({ stopped }) => stopped)).toEqual([true, false]);
  streams[0]!.onText('[pod/shop-a/app] 2026-12-16T10:00:01Z INFO from the old connection\n');
  streams[1]!.onText(`${first}[pod/shop-b/app] 2026-12-16T10:00:02Z INFO 2\n`);
  follower.stop();
  expect(shown).toBe('a │ INFO 1\nb │ INFO 2\n');
  expect(streams[1]!.stopped).toBe(true);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(streams).toHaveLength(2);
  expect(problems).toEqual([]);
});
