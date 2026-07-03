/**
 * content/check/translations.mjs
 *
 * C3 — Verifica paridade de traduções entre locales.
 *
 * ESTRUTURA REAL DO PROJETO:
 *   app/src/content/blog/<locale>/<slug>.mdx
 * Onde <locale> é um diretório (pt, en, de, es, fr).
 *
 * NOTA sobre o PRD: o PRD descreve pares `*.pt-br.mdx` ↔ `*.en.mdx`
 * (locale no nome do arquivo). A estrutura real usa subdiretórios por locale.
 * Este check implementa ambas as estratégias e reporta a real como open_question
 * caso nenhum par de sufixo seja encontrado.
 *
 * Verifica: para cada slug presente em qualquer locale, ele deve existir
 * em TODOS os locales configurados em manage.config.json (ou em pt + en mínimo).
 *
 * severity: 'error'
 * when: ['post-build']
 */

import fsSync from 'node:fs';
import nodePath from 'node:path';
import { glob } from '#lib/fs';
import { pickForContext } from '#lib/elicitation';

const IGNORE = ['node_modules/**', '.git/**', '**/node_modules/**'];

// Locales mínimos obrigatórios (par pt-br ↔ en conforme PRD)
const MINIMUM_LOCALES = ['pt', 'en'];

export default {
  name: 'check-translations',
  description: 'Paridade de traduções entre locales — cada slug deve existir em pt e en',
  severity: 'error',
  when: ['post-build'],

  async run({ log, paths, config }) {
    const openQuestions = [];
    const errors = [];

    // Locales configurados
    const configLocales = config?.locales ?? [];
    // Mapeia locales do config (pt-br) para nomes de diretório (pt)
    const localeDirs = configLocales.map(l => l.replace('-br', '').replace('-', ''));

    // Diretório de conteúdo
    const contentDir = nodePath.join(paths.root, 'app', 'src', 'content', 'blog');

    // Verifica existência
    let blogExists = false;
    try {
      fsSync.accessSync(contentDir);
      blogExists = true;
    } catch {
      // Fallback para paths.content
    }

    if (blogExists) {
      // ── Estratégia 1: Subdiretórios por locale ──────────────────────────
      // Detecta quais subdiretórios existem
      let existingDirs;
      try {
        existingDirs = fsSync.readdirSync(contentDir, { withFileTypes: true })
          .filter(e => e.isDirectory())
          .map(e => e.name);
      } catch {
        existingDirs = [];
      }

      if (existingDirs.length > 0) {
        // Constrói mapa: slug → Set<locale>
        const slugToLocales = new Map();

        for (const locale of existingDirs) {
          const localeDir = nodePath.join(contentDir, locale);
          const files = await glob('*.mdx', { cwd: localeDir, ignore: IGNORE });

          for (const file of files) {
            const slug = nodePath.basename(file, '.mdx');
            if (!slugToLocales.has(slug)) {
              slugToLocales.set(slug, new Set());
            }
            slugToLocales.get(slug).add(locale);
          }
        }

        // Locales que devem ter o slug (minimum: pt + en, ou os configurados)
        const requiredLocales = localeDirs.length >= 2
          ? localeDirs.filter(l => existingDirs.includes(l))
          : MINIMUM_LOCALES.filter(l => existingDirs.includes(l));

        if (requiredLocales.length < 2) {
          openQuestions.push(
            `Não foi possível determinar locales obrigatórios. ` +
            `Diretórios encontrados: ${existingDirs.join(', ')}. ` +
            `Verificar .prismanage/config.json (locales: ${configLocales.join(', ') || 'não configurado'}).`
          );
        } else {
          for (const [slug, localesSet] of slugToLocales) {
            const missing = requiredLocales.filter(l => !localesSet.has(l));
            if (missing.length) {
              errors.push(
                `${slug}: ausente em ${missing.join(', ')} ` +
                `(presente em: ${[...localesSet].join(', ')})`
              );
            }
          }
        }

        log.info(
          `${slugToLocales.size} slug(s) verificado(s) em ${existingDirs.length} locale(s): ` +
          `${existingDirs.join(', ')}`
        );
      }
    } else {
      // ── Estratégia 2: Sufixo no nome do arquivo (*.pt-br.mdx / *.en.mdx) ──
      const allLocales = configLocales.length ? configLocales : ['pt-br', 'en'];
      const files = await glob('**/*.mdx', {
        cwd: paths.content,
        ignore: IGNORE,
      });

      // Detecta padrão de sufixo
      const localePattern = new RegExp(`\\.(${allLocales.join('|')})\\.mdx$`);
      const localeFiles = files.filter(f => localePattern.test(f));

      if (localeFiles.length === 0) {
        openQuestions.push(
          'Nenhum arquivo com sufixo de locale encontrado (*.pt-br.mdx, *.en.mdx). ' +
          'O projeto pode usar subdiretórios por locale (app/src/content/blog/<locale>/) ' +
          'em vez de sufixo no nome do arquivo. Verificar estrutura manualmente.'
        );
      } else {
        // Agrupa por base (sem locale e extensão)
        const slugToLocales = new Map();
        for (const file of localeFiles) {
          const m = file.match(/^(.+)\.([\w-]+)\.mdx$/);
          if (!m) continue;
          const [, base, locale] = m;
          if (!slugToLocales.has(base)) slugToLocales.set(base, new Set());
          slugToLocales.get(base).add(locale);
        }

        // Arquivos sem locale no nome
        const unlocaled = files.filter(f => !localePattern.test(f));
        if (unlocaled.length) {
          openQuestions.push(
            `${unlocaled.length} arquivo(s) sem locale reconhecido no nome — verificar manualmente: ` +
            unlocaled.slice(0, 5).join(', ') + (unlocaled.length > 5 ? ` ... (+${unlocaled.length - 5})` : '')
          );
        }

        for (const [base, localesSet] of slugToLocales) {
          const missing = allLocales.filter(l => !localesSet.has(l));
          if (missing.length) {
            errors.push(`${base}: tradução ausente para ${missing.join(', ')}`);
          }
        }
      }
    }

    if (errors.length) {
      return {
        ok: false,
        message: `${errors.length} slug(s) com tradução incompleta`,
        fix_hint: 'Criar arquivo MDX correspondente em cada locale faltante',
        details: [
          ...errors,
          '',
          pickForContext('validacao', { mode: 'short' }),
        ],
        open_questions: openQuestions.length ? openQuestions : undefined,
      };
    }

    return {
      ok: true,
      open_questions: openQuestions.length ? openQuestions : undefined,
    };
  },
};
