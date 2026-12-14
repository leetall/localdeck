#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgPath = path.resolve(__dirname, '..', 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));

const cmd = process.argv[2];

if (cmd === '-v' || cmd === '--version') {
  console.log(`localdeck v${pkg.version}`);
  process.exit(0);
}

if (!cmd) {
  await import('../start.js');
} else if (cmd === 'serve') {
  await import('../server.js');
} else {
  await import('../cli.js');
}
