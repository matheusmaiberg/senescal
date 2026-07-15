/**
 * lib/timezone.mjs — Fuso horário da máquina no settings.local.json do Claude.
 *
 * Módulo DESACOPLADO: não conhece providers, hooks nem o resto do fluxo de
 * setup. Responde só a duas perguntas — "qual o fuso IANA desta máquina" e
 * "como carimbá-lo no settings.local.json sem clobberar um valor existente".
 *
 * Por que settings.local.json (e NÃO settings.json)? Fuso é MÁQUINA-específico:
 * escrevê-lo no settings.json compartilhado (que muitos projetos commitam)
 * vazaria o fuso de um dev para todo o time. O settings.local.json é a camada
 * máquina-local do Claude Code (gitignore por convenção) e tem precedência
 * sobre o compartilhado — o lugar certo para overrides de máquina.
 *
 * Por que TZ? O Claude Code não tem config dedicada de fuso: ele respeita a env
 * TZ (nomes IANA, ex.: "America/Sao_Paulo") e a propaga aos subprocessos,
 * alinhando a data/hora que o agente enxerga ao relógio do PC.
 */

import nodePath from 'node:path';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

/** Resolvedor padrão do fuso IANA (via Intl — reflete o SO e a env TZ). */
function defaultResolve() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/**
 * Fuso IANA desta máquina (ex.: "America/Sao_Paulo") ou `null` se o runtime não
 * resolve um nome utilizável. `resolve` é injetável para teste.
 *
 * @param {{ resolve?: () => string|undefined }} [opts]
 * @returns {string|null}
 */
export function detectTimezone({ resolve = defaultResolve } = {}) {
  try {
    const tz = resolve();
    const trimmed = tz ? String(tz).trim() : '';
    return trimmed || null;
  } catch {
    return null;
  }
}

/**
 * Mescla `env.TZ = tz` em `target` (settings.local.json parseado). Idempotente
 * e respeitoso com o usuário:
 *   - sem `tz`            → não mexe.
 *   - TZ ausente         → define.
 *   - TZ já presente     → mantém (não clobbera), salvo `overwrite`.
 *
 * Nunca remove nem toca em outras chaves de `env`.
 *
 * @param {object} target — settings.local.json parseado (ou {})
 * @param {string|null} tz
 * @param {{ overwrite?: boolean }} [opts]
 * @returns {{ merged: object, changed: boolean, value: string|null }}
 */
export function mergeTimezoneEnv(target, tz, { overwrite = false } = {}) {
  const merged = { ...target, env: { ...(target?.env || {}) } };
  const current = merged.env.TZ;
  if (!tz) return { merged, changed: false, value: current ?? null };
  if (current !== undefined && !overwrite) return { merged, changed: false, value: current };
  if (current === tz) return { merged, changed: false, value: tz };
  merged.env.TZ = tz;
  return { merged, changed: true, value: tz };
}

/**
 * Caminho do settings.local.json do Claude sob a raiz de um projeto.
 *
 * @param {string} root
 * @returns {string}
 */
export function localSettingsPath(root) {
  return nodePath.join(root, '.claude', 'settings.local.json');
}

/**
 * Provisiona `env.TZ` no `.claude/settings.local.json` de `root`, com o fuso
 * detectado da máquina. Único ponto de IO do módulo (espelha
 * provisionVsCodeProfiles): lê → mescla → escreve.
 *
 * @param {string} root — raiz do projeto alvo
 * @param {{ dryRun?: boolean, overwrite?: boolean, resolve?: () => string|undefined }} [opts]
 * @returns {{ path: string, tz: string|null, changed: boolean, value: string|null, wrote: boolean }}
 */
export function provisionTimezone(root, { dryRun = false, overwrite = false, resolve } = {}) {
  const tz = detectTimezone(resolve ? { resolve } : undefined);
  const path = localSettingsPath(root);

  let target = {};
  if (existsSync(path)) {
    try {
      target = JSON.parse(readFileSync(path, 'utf8'));
    } catch {
      throw new Error(`JSON inválido em ${path}`);
    }
  }

  const { merged, changed, value } = mergeTimezoneEnv(target, tz, { overwrite });
  const wrote = changed && !dryRun;
  if (wrote) {
    mkdirSync(nodePath.dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(merged, null, 2) + '\n', 'utf8');
  }
  return { path, tz, changed, value, wrote };
}
