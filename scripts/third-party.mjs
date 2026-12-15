// Collects the licence texts of everything that ends up in the app: `npm run licenses`.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const TARGETS = ['aarch64-apple-darwin', 'x86_64-apple-darwin', 'x86_64-pc-windows-msvc'];
const cargo = (...args) =>
  execFileSync('cargo', [...args, '--manifest-path', 'src-tauri/Cargo.toml', '--locked'], {
    encoding: 'utf8',
    maxBuffer: 1 << 28,
  });

function licenceFiles(directory, licence) {
  const names = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /^(licen[cs]e|copying|notice|copyright|unlicense|third-?party-?notices)/i.test(entry.name))
    .map((entry) => entry.name)
    .sort();
  const apache = names.filter((name) => /apache/i.test(name));
  // With a choice of licences, the Apache one is taken: its text is the same for everyone.
  const chosen = / OR |\//.test(licence) && !/ AND /.test(licence) && apache.length
    ? [...apache, ...names.filter((name) => /^(notice|third)/i.test(name))]
    : names;
  return chosen.map((name) => readFileSync(join(directory, name), 'utf8').replace(/\r\n/g, '\n').trim());
}

const packages = [];
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
for (const [path, { version, license = 'unknown', dev }] of Object.entries(lock.packages)) {
  if (!path || dev) continue;
  const name = path.replace(/^.*node_modules\//, '');
  packages.push({ name, version, licence: license, url: `https://www.npmjs.com/package/${name}`, texts: licenceFiles(path, license) });
}

const used = new Set(
  TARGETS.flatMap((target) =>
    cargo('tree', '-e', 'normal', '--target', target, '--prefix', 'none', '-f', '{p}')
      .split('\n')
      .map((line) => line.split(' ').slice(0, 2).join(' ')),
  ),
);
for (const { name, version, license, authors, manifest_path, source } of JSON.parse(cargo('metadata', '--format-version', '1')).packages) {
  if (!source || !used.has(`${name} v${version}`)) continue;
  const licence = license ?? 'unknown';
  packages.push({ name, version, licence, authors, url: `https://crates.io/crates/${name}`, texts: licenceFiles(dirname(manifest_path), licence) });
}

const order = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
packages.sort(order);

// Some crates name their licence but leave its text out. Licences without a copyright line are taken from another package.
const MIT = readFileSync('node_modules/marked/LICENSE.md', 'utf8').match(/Permission is hereby granted[\s\S]*?OTHER DEALINGS IN\s+THE\s+SOFTWARE\./)[0];
const APACHE = readFileSync('LICENSE', 'utf8').replace(/ {3}Copyright \d+ .*/, '   Copyright [yyyy] [name of copyright owner]').trim();
const sameLicence = (licence) => packages.find((other) => other.licence === licence && other.texts.length === 1)?.texts;
for (const item of packages.filter(({ texts }) => texts.length === 0)) {
  if (/Apache-2\.0/.test(item.licence)) item.texts = [APACHE];
  else if (item.licence === 'MIT') item.texts = [`Copyright (c) ${item.authors?.join(', ') || `the ${item.name} authors`}\n\n${MIT}`];
  else item.texts = sameLicence(item.licence) ?? [];
}

const byText = new Map();
for (const { name, version, texts } of packages) {
  for (const text of new Set(texts)) byText.set(text, [...(byText.get(text) ?? []), `${name} ${version}`]);
}

const line = '='.repeat(80);
writeFileSync(
  'THIRD-PARTY-NOTICES.txt',
  [
    'Leptoedit contains the following third-party software. The source code of each package is',
    'available at the address next to it. The licence texts follow below.',
    '',
    ...packages.map(({ name, version, licence, url }) => `${name} ${version} (${licence}) ${url}`),
    ...[...byText].flatMap(([text, names]) => ['', line, names.join(', '), line, '', text]),
    '',
  ].join('\n'),
);
const missing = packages.filter(({ texts }) => texts.length === 0);
console.log(`${packages.length} packages, ${byText.size} texts`);
if (missing.length) console.log(`Without a licence file: ${missing.map(({ name, licence }) => `${name} (${licence})`).join(', ')}`);
