/**
 * agent/check/providers.mjs — Lista providers e o mapeamento papel→provider→modelo.
 *
 * Comando: prismanage agent check providers [--json]
 *
 * Read-only: não escreve nada. Mostra o registry (default + overrides de
 * `agents.providers`), qual provider é o default da sessão, e para cada papel
 * conhecido (persona ou ator) qual provider/modelo ele resolve em runtime.
 * Indica presença da chave (`env[apiKeyEnv]`) SEM expor o valor.
 */

import { resolveActors, resolvePersonas } from '../../github/lib/github.mjs';
import { loadManageConfig } from '#lib/manage-config';
import {
  listProviders,
  resolveDefaultProvider,
  resolveRoleModel,
} from '#lib/models';
import { formatEnvSource } from '../../lib/env-loader.mjs';

export default {
  name: 'agent-check-providers',
  description: 'Lista providers e o mapeamento papel→provider→modelo (read-only)',
  severity: 'warn',
  when: ['manual'],

  async run(ctx) {
    const config = loadManageConfig();
    const env = ctx.env ?? process.env;
    const defaultProvider = resolveDefaultProvider(config);
    const providers = listProviders(config);

    const providerRows = Object.entries(providers).map(([id, p]) => ({
      id,
      is_default: id === defaultProvider,
      baseUrl: p.baseUrl,
      apiKeyEnv: p.apiKeyEnv,
      contextWindow: p.contextWindow ?? null,
      key_present: !!env?.[p.apiKeyEnv],
      key_source: formatEnvSource(ctx.envSources?.[p.apiKeyEnv] ?? null),
      models: p.models,
    }));

    const personas = resolvePersonas();
    const actors = resolveActors();
    const allRoles = [...new Set([...Object.keys(personas), ...Object.keys(actors)])];
    const roleRows = allRoles.map((role) => {
      const r = resolveRoleModel(role, { config, env });
      const explicit = !!personas[role]?.model;
      return {
        role,
        providerId: r.providerId,
        requestedProvider: r.requestedProvider,
        providerOverrideIgnored: r.providerOverrideIgnored,
        alias: r.alias,
        model: r.model,
        apiKeyEnv: r.apiKeyEnv,
        key_present: !!r.apiKey,
        key_source: formatEnvSource(ctx.envSources?.[r.apiKeyEnv] ?? null),
        alias_label: explicit ? 'explicit' : (r.alias ?? 'default'),
      };
    });

    const warnings = roleRows
      .filter((r) => r.providerOverrideIgnored)
      .map(
        (r) =>
          `personas.${r.role}.provider="${r.requestedProvider}" é ignorado no Modo A ` +
          `(a sessão usa "${defaultProvider}"); efeito só na Fase 2 (router).`,
      );

    const details = [
      `default provider: ${defaultProvider}`,
      '',
      'providers:',
      ...providerRows.map((p) =>
        `  ${p.id}${p.is_default ? ' (default)' : ''}: baseUrl=${p.baseUrl ?? '(oficial)'} ` +
        `apiKeyEnv=${p.apiKeyEnv} key=${p.key_present ? 'presente' : 'ausente'} (${p.key_source}) ` +
        `ctx=${p.contextWindow ?? '(auto)'} ` +
        `models={fable:${p.models.fable ?? '-'}, opus:${p.models.opus ?? '-'}, ` +
        `sonnet:${p.models.sonnet ?? '-'}, haiku:${p.models.haiku ?? '-'}, default:${p.models.default ?? '-'}}`,
      ),
      '',
      'papéis → provider/modelo:',
      ...roleRows.map((r) => {
        const modelLabel = r.model ?? (r.alias ? '(alias nativo)' : '(sem alias/model)');
        const flag = r.providerOverrideIgnored ? '  ⚠ override ignorado' : '';
        return (
          `  ${r.role}: ${r.providerId}/${modelLabel} ` +
          `[alias=${r.alias_label}] key=${r.key_present ? 'ok' : '—'} (${r.key_source})${flag}`
        );
      }),
      ...(warnings.length ? ['', '⚠ avisos:', ...warnings.map((w) => `  - ${w}`)] : []),
    ];

    return {
      ok: true,
      message: `${providerRows.length} provider(s), default="${defaultProvider}", ${roleRows.length} papel(is)` +
        (warnings.length ? `, ${warnings.length} aviso(s)` : ''),
      details,
      providers: providerRows,
      roles: roleRows,
      warnings,
    };
  },
};
