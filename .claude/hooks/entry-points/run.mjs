#!/usr/bin/env node
/**
 * entry-points/run.mjs — Entry-point universal dos hooks.
 *
 * Aceita o evento via argv[2] (PreToolUse, PostToolUse, SessionStart, SessionEnd).
 * Delegate para o engine. Fail-open: qualquer erro → exit 0 silencioso.
 *
 * Substitui os 4 wrappers individuais (pretool.mjs, posttool.mjs,
 * session-start.mjs, session-end.mjs). O settings.json aponta para este
 * arquivo com o evento como argumento.
 */

import { run } from '../engine/runner.mjs';

const event = process.argv[2];
if (!event) {
  process.exit(0);
}

try {
  await run([event]);
} catch {
  // fail-open: engine quebrou → permite
}
process.exit(0);
