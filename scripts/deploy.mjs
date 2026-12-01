import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const databaseId = process.env.DRAFTLATCH_D1_DATABASE_ID;
if (!databaseId || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(databaseId)) {
  throw new Error('Set DRAFTLATCH_D1_DATABASE_ID to the Cloudflare D1 database UUID.');
}

const root = fileURLToPath(new URL('../', import.meta.url));
const pointer = resolve(root, '.wrangler', 'deploy', 'config.json');
const { configPath } = JSON.parse(readFileSync(pointer, 'utf8'));
const builtPath = resolve(dirname(pointer), configPath);
const config = JSON.parse(readFileSync(builtPath, 'utf8'));
const binding = config.d1_databases.find(database => database.binding === 'DB');
binding.database_id = databaseId;
if (process.env.DRAFTLATCH_WORKER_NAME) config.name = process.env.DRAFTLATCH_WORKER_NAME;
if (process.env.DRAFTLATCH_WORKSPACE_TTL_DAYS) {
  config.vars = { ...config.vars, WORKSPACE_TTL_DAYS: process.env.DRAFTLATCH_WORKSPACE_TTL_DAYS };
}

const releasePath = resolve(dirname(builtPath), 'wrangler.production.json');
writeFileSync(releasePath, JSON.stringify(config));
const wrangler = resolve(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const run = (...args) => execFileSync(process.execPath, [wrangler, ...args, '--config', releasePath], {
  cwd: root, stdio: 'inherit',
});
run('d1', 'migrations', 'apply', binding.database_name, '--remote', '--force');
run('deploy');
