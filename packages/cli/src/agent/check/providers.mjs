/**
 * agent/check/providers.mjs — Lista providers e o mapeamento papel→provider→modelo.
 *
 * Comando: prismanage agent check providers [--json] [--ping]
 *
 * Read-only: não escreve nada. Mostra o registry (default + overrides de
 * `agents.providers`), qual provider é o default da sessão, e para cada papel
 * conhecido (persona ou ator) qual provider/modelo ele resolve em runtime.
 * Indica presença da chave (`env[apiKeyEnv]`) SEM expor o valor.
 *
 * Flag --ping: faz probe de conectividade em cada provider (HEAD/GET na baseUrl,
 * valida auth e extrai rate-limit headers). Timeout 5s por provider.
 */

import { resolveActors, resolvePersonas } from '../../github/lib/github.mjs';
import { loadManageConfig } from '#lib/manage-config';
import {
  listProviderModelIds,
  listProviders,
  resolveDefaultProvider,
  resolveRoleModel,
} from '#lib/models';
import { formatEnvSource } from '../../lib/env-loader.mjs';
import { probeProvider } from '#lib/provider-probe';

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

    // Flag --ping: probe de conectividade em cada provider.
    const ping = !!ctx.args?.flags?.ping;
    let probeResults = null;
    if (ping) {
      probeResults = await Promise.all(
        providerRows.map(async (p) => {
          const result = await probeProvider(providers[p.id], {
            apiKey: env?.[p.apiKeyEnv] ?? null,
            timeoutMs: 5000,
          });
          return { id: p.id, ...result };
        }),
      );
      // Anexa o probe a cada providerRow para output JSON e detalhes.
      for (const row of providerRows) {
        const probe = probeResults.find((r) => r.id === row.id);
        if (probe) row.probe = probe;
      }
    }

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

    // Personas com model override: diagnóstico de consistência persona.model ×
    // provider.models. Bypass documentado em resolveRoleModel — falha-loud aqui.
    const personaOverrides = allRoles
      .filter((role) => personas[role]?.model != null)
      .map((role) => {
        const r = resolveRoleModel(role, { config, env });
        const provider = providers[r.providerId];
        const effectiveIds = provider ? listProviderModelIds(provider) : new Set();
        const inProvider = effectiveIds.has(r.model);
        return {
          role,
          model: r.model,
          providerId: r.providerId,
          requestedProvider: r.requestedProvider,
          in_provider: inProvider,
        };
      });

    const modelOverrideWarnings = personaOverrides
      .filter((o) => !o.in_provider)
      .map(
        (o) =>
          `personas.${o.role}.model="${o.model}" NÃO está em provider.models ` +
          `(${o.providerId}); bypass documentado — verifique se é intencional.`,
      );

    // Helper para formatar probe em linha humana.
    const formatProbe = (probe) => {
      if (!probe) return '';
      const icon = probe.ok ? '✓' : '✗';
      const status = probe.status != null ? ` ${probe.status}` : '';
      const latency = ` (${probe.latencyMs}ms)`;
      let rateInfo = '';
      if (probe.rateLimit?.requestsLimit != null) {
        rateInfo = ` | rate: ${probe.rateLimit.requestsLimit} RPM`;
        if (probe.retryAfterSec != null) rateInfo += `, reset em ${probe.retryAfterSec}s`;
      }
      const msg = probe.message && probe.message !== 'ok' ? ` (${probe.message})` : '';
      return ` ${icon}${status}${latency}${msg}${rateInfo}`;
    };

    const details = [
      `default provider: ${defaultProvider}`,
      '',
      'providers:',
      ...providerRows.map((p) =>
        `  ${p.id}${p.is_default ? ' (default)' : ''}: baseUrl=${p.baseUrl ?? '(oficial)'} ` +
        `apiKeyEnv=${p.apiKeyEnv} key=${p.key_present ? 'presente' : 'ausente'} (${p.key_source}) ` +
        `ctx=${p.contextWindow ?? '(auto)'} ` +
        `models={opus:${p.models.opus ?? '-'}, ` +
        `sonnet:${p.models.sonnet ?? '-'}, haiku:${p.models.haiku ?? '-'}, default:${p.models.default ?? '-'}}` +
        formatProbe(p.probe),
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
      '',
      'personas com model override:',
      ...(personaOverrides.length
        ? personaOverrides.map((o) => {
            const status = o.in_provider ? '✓' : '⚠ model NÃO está em provider.models';
            return `  ${o.role}: model='${o.model}' provider=${o.providerId} ${status}`;
          })
        : ['  (nenhuma)']),
      ...(warnings.length ? ['', '⚠ avisos:', ...warnings.map((w) => `  - ${w}`)] : []),
      ...(modelOverrideWarnings.length
        ? ['', '⚠ avisos de model override:', ...modelOverrideWarnings.map((w) => `  - ${w}`)]
        : []),
    ];

    const allWarnings = [...warnings, ...modelOverrideWarnings];

    // Resumo do ping: quantos providers responderam ok.
    let pingSummary = '';
    if (probeResults) {
      const pingOk = probeResults.filter((r) => r.ok).length;
      pingSummary = ` — ping ok para ${pingOk}/${probeResults.length}`;
    }

    return {
      ok: true,
      message: `${providerRows.length} provider(s), default="${defaultProvider}", ${roleRows.length} papel(is)` +
        (allWarnings.length ? `, ${allWarnings.length} aviso(s)` : '') +
        pingSummary,
      details,
      providers: providerRows,
      roles: roleRows,
      persona_overrides: personaOverrides,
      warnings: allWarnings,
    };
  },
};
