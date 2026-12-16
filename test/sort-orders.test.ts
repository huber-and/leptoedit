import { expect, it } from 'vitest';
import { DEFAULT_SORT_ORDERS, findSortOrder, keyOrder } from '../src/sort-orders';

it('orders keys by a list with placeholders', () => {
  const sorted = (order: string[]) => ['b', 'x-b', 'kind', 'a', 'x-a', 'x-special'].sort(keyOrder(order)).join(' ');
  expect(sorted([])).toBe('a b kind x-a x-b x-special');
  expect(sorted(['kind', '*', 'x-*'])).toBe('kind a b x-a x-b x-special');
  expect(sorted(['x-*', 'x-special', 'b'])).toBe('x-a x-b x-special b a kind');
  expect(['a+b', 'aab', '.'].sort(keyOrder(['a+b', '.'])).join(' ')).toBe('a+b . aab');
});

it('finds the order by the file name, then by the keys they share', () => {
  const orders = [
    { name: 'one', files: [], order: ['services', '*'] },
    { name: 'package', files: [], order: ['name', 'version', 'x-*', '*'] },
    { name: 'file', files: ['compose*.yaml', '*.yml'], order: ['kind', 'apiVersion', 'metadata'] },
    { name: 'empty', files: [], order: ['*'] },
    ...DEFAULT_SORT_ORDERS,
  ];
  const find = (keys: string[], file = '') => findSortOrder(orders, keys, file)?.name;
  expect(find(['kind', 'apiVersion'], 'compose.dev.yaml')).toBe('file');
  expect(find([], 'A.YML')).toBe('file');
  expect(find([], 'composeXyaml')).toBeUndefined();
  expect(find(['kind', 'apiVersion'])).toBe('Kubernetes');
  expect(find(['name', 'version', 'kind', 'apiVersion'])).toBe('package');
  expect(find(['name', 'version', 'kind', 'apiVersion', 'metadata'])).toBe('Kubernetes');
  expect(find(['name', 'x-a'])).toBeUndefined();
  expect(find(['services', 'a'])).toBe('one');
});
