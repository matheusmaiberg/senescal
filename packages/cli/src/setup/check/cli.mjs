/**
 * setup/check/cli — Diagnostica se o comando `senescal` resolve no PATH.
 *
 * Comando: senescal setup check cli
 *
 * Os hooks do Claude Code provisionados por `setup run claude`
 * (.claude/hooks/entry-points/run.mjs, que delega ao engine e às suas
 * conditions/rules) invocam `senescal` via PATH (spawnSync + shell:true
 * nas conditions — ex.: `conditions/session-state.mjs` spawna
 * `senescal agent check session`) — se o comando não resolver nesta
 * máquina, os hooks carregam normalmente e rodam mudos (fail-open por
 * design), sem nenhum sinal visível na sessão. Esse silêncio é fácil de
 * confundir com "os hooks não existem".
 *
 * Read-only. severity: 'warn' — só é relevante quando o projeto já provisionou
 * os hooks; sem eles, esta checagem não se aplica (ok:true, no-op).
 */

import { existsSync, readFileSync } from 'node:fs';
import nodePath from 'node:path';
import { spawnSync } from 'node:child_process';
import { PACKAGE_ROOT } from '../../_engine/root.mjs';

function resolveSenescal() {
  const r = spawnSync('senescal --version', { shell: true, encoding: 'utf8', timeout: 5000 });
  const ok = !r.error && r.status === 0 && !!r.stdout;
  if (!ok) return { ok: false, version: null };
  const m = r.stdout.match(/(\d+\.\d+\.\d+)/);
  return { ok: true, version: m ? m[1] : r.stdout.trim() };
}

export default {
  name: 'setup-check-cli',
  description: 'Diagnostica se o comando `senescal` resolve no PATH (pré-requisito dos hooks do Claude Code)',
  severity: 'warn',
  when: ['manual'],

  async run(ctx) {
    const root = ctx?.paths?.root;
    const hooksMarker = root ? nodePath.join(root, '.claude', 'hooks', 'entry-points', 'run.mjs') : null;

    if (!hooksMarker || !existsSync(hooksMarker)) {
      return {
        ok: true,
        message: '.claude/hooks/entry-points/run.mjs não encontrado — projeto não provisionou os hooks do senescal (nada a checar)',
        fix_hint: null,
        details: [],
        open_questions: [],
      };
    }

    const resolved = resolveSenescal();

    if (!resolved.ok) {
      return {
        ok: false,
        message: '`senescal` não resolve no PATH desta máquina',
        fix_hint: 'npm install -g senescal  (ou, a partir do monorepo: cd packages/cli && npm link)',
        details: [
          '✗ .claude/hooks/entry-points/run.mjs (engine + conditions/rules provisionados) invoca `senescal` via PATH',
          '✗ sem o comando resolvível, esses hooks carregam e rodam mudos (fail-open) — nenhum aviso aparece na sessão',
        ],
        open_questions: [],
      };
    }

    const details = [`✓ senescal resolve no PATH (versão ${resolved.version})`];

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
      message: `senescal resolve no PATH (${resolved.version})`,
      fix_hint: null,
      details,
      open_questions: [],
    };
  },
};
