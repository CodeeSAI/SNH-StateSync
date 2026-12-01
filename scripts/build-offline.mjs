import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const client = new URL('../dist/client/', import.meta.url);
const assetDirectory = new URL('assets/', client);
const files = (await readdir(assetDirectory, { recursive: true, withFileTypes: true }))
  .filter(entry => entry.isFile())
  .map(entry => '/' + join(entry.parentPath, entry.name).replaceAll('\\', '/')
    .split('/dist/client/').at(-1))
  .sort();
const shell = await readFile(new URL('index.html', client));
const theme = await readFile(new URL('theme.js', client));
const offlineWorker = await readFile(new URL('./sw-template.js', import.meta.url), 'utf8');
const version = createHash('sha256').update(shell).update(theme).update(offlineWorker)
  .update(files.join('|')).digest('hex').slice(0, 12);
await writeFile(new URL('sw.js', client), offlineWorker
  .replace('__CACHE_VERSION__', version)
  .replace('/* __APP_ASSETS__ */ []', JSON.stringify(['/', '/theme.js', ...files])));
