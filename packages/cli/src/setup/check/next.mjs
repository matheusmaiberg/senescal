/**
 * setup/check/next — Diagnostica a estrutura de um projeto Next.js.
 *
 * Comando: prismanage setup check next
 *
 * Read-only (só leitura de arquivos). severity: 'warn'.
 */

import { readFileSync, existsSync, readdirSync } from 'node:fs';
import nodePath from 'node:path';

const RELEVANT_SCRIPTS = ['dev', 'build', 'start', 'test', 'lint'];

function fileExists(dir, pattern) {
  // Simula glob simples: procura qualquer arquivo que comece com pattern até o ponto.
  try {
    const files = readdirSync(dir);
    const prefix = pattern.split('.*')[0];
    return files.some((f) => f.startsWith(prefix));
  } catch {
    return false;
  }
}

export default {
  name: 'setup-check-next',
  description: 'Diagnostica estrutura Next.js (package.json, scripts, next.config, prisma, tailwind)',
  severity: 'warn',
  when: ['manual'],

  async run(ctx) {
    const { paths } = ctx;

    const details = [];
    const problems = [];
    const hints = [];
    const ok = (m) => details.push(`✓ ${m}`);
    const bad = (m, hint) => { details.push(`✗ ${m}`); problems.push(m); if (hint) hints.push(hint); };
    const skip = (m) => details.push(`• ${m}`);

    const packageJsonPath = nodePath.join(paths.root, 'package.json');
    let pkg = null;
    try {
      pkg = JSON.parse(readFileSync(packageJsonPath, 'utf-8'));
      ok('package.json encontrado');
    } catch {
      bad('package.json não encontrado', 'inicie o projeto com npm init ou crie o package.json');
      return finalize();
    }

    const scripts = pkg.scripts ?? {};
    const presentScripts = RELEVANT_SCRIPTS.filter((s) => typeof scripts[s] === 'string');
    const missingScripts = RELEVANT_SCRIPTS.filter((s) => typeof scripts[s] !== 'string');

    if (presentScripts.length > 0) ok(`scripts presentes: ${presentScripts.join(', ')}`);
    if (missingScripts.length > 0) {
      skip(`scripts ausentes: ${missingScripts.join(', ')}`);
    }

    const nextConfigExists = fileExists(paths.root, 'next.config.');
    if (nextConfigExists) ok('next.config.* encontrado');
    else bad('next.config.* não encontrado', 'crie next.config.js/mjs/ts na raiz do projeto');

    const prismaSchemaPath = nodePath.join(paths.root, 'prisma', 'schema.prisma');
    if (existsSync(prismaSchemaPath)) ok('prisma/schema.prisma encontrado');
    else bad('prisma/schema.prisma não encontrado', 'crie prisma/schema.prisma se o projeto usa Prisma');

    const tailwindConfigExists = fileExists(paths.root, 'tailwind.config.');
    if (tailwindConfigExists) ok('tailwind.config.* encontrado');
    else skip('tailwind.config.* não encontrado');

    return finalize();

    function finalize() {
      return {
        ok: problems.length === 0,
        message: problems.length === 0
          ? 'Estrutura Next.js ok'
          : `${problems.length} pendência(s) na estrutura Next.js`,
        fix_hint: hints[0] ?? null,
        details,
        open_questions: [],
      };
    }
  },
};
