/**
 * setup/check/cli — Diagnostica se o comando `prismanage` resolve no PATH.
 *
 * Comando: prismanage setup check cli
 *
 * Os hooks do Claude Code provisionados por `setup run claude`
 * (.claude/hooks/session-guard.mjs, session-rehydrate.mjs, pretool-guard.mjs,
 * pretool-prismanage-lock.mjs) invocam `prismanage` via PATH (spawnSync +
 * shell:true) — se o comando não resolver nesta máquina, os hooks carregam
 * normalmente e rodam mudos (fail-open por design), sem nenhum sinal visível
 * na sessão. Esse silêncio é fácil de confundir com "os hooks não existem".
 *
 * Read-only. severity: 'warn' — só é relevante quando o projeto já provisionou
 * os hooks; sem eles, esta checagem não se aplica (ok:true, no-op).
 */

import { existsSync, readFileSync } from 'node:fs';
import nodePath from 'node:path';
import { spawnSync } from 'node:child_process';
import { PACKAGE_ROOT } from '../../_engine/root.mjs';

function resolvePrismanage() {
  const r = spawnSync('prismanage --version', { shell: true, encoding: 'utf8', timeout: 5000 });
  const ok = !r.error && r.status === 0 && !!r.stdout;
  if (!ok) return { ok: false, version: null };
  const m = r.stdout.match(/(\d+\.\d+\.\d+)/);
  return { ok: true, version: m ? m[1] : r.stdout.trim() };
}

export default {
  name: 'setup-check-cli',
  description: 'Diagnostica se o comando `prismanage` resolve no PATH (pré-requisito dos hooks do Claude Code)',
  severity: 'warn',
  when: ['manual'],

  async run(ctx) {
    const root = ctx?.paths?.root;
    const hooksMarker = root ? nodePath.join(root, '.claude', 'hooks', 'session-guard.mjs') : null;

    if (!hooksMarker || !existsSync(hooksMarker)) {
      return {
        ok: true,
        message: '.claude/hooks/session-guard.mjs não encontrado — projeto não provisionou os hooks do prismanage (nada a checar)',
        fix_hint: null,
        details: [],
        open_questions: [],
      };
    }

    const resolved = resolvePrismanage();

    if (!resolved.ok) {
      return {
        ok: false,
        message: '`prismanage` não resolve no PATH desta máquina',
        fix_hint: 'npm install -g prismanage  (ou, a partir do monorepo: cd packages/cli && npm link)',
        details: [
          '✗ .claude/hooks/session-guard.mjs, session-rehydrate.mjs, pretool-guard.mjs e pretool-prismanage-lock.mjs invocam `prismanage` via PATH',
          '✗ sem o comando resolvível, esses hooks carregam e rodam mudos (fail-open) — nenhum aviso aparece na sessão',
        ],
        open_questions: [],
      };
    }

    const details = [`✓ prismanage resolve no PATH (versão ${resolved.version})`];

    let pkgVersion = null;
    try {
      pkgVersion = JSON.parse(readFileSync(nodePath.join(PACKAGE_ROOT, 'package.json'), 'utf8')).version;
    } catch {
      /* PACKAGE_ROOT sempre deveria ter um package.json válido; degrade silencioso */
    }
    if (pkgVersion && resolved.version !== pkgVersion) {
      details.push(`⚠ versão resolvida no PATH (${resolved.version}) difere da versão deste pacote (${pkgVersion})`);
    }

    return {
      ok: true,
      message: `prismanage resolve no PATH (${resolved.version})`,
      fix_hint: null,
      details,
      open_questions: [],
    };
  },
};
