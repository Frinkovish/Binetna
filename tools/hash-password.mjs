#!/usr/bin/env node
// Prints the SHA-256 hash to put in content/config.json → access.passwordHash.
// Usage: npm run password -- <new password>

import { sha256 } from '../js/lock.js';

const password = process.argv.slice(2).join(' ').trim();
if (!password) {
  console.error('Usage : npm run password -- <nouveau mot de passe>');
  process.exit(1);
}
console.log(`\nDans content/config.json, mettez :\n\n  "access": { "passwordHash": "${sha256(password)}" }\n`);
