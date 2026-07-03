/**
 * setup/run/migrate-config — Migra manage.config.json → .prismanage/config.json
 *
 * Comando: prismanage setup run migrate-config [--dry-run]
 *
 * Move:
 *   manage.config.json   → .prismanage/config.json      (versionado)
 *   .milestone-active.json → .prismanage/milestone-active.json  (gitignorado)
 *
 * Ajusta .gitignore:
 *   - Remove entrada ".milestone-active.json" se existir
 *   - Adiciona ".prismanage/milestone-active.json"
 *   - Garante que ".prismanage/config.json" NÃO está ignorado
 *
 * Usa git mv quando o arquivo for trackeado; fs.rename caso contrário.
 * Idempotente: rodar 2× = no-op com mensagem clara.
 * --dry-run mostra o plano sem executar.
 */

import fsSync from 'node:fs';
import nodePath from 'node:path';
import { spawnSync } from 'node:child_process';

export default {
  name: 'setup-run-migrate-config',
  description: 'Migra manage.config.json → .prismanage/config.json (novo layout canônico)',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const { log, paths, args } = ctx;
    const { dryRun } = args;
    const root = paths.root;

    const srcConfig   = nodePath.join(root, 'manage.config.json');
    const dstDir      = nodePath.join(root, '.prismanage');
    const dstConfig   = nodePath.join(dstDir, 'config.json');
    const srcActive   = nodePath.join(root, '.milestone-active.json');
    const dstActive   = nodePath.join(dstDir, 'milestone-active.json');
    const gitignore   = nodePath.join(root, '.gitignore');

    const steps = [];
    const skipped = [];

    // ── Verificar se já migrado ──────────────────────────────────────────────
    const configAlreadyMigrated = fsSync.existsSync(dstConfig) && !fsSync.existsSync(srcConfig);
    const activeAlreadyMigrated = fsSync.existsSync(dstActive) && !fsSync.existsSync(srcActive);

    if (configAlreadyMigrated && activeAlreadyMigrated) {
      return {
        ok: true,
        message: 'Migração já concluída (idempotente) — nenhuma ação necessária',
        details: [
          `✓ .prismanage/config.json já existe`,
          `✓ .prismanage/milestone-active.json (ou ausente — ok)`,
        ],
        steps,
      };
    }

    // ── Plano ────────────────────────────────────────────────────────────────

    if (!fsSync.existsSync(srcConfig) && !fsSync.existsSync(dstConfig)) {
      return {
        ok: false,
        message: 'manage.config.json não encontrado na raiz do projeto',
        fix_hint: 'Crie o arquivo ou inicialize o projeto com: prismanage setup',
        steps,
      };
    }

    // ── Criar dir .prismanage/ ───────────────────────────────────────────────
    if (!fsSync.existsSync(dstDir)) {
      if (dryRun) {
        steps.push(`[dry-run] criaria .prismanage/`);
      } else {
        fsSync.mkdirSync(dstDir, { recursive: true });
        steps.push(`Criado .prismanage/`);
      }
    }

    // ── Mover manage.config.json → .prismanage/config.json ──────────────────
    if (!configAlreadyMigrated && fsSync.existsSync(srcConfig)) {
      if (dryRun) {
        steps.push(`[dry-run] moveria manage.config.json → .prismanage/config.json`);
      } else {
        const tracked = isGitTracked(root, 'manage.config.json');
        if (tracked) {
          const r = spawnSync('git', ['mv', srcConfig, dstConfig], {
            cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
          });
          if (r.status !== 0) {
            return {
              ok: false,
              message: `git mv falhou: ${(r.stderr || r.stdout || '').trim()}`,
              steps,
            };
          }
          steps.push(`git mv manage.config.json → .prismanage/config.json`);
        } else {
          fsSync.renameSync(srcConfig, dstConfig);
          steps.push(`mv manage.config.json → .prismanage/config.json`);
        }
      }
    } else if (configAlreadyMigrated) {
      skipped.push('manage.config.json já migrado');
    }

    // ── Mover .milestone-active.json → .prismanage/milestone-active.json ────
    if (!activeAlreadyMigrated && fsSync.existsSync(srcActive)) {
      if (dryRun) {
        steps.push(`[dry-run] moveria .milestone-active.json → .prismanage/milestone-active.json`);
      } else {
        // .milestone-active.json é gitignorado — normalmente não trackeado
        const tracked = isGitTracked(root, '.milestone-active.json');
        if (tracked) {
          const r = spawnSync('git', ['mv', srcActive, dstActive], {
            cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
          });
          if (r.status !== 0) {
            return {
              ok: false,
              message: `git mv .milestone-active.json falhou: ${(r.stderr || r.stdout || '').trim()}`,
              steps,
            };
          }
          steps.push(`git mv .milestone-active.json → .prismanage/milestone-active.json`);
        } else {
          fsSync.renameSync(srcActive, dstActive);
          steps.push(`mv .milestone-active.json → .prismanage/milestone-active.json`);
        }
      }
    } else if (!fsSync.existsSync(srcActive)) {
      skipped.push('.milestone-active.json ausente (ok — arquivo local)');
    }

    // ── Ajustar .gitignore ───────────────────────────────────────────────────
    if (dryRun) {
      steps.push(`[dry-run] ajustaria .gitignore`);
    } else {
      updateGitignore(gitignore, steps, log);
    }

    if (dryRun) {
      log.warn('[dry-run] nenhuma ação executada. Rode sem --dry-run para aplicar.');
      return {
        ok: true,
        dry_run: true,
        message: 'Plano de migração (--dry-run)',
        details: [...steps, ...skipped.map(s => `• ${s}`)],
        steps,
      };
    }

    return {
      ok: true,
      message: 'Migração concluída — config agora em .prismanage/config.json',
      details: [
        ...steps,
        ...skipped.map(s => `• ignorado: ${s}`),
        'Próximo: adicione .prismanage/ ao controle de versão e comite',
      ],
      steps,
    };
  },
};

// ── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Verifica se `file` é trackeado pelo git no diretório `cwd`.
 * @param {string} cwd
 * @param {string} file
 * @returns {boolean}
 */
function isGitTracked(cwd, file) {
  const r = spawnSync('git', ['ls-files', '--error-unmatch', file], {
    cwd, encoding: 'utf8', stdio: ['ignore', 'ignore', 'ignore'],
  });
  return r.status === 0;
}

/**
 * Ajusta o .gitignore do projeto:
 *   - Remove ".milestone-active.json" se existir
 *   - Adiciona ".prismanage/milestone-active.json" se não existir
 *   - Adiciona ".prismanage/config.local.json" se não existir (overrides por máquina)
 *   - Garante que ".prismanage/config.json" NÃO está ignorado
 *
 * @param {string} gitignorePath
 * @param {string[]} steps — array mutável para registro das ações
 * @param {object} log
 */
function updateGitignore(gitignorePath, steps, log) {
  let content = '';
  if (fsSync.existsSync(gitignorePath)) {
    try {
      content = fsSync.readFileSync(gitignorePath, 'utf8');
    } catch (err) {
      log.warn(`Não foi possível ler .gitignore: ${err.message}`);
      return;
    }
  }

  const lines = content.split('\n');
  let changed = false;

  // 1. Remover entrada legada ".milestone-active.json" (linha exata ou com comentário inline)
  const filtered = lines.filter(line => {
    const trimmed = line.replace(/#.*$/, '').trim();
    if (trimmed === '.milestone-active.json') {
      changed = true;
      return false;
    }
    return true;
  });

  // 2. Adicionar ".prismanage/milestone-active.json" se ainda não estiver
  const hasNewActive = filtered.some(l => l.replace(/#.*$/, '').trim() === '.prismanage/milestone-active.json');
  if (!hasNewActive) {
    filtered.push('', '# Estado local do milestone ativo (novo layout — gitignorado)', '.prismanage/milestone-active.json');
    changed = true;
  }

  // 3. Adicionar ".prismanage/config.local.json" se ainda não estiver (overrides por máquina)
  const hasLocalConfig = filtered.some(l => l.replace(/#.*$/, '').trim() === '.prismanage/config.local.json');
  if (!hasLocalConfig) {
    filtered.push('', '# Config local por máquina/dev — NÃO versionado (overrides de config.json)', '.prismanage/config.local.json');
    changed = true;
  }

  // 4. Verificar se ".prismanage/config.json" ou ".prismanage/" está ignorado (erro se estiver)
  const ignoredPrismanage = filtered.some(l => {
    const t = l.replace(/#.*$/, '').trim();
    return t === '.prismanage/' || t === '.prismanage' || t === '.prismanage/config.json';
  });
  if (ignoredPrismanage) {
    steps.push('AVISO: .prismanage/ ou .prismanage/config.json está no .gitignore — remova manualmente para garantir que a config seja versionada');
  }

  if (changed) {
    const newContent = filtered.join('\n');
    try {
      fsSync.writeFileSync(gitignorePath, newContent.endsWith('\n') ? newContent : newContent + '\n', 'utf8');
      steps.push(`.gitignore atualizado (${ignoredPrismanage ? 'AVISO: verifique manualmente' : 'ok'})`);
    } catch (err) {
      log.warn(`Não foi possível atualizar .gitignore: ${err.message}`);
      steps.push(`AVISO: falha ao atualizar .gitignore — ${err.message}`);
    }
  } else {
    steps.push('.gitignore já correto (sem alterações)');
  }
}
