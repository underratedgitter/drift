// Small release helpers, kept out of workflow YAML so they can be tested.
import { readFileSync } from 'node:fs';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

/** Versions the three manifests declare, keyed by file. */
export function readVersions(root = '.') {
  const json = file => JSON.parse(readFileSync(`${root}/${file}`, 'utf8')).version;
  const cargo = file => /^version\s*=\s*"([^"]+)"/m.exec(readFileSync(`${root}/${file}`, 'utf8'))?.[1];
  return {
    'package.json': json('package.json'),
    'src-tauri/tauri.conf.json': json('src-tauri/tauri.conf.json'),
    'src-tauri/Cargo.toml': cargo('src-tauri/Cargo.toml'),
  };
}

/** Throws unless `tag` is `v<version>` and every manifest declares that version. */
export function checkVersion(tag, root = '.') {
  const match = /^v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/.exec(tag);
  if (!match) throw new Error(`Tag "${tag}" is not v<major>.<minor>.<patch>`);
  const versions = readVersions(root);
  const wrong = Object.entries(versions).filter(([, version]) => version !== match[1]);
  if (wrong.length) throw new Error(`Tag ${tag} does not match: ${wrong.map(([file, version]) => `${file} is ${version}`).join(', ')}`);
  return match[1];
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [command, tag] = process.argv.slice(2);
  try {
    if (command !== 'check-version' || !tag) throw new Error('usage: release-tools.mjs check-version <tag>');
    process.stdout.write(`Tag ${tag} matches version ${checkVersion(tag)}\n`);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exit(1);
  }
}
