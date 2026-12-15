import { describe, expect, it } from 'vitest';
import { detectLanguage, languageFromFileName } from '../src/detect';

describe('detectLanguage', () => {
  it.each([
    ['{"a":1}', 'json'],
    ['  [1, 2]\n', 'json'],
    ['123', 'plaintext'],
    ['{"a": 1,}', 'json'],
    ['{}', 'json'],
    ['[Note] call back', 'plaintext'],
    ['{{ .Values.name }}', 'plaintext'],
    ['<root/>', 'xml'],
    ['<?xml version="1.0"?>\n<a/>', 'xml'],
    ['a: 1\nb:\n  - x\n', 'yaml'],
    ['a: 1\r\nb: 2\r\n', 'yaml'],
    ['# comment\nkey: |\n  free text here\n', 'yaml'],
    ['---\n- one\n- two\n', 'yaml'],
    ['- name: x\n  image: y\n', 'yaml'],
    ['- one\n- two\n', 'plaintext'],
    ['key: value\nThis is a plain sentence.', 'plaintext'],
    ['https://example.com/path', 'plaintext'],
    ['2026-01-01 12:00:00 INFO started', 'log'],
    ['2026-01-01T12:00:00Z ERROR x\njava.lang.Error: y\n\tat a.B(C.java:1)\n', 'log'],
    ['{"level":"info","msg":"a"}\n{"level":"warn","msg":"b"}\n', 'log'],
    ['10.0.0.1 - - [10/Oct/2026:13:55:36 +0000] "GET / HTTP/1.1" 200 12', 'log'],
    ['= Title\n:toc:\n\nText', 'asciidoc'],
    ['Intro\n\n== Section\n', 'asciidoc'],
    ['[source,yaml]\n----\na: 1\n----', 'asciidoc'],
    ['a: 1\nb: |\n  == no section\n', 'yaml'],
    ['x == y', 'plaintext'],
    ['', 'plaintext'],
  ])('%j -> %s', (text, expected) => expect(detectLanguage(text)).toBe(expected));
});

it('maps file extensions', () => {
  expect(languageFromFileName('Values.YML')).toBe('yaml');
  expect(languageFromFileName('a.b.json')).toBe('json');
  expect(languageFromFileName('Makefile')).toBeUndefined();
});
