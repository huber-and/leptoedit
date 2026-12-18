import { expect, it } from 'vitest';
import { builtInSortOrders, findSortOrder, keyOrder, mergeSortOrders, orderAt, parseSortOrder, sortOrderText, type SortOrder } from '../src/sort/sort-orders';
import { sortKeys } from '../src/format/transform';

const OPTIONS = { tabSize: 2, useTabs: false, width: 120 };
const format = (name: string, rest: Partial<SortOrder> = {}): SortOrder => ({ name, files: [], match: [], rules: [], ...rest });

it('orders keys by a list with placeholders', () => {
  const sorted = (order: string[]) => ['b', 'x-b', 'kind', 'a', 'x-a', 'x-special'].sort(keyOrder(order)).join(' ');
  expect(sorted([])).toBe('a b kind x-a x-b x-special');
  expect(sorted(['kind', '*', 'x-*'])).toBe('kind a b x-a x-b x-special');
  expect(sorted(['x-*', 'x-special', 'b'])).toBe('x-a x-b x-special b a kind');
  expect(['a+b', 'aab', '.'].sort(keyOrder(['a+b', '.'])).join(' ')).toBe('a+b . aab');
});

it('finds the format by the file name, then by the keys they share', async () => {
  const kubernetes = (await builtInSortOrders()).find(({ order }) => order.name === 'Kubernetes')!.order;
  const orders = [
    format('one', { rules: [{ place: '/', order: ['services', '*'] }] }),
    format('package', { rules: [{ place: '/', order: ['name', 'version', 'x-*', '*'] }] }),
    format('file', { files: ['compose*.yaml', '*.yml'], rules: [{ place: '/', order: ['kind'] }] }),
    format('empty', { rules: [{ place: '/', order: ['*'] }] }),
    kubernetes,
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

it('takes the most specific place', () => {
  const order = format('x', {
    rules: [
      { place: '/', order: ['root'] },
      { place: 'metadata', order: ['any'] },
      { place: '/metadata', order: ['top'] },
      { place: '/spec/*', order: ['star'] },
      { place: '/spec/a', order: ['named'] },
      { place: '**', order: ['rest'] },
      { place: '/keep/**', order: 'keep' },
    ],
  });
  const at = (...path: string[]) => orderAt(order, path);
  expect(at()).toEqual(['root']);
  expect(at('metadata')).toEqual(['top']);
  expect(at('spec', 'template', 'metadata')).toEqual(['any']);
  expect(at('spec', 'b')).toEqual(['star']);
  expect(at('spec', 'a')).toEqual(['named']);
  expect(at('other', 'deep')).toEqual(['rest']);
  expect(at('keep')).toBe('keep');
  expect(at('keep', 'x', 'y')).toBe('keep');
  expect(orderAt(format('none'), ['a'])).toEqual([]);
});

it('reads format files and reports what is wrong', async () => {
  expect(await parseSortOrder('name: A\norder: [b, "*"]\n', 'a.yaml')).toEqual({ name: 'A', files: [], match: [], rules: [{ place: '/', order: ['b', '*'] }], file: 'a.yaml' });
  expect((await parseSortOrder('name: A\norder:\n  /x: keep\n  on: [y, n]\n')).rules).toEqual([{ place: '/x', order: 'keep' }, { place: 'on', order: ['y', 'n'] }]);
  await expect(parseSortOrder('order: []\n')).rejects.toThrow('name');
  await expect(parseSortOrder('name: A\nfiles: x\n')).rejects.toThrow('files');
  await expect(parseSortOrder('name: A\norder:\n  /: other\n')).rejects.toThrow('order: /');
  await expect(parseSortOrder('- a\n')).rejects.toThrow();
  const old = { name: 'Mine "1"', files: ['a.*'], order: ['z', '*'] };
  expect(await parseSortOrder(sortOrderText(old))).toEqual({ name: 'Mine "1"', files: ['a.*'], match: [], rules: [{ place: '/', order: ['z', '*'] }] });
});

it('lets own formats replace built-in ones of the same name', () => {
  const merged = mergeSortOrders([format('Kubernetes'), format('OpenAPI')], [format('kubernetes', { file: 'k.yaml' }), format('Mine', { file: 'm.yaml' })]);
  expect(merged.map(({ name, file }) => `${name}:${file ?? ''}`)).toEqual(['kubernetes:k.yaml', 'Mine:m.yaml', 'OpenAPI:']);
});

it('reads every built-in format', async () => {
  const files = Object.keys(import.meta.glob('../src/sort/formats/*.yaml'));
  const names = (await builtInSortOrders()).map(({ order }) => order.name);
  expect(files.length).toBeGreaterThan(5);
  expect(new Set(names).size).toBe(files.length);
});

async function sortWith(name: string, text: string, fileName = ''): Promise<string> {
  const orders = (await builtInSortOrders()).map(({ order }) => order);
  return sortKeys('yaml', text, OPTIONS, {
    order: (keys) => {
      const order = findSortOrder(orders, keys, fileName);
      expect(order?.name).toBe(name);
      return (path) => orderAt(order!, path);
    },
  });
}

it('sorts a Kubernetes manifest the usual way, each document on its own', async () => {
  const text = `spec:
  template:
    spec:
      volumes:
        - name: v
      containers:
        - image: app:1
          env:
            - value: "1"
              name: A
          name: app
    metadata:
      labels:
        b: x
        a: y
  selector:
    matchLabels:
      app: x
  replicas: 2
metadata:
  namespace: shop
  annotations:
    z: 1
  name: app
kind: Deployment
apiVersion: apps/v1
---
data:
  z: 1
  name: 2
kind: ConfigMap
metadata:
  name: c
apiVersion: v1
`;
  expect(await sortWith('Kubernetes', text)).toBe(`apiVersion: apps/v1
kind: Deployment
metadata:
  name: app
  namespace: shop
  annotations:
    z: 1
spec:
  replicas: 2
  selector:
    matchLabels:
      app: x
  template:
    metadata:
      labels:
        a: y
        b: x
    spec:
      containers:
        - name: app
          image: app:1
          env:
            - name: A
              value: "1"
      volumes:
        - name: v
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: c
data:
  name: 2
  z: 1
`);
});

it('keeps the order where a format says so', async () => {
  const text = 'services:\n  web:\n    ports: []\n    image: nginx\n  db:\n    image: postgres\nname: shop\n';
  expect(await sortWith('Docker Compose', text, 'compose.yaml')).toBe('name: shop\nservices:\n  web:\n    image: nginx\n    ports: []\n  db:\n    image: postgres\n');
  const workflow = 'jobs:\n  test:\n    steps:\n      - run: npm test\n        name: Test\n    runs-on: ubuntu-latest\n  build:\n    runs-on: x\non:\n  push: {}\nname: CI\n';
  expect(await sortWith('GitHub Actions', workflow)).toBe('name: CI\non:\n  push: {}\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - name: Test\n        run: npm test\n  build:\n    runs-on: x\n');
});
