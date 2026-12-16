// Writes the file the update check reads, from the installers and signatures in a directory.
// Runs once after all builds, because parallel builds would overwrite each other's entries.
//
//   node scripts/latest-json.mjs <tag> <directory>
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const PLATFORMS = {
  '_universal.app.tar.gz': ['darwin-aarch64', 'darwin-x86_64'],
  '_x64-setup.exe': ['windows-x86_64', 'windows-x86_64-nsis'],
  '_x64_en-US.msi': ['windows-x86_64-msi'],
  '_arm64-setup.exe': ['windows-aarch64', 'windows-aarch64-nsis'],
  '_arm64_en-US.msi': ['windows-aarch64-msi'],
};

const [tag, directory] = process.argv.slice(2);
const config = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'));
const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
if (tag !== `v${version}`) throw new Error(`tag ${tag} does not match version ${version}`);
if (!config.plugins.updater.pubkey) throw new Error('no public key in tauri.conf.json: the app could not verify updates');

const signatures = readdirSync(directory).filter((name) => name.endsWith('.sig'));
const platforms = {};
for (const [suffix, targets] of Object.entries(PLATFORMS)) {
  const found = signatures.filter((name) => name.endsWith(`${suffix}.sig`));
  if (found.length !== 1) throw new Error(`expected one signature for *${suffix}, found ${found.length}`);
  const signature = readFileSync(join(directory, found[0]), 'utf8').trim();
  const url = `https://github.com/huber-and/nabuedit/releases/download/${tag}/${found[0].slice(0, -'.sig'.length)}`;
  for (const target of targets) platforms[target] = { signature, url };
}
writeFileSync(
  join(directory, 'latest.json'),
  `${JSON.stringify({ version, pub_date: new Date().toISOString(), platforms }, null, 2)}\n`,
);
