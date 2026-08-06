#!/usr/bin/env node
/**
 * entry-points/run.mjs — Entry-point universal dos hooks.
 *
 * Lê stdin (payload do Claude Code), extrai hook_event_name, e delega para o
 * engine. Fail-open: qualquer erro → exit 0 silencioso.
 *
 * Substitui os 4 wrappers individuais (pretool.mjs, posttool.mjs,
 * session-start.mjs, session-end.mjs). O settings.json aponta para este
 * arquivo SEM argumentos — o event vem no payload stdin.
 */

import fs from 'node:fs';
import { run } from '../engine/runner.mjs';

// Lê stdin (payload do Claude Code)
let payload = {};
try {
  const raw = fs.readFileSync(0, 'utf8');
  payload = raw ? JSON.parse(raw) : {};
} catch {
  // fail-open: stdin quebrado → payload vazio
}

// Event name vem do payload (hook_event_name) OU de argv[2] (fallback)
const event = payload.hook_event_name || process.argv[2];
if (!event) {
  process.exit(0);
}

try {
  await run([event], payload);
} catch {
  // fail-open: engine quebrou → permite
}
process.exit(0);
