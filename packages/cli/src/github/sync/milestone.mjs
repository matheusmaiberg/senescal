/**
 * github/sync/milestone.mjs — Cria milestone no GitHub e seta como ativo
 *
 * Comando: prismanage github sync milestone <nome>
 *            [--due YYYY-MM-DD]
 *            [--description "..."]
 *            [--no-activate]
 *
 * Flags:
 *   --due          Data de vencimento no formato YYYY-MM-DD
 *   --description  Descrição do milestone
 *   --no-activate  Cria sem setar como milestone ativo local
 */

import { requireToken } from '../lib/github.mjs';
import {
  createMilestone,
  setActiveMilestone,
} from '../lib/milestones.mjs';

export default {
  name: 'github-sync-milestone',
  description: 'Cria milestone no GitHub e seta como ativo em .milestone-active.json',
  when: ['manual'],
  supports_dry_run: true,

  async run(ctx) {
    const { log, args } = ctx;
    const { flags, dryRun } = args;

    const title = args.positional[0];
    if (!title) {
      return {
        ok: false,
        message: 'Argumento obrigatório: nome do milestone',
        fix_hint: 'Uso: prismanage github sync milestone <nome> [--due YYYY-MM-DD] [--description "..."] [--no-activate]',
      };
    }

    const description = flags.description ?? flags.d ?? '';
    const dueOn       = flags.due ?? null;
    const noActivate  = !!(flags['no-activate'] ?? flags['no_activate'] ?? false);

    // Validar formato de data se fornecida
    if (dueOn && !/^\d{4}-\d{2}-\d{2}$/.test(dueOn)) {
      return {
        ok: false,
        message: `Formato de data inválido: "${dueOn}"`,
        fix_hint: 'Use o formato YYYY-MM-DD (ex.: 2026-07-31)',
      };
    }

    const auth = requireToken();
    if (!auth.ok) {
      return { ok: false, message: auth.error, fix_hint: 'Execute: gh auth login' };
    }

    if (dryRun) {
      log.warn('Modo --dry-run: nenhuma ação executada');
      const actions = [
        `Criar milestone: "${title}"`,
        description ? `Descrição: "${description}"` : null,
        dueOn ? `Due: ${dueOn}` : null,
        noActivate ? null : `Setar como ativo em .milestone-active.json`,
      ].filter(Boolean);
      return { ok: true, dry_run: true, message: `${actions.length} ação(ões) seriam executadas`, details: actions };
    }

    // Criar milestone via REST
    log.info(`Criando milestone: "${title}"`);
    let milestone;
    try {
      milestone = createMilestone({ title, description, dueOn });
    } catch (err) {
      return {
        ok: false,
        message: `Falha ao criar milestone: ${err.message}`,
        fix_hint: 'Verifique autenticação: gh auth status',
      };
    }

    log.info(`Milestone #${milestone.number} criado: ${milestone.html_url ?? milestone.url ?? ''}`);

    // Setar como ativo (a menos que --no-activate)
    if (!noActivate) {
      setActiveMilestone(milestone.number, milestone.title);
      log.info(`Milestone ativo: #${milestone.number} "${milestone.title}"`);
    }

    // Milestone "pobre" (sem descrição) perde o contrato executável da fase
    // (objetivo + EARS + DoD). O caminho spec-driven gera isso a partir da spec
    // e mantém `check ears`/`check queue` úteis — sugere sem impor.
    const specHint = !description
      ? 'Milestone sem descrição. Para o contrato executável (objetivo + EARS + DoD) a '
        + 'partir de uma spec: prismanage github make milestone-from-spec <feature> --fase <N> --update '
        + `${milestone.number}`
      : null;

    const details = [
      `Milestone: #${milestone.number} — "${milestone.title}"`,
      milestone.html_url ? `URL: ${milestone.html_url}` : null,
      dueOn ? `Due: ${dueOn}` : null,
      noActivate
        ? 'Ativo: não (--no-activate passado)'
        : `Ativo: sim (.milestone-active.json atualizado)`,
      specHint ? '' : null,
      specHint ? `💡 ${specHint}` : null,
    ].filter((l) => l !== null);

    return {
      ok: true,
      message: `Milestone #${milestone.number} criado${noActivate ? '' : ' e ativo'}`,
      details,
      next_command: specHint,
    };
  },
};
