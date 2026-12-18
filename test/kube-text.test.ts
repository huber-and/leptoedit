import { describe, expect, it } from 'vitest';
import { entryText, manifestText, objectText } from '../src/kube/kube-text';

describe('objectText', () => {
  it('decodes a secret and leaves out the metadata', async () => {
    const secret = { kind: 'Secret', metadata: { name: 'db', uid: '1' }, type: 'Opaque', data: { user: btoa('shop'), a: btoa('x\ny\n') } } as const;
    expect(await objectText(secret)).toBe('kind: Secret\ntype: Opaque\ndata:\n  a: |\n    x\n    y\n  user: shop\n');
  });

  it('does not depend on the order of the keys', async () => {
    const map = (data: Record<string, string>) => objectText({ kind: 'ConfigMap', data });
    expect(await map({ b: '1', a: '2' })).toBe(await map({ a: '2', b: '1' }));
  });

  it('keeps bytes and text apart that look alike', async () => {
    const map = (object: object) => objectText({ kind: 'ConfigMap', ...object });
    expect(await map({ binaryData: { k: 'AP8B' } })).toContain('k: !!binary |-\n    AP8B');
    expect(await map({ data: { k: 'a\r\nb' } })).toContain('"a\\r\\nb"');
    expect(await map({ data: { k: 'a' } })).not.toBe(await map({ data: { k: 'a\n' } }));
    expect(await map({ data: { k: 'true' } })).toContain('"true"');
  });

  it('copes with an object without data', async () => {
    expect(await objectText({ kind: 'ConfigMap' })).toBe('kind: ConfigMap\ndata: {}\n');
    expect(await objectText({ kind: 'Secret', data: null, immutable: true })).toBe('kind: Secret\ntype: Opaque\nimmutable: true\ndata: {}\n');
  });
});

it('gives single entries as they are', () => {
  const secret = { kind: 'Secret', data: { a: btoa('x: 1\n'), b: 'AP8B' }, stringData: { c: '' } } as const;
  expect(['a', 'b', 'c', 'd'].map((key) => entryText(secret, key))).toEqual(['x: 1\n', 'AP8B', '', undefined]);
  expect(entryText({ kind: 'ConfigMap', data: { a: 'eA==' } }, 'a')).toBe('eA==');
});

describe('manifestText', () => {
  it('gives a manifest the same form as the object in the cluster', async () => {
    const manifest = '---\n# note\napiVersion: v1\nkind: Secret\nmetadata:\n  name: db\nstringData:\n  password: new\ndata:\n  password: b2xk\n  user: c2hvcA==\n';
    expect(await manifestText(manifest)).toBe(await objectText({ kind: 'Secret', data: { user: btoa('shop'), password: btoa('new') } }));
    expect(await manifestText('{"kind":"ConfigMap","data":{"a":"1"}}')).toBe('kind: ConfigMap\ndata:\n  a: "1"\n');
  });

  it.each([
    ['another kind', 'kind: Pod\n'],
    ['plain text', 'hello'],
    ['nothing', ''],
    ['broken YAML', 'kind: Secret\n\tdata: ['],
    ['a placeholder', 'kind: Secret\ndata:\n  a: ${PASSWORD}\n'],
    ['a number as value', 'kind: ConfigMap\ndata:\n  a: 1\n'],
    ['two objects', 'kind: ConfigMap\n---\nkind: ConfigMap\n'],
  ])('leaves %s alone', async (_name, text) => {
    expect(await manifestText(text)).toBeUndefined();
  });
});
