/**
 * github/lib/mutations.mjs — Camada 2: writes no GitHub Project
 *
 * Todas as funções retornam `{ ok, data?, error? }` — nunca jogam exceção.
 * Recebem IDs como parâmetros — NÃO importam config.mjs.
 *
 * Depende de: lib/transport/graphql.mjs (Camada 1)
 *
 * PRD: docs/especificacoes/github-sync-refactor/prd.md — Wave 3, issue #229
 */

import { execGraphQL } from './transport/graphql.mjs';

// ─── withRetry ────────────────────────────────────────────────────────────────

/**
 * Executa `fn` com backoff exponencial.
 * Substitui o sleep hack de `start.mjs` (`execSync('node -e ...')`).
 *
 * @template T
 * @param {() => T | Promise<T>} fn
 * @param {{
 *   maxAttempts?: number,
 *   initialDelayMs?: number,
 *   factor?: number,
 *   shouldRetry?: (err: Error, attempt: number) => boolean,
 *   onRetry?: (attempt: number, delayMs: number, err: Error) => void,
 * }} [opts]
 * @returns {Promise<T>}
 * @throws o último erro se todas as tentativas falharem
 */
export async function withRetry(fn, opts = {}) {
  const {
    maxAttempts    = 3,
    initialDelayMs = 500,
    factor         = 2,
    shouldRetry    = () => true,
    onRetry        = () => {},
  } = opts;

  let delay   = initialDelayMs;
  let lastErr;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt === maxAttempts || !shouldRetry(err, attempt)) throw err;
      onRetry(attempt, delay, err);
      await new Promise((r) => setTimeout(r, delay));
      delay = Math.min(delay * factor, 30_000);
    }
  }

  throw lastErr;
}

// ─── moveToStatus ─────────────────────────────────────────────────────────────

/**
 * Move um item do projeto para o status especificado.
 *
 * @param {string} projectId
 * @param {string} itemId
 * @param {string} statusFieldId
 * @param {string} optionId
 * @returns {{ ok: boolean, data?: object, error?: string }}
 */
export async function moveToStatus(projectId, itemId, statusFieldId, optionId) {
  const query = `
    mutation($projectId: ID!, $itemId: ID!, $fieldId: ID!, $optionId: String!) {
      updateProjectV2ItemFieldValue(input: {
        projectId: $projectId
        itemId: $itemId
        fieldId: $fieldId
        value: { singleSelectOptionId: $optionId }
      }) {
        projectV2Item { id }
      }
    }
  `;
  try {
    const result = execGraphQL(query, { projectId, itemId, fieldId: statusFieldId, optionId });
    if (result?.errors?.length) {
      return { ok: false, error: result.errors.map((e) => e.message).join('; ') };
    }
    return { ok: true, data: result?.data?.updateProjectV2ItemFieldValue };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// ─── setDate ──────────────────────────────────────────────────────────────────

/**
 * Define um campo de data num item do projeto.
 *
 * @param {string} projectId
 * @param {string} itemId
 * @param {string} fieldId
 * @param {string} dateStr — formato YYYY-MM-DD
 * @returns {{ ok: boolean, data?: object, error?: string }}
 */
export async function setDate(projectId, itemId, fieldId, dateStr) {
  const query = `
    mutation($projectId: ID!, $itemId: ID!, $fieldId: ID!, $date: Date!) {
      updateProjectV2ItemFieldValue(input: {
        projectId: $projectId
        itemId: $itemId
        fieldId: $fieldId
        value: { date: $date }
      }) {
        projectV2Item { id }
      }
    }
  `;
  try {
    const result = execGraphQL(query, { projectId, itemId, fieldId, date: dateStr });
    if (result?.errors?.length) {
      return { ok: false, error: result.errors.map((e) => e.message).join('; ') };
    }
    return { ok: true, data: result?.data?.updateProjectV2ItemFieldValue };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// ─── setType ──────────────────────────────────────────────────────────────────

/**
 * Define o campo Type de um item do projeto.
 *
 * @param {string} projectId
 * @param {string} itemId
 * @param {string} typeFieldId
 * @param {string} optionId
 * @returns {{ ok: boolean, data?: object, error?: string }}
 */
export async function setType(projectId, itemId, typeFieldId, optionId) {
  const query = `
    mutation($projectId: ID!, $itemId: ID!, $fieldId: ID!, $optionId: String!) {
      updateProjectV2ItemFieldValue(input: {
        projectId: $projectId
        itemId: $itemId
        fieldId: $fieldId
        value: { singleSelectOptionId: $optionId }
      }) {
        projectV2Item { id }
      }
    }
  `;
  try {
    const result = execGraphQL(query, { projectId, itemId, fieldId: typeFieldId, optionId });
    if (result?.errors?.length) {
      return { ok: false, error: result.errors.map((e) => e.message).join('; ') };
    }
    return { ok: true, data: result?.data?.updateProjectV2ItemFieldValue };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// ─── addItemToProject ─────────────────────────────────────────────────────────

/**
 * Adiciona uma issue (ou PR) ao projeto via GraphQL.
 *
 * @param {string} projectId
 * @param {string} contentId — node-id da issue ou PR
 * @returns {{ ok: boolean, data?: { itemId: string }, error?: string }}
 */
export async function addItemToProject(projectId, contentId) {
  const query = `
    mutation($projectId: ID!, $contentId: ID!) {
      addProjectV2ItemById(input: {
        projectId: $projectId
        contentId: $contentId
      }) {
        item { id }
      }
    }
  `;
  try {
    const result = execGraphQL(query, { projectId, contentId });
    if (result?.errors?.length) {
      return { ok: false, error: result.errors.map((e) => e.message).join('; ') };
    }
    const itemId = result?.data?.addProjectV2ItemById?.item?.id;
    return { ok: true, data: { itemId } };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// ─── setSingleSelectField ────────────────────────────────────────────────────

/**
 * Define um campo single-select generico num item do projeto.
 *
 * @param {string} projectId
 * @param {string} itemId
 * @param {string} fieldId
 * @param {string} optionId
 * @returns {{ ok: boolean, data?: object, error?: string }}
 */
export async function setSingleSelectField(projectId, itemId, fieldId, optionId) {
  const query = `
    mutation($projectId: ID!, $itemId: ID!, $fieldId: ID!, $optionId: String!) {
      updateProjectV2ItemFieldValue(input: {
        projectId: $projectId
        itemId: $itemId
        fieldId: $fieldId
        value: { singleSelectOptionId: $optionId }
      }) {
        projectV2Item { id }
      }
    }
  `;
  try {
    const result = execGraphQL(query, { projectId, itemId, fieldId, optionId });
    if (result?.errors?.length) {
      return { ok: false, error: result.errors.map((e) => e.message).join('; ') };
    }
    return { ok: true, data: result?.data?.updateProjectV2ItemFieldValue };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// ─── setTextField ─────────────────────────────────────────────────────────────

/**
 * Define um campo de texto generico num item do projeto.
 *
 * @param {string} projectId
 * @param {string} itemId
 * @param {string} fieldId
 * @param {string} text
 * @returns {{ ok: boolean, data?: object, error?: string }}
 */
export async function setTextField(projectId, itemId, fieldId, text) {
  const query = `
    mutation($projectId: ID!, $itemId: ID!, $fieldId: ID!, $text: String!) {
      updateProjectV2ItemFieldValue(input: {
        projectId: $projectId
        itemId: $itemId
        fieldId: $fieldId
        value: { text: $text }
      }) {
        projectV2Item { id }
      }
    }
  `;
  try {
    const result = execGraphQL(query, { projectId, itemId, fieldId, text });
    if (result?.errors?.length) {
      return { ok: false, error: result.errors.map((e) => e.message).join('; ') };
    }
    return { ok: true, data: result?.data?.updateProjectV2ItemFieldValue };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// ─── setNumberField ───────────────────────────────────────────────────────────

/**
 * Define um campo numerico generico num item do projeto.
 *
 * @param {string} projectId
 * @param {string} itemId
 * @param {string} fieldId
 * @param {number} number
 * @returns {{ ok: boolean, data?: object, error?: string }}
 */
export async function setNumberField(projectId, itemId, fieldId, number) {
  const query = `
    mutation($projectId: ID!, $itemId: ID!, $fieldId: ID!, $number: Float!) {
      updateProjectV2ItemFieldValue(input: {
        projectId: $projectId
        itemId: $itemId
        fieldId: $fieldId
        value: { number: $number }
      }) {
        projectV2Item { id }
      }
    }
  `;
  try {
    const result = execGraphQL(query, { projectId, itemId, fieldId, number });
    if (result?.errors?.length) {
      return { ok: false, error: result.errors.map((e) => e.message).join('; ') };
    }
    return { ok: true, data: result?.data?.updateProjectV2ItemFieldValue };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// ─── updateDraftIssueBody ─────────────────────────────────────────────────────

/**
 * Atualiza o body de um DraftIssue no projeto.
 *
 * @param {string} draftId — node-id do DraftIssue (content.id)
 * @param {string} body    — novo conteúdo markdown
 * @returns {{ ok: boolean, data?: object, error?: string }}
 */
export async function updateDraftIssueBody(draftId, body) {
  const query = `
    mutation($draftId: ID!, $body: String!) {
      updateProjectV2DraftIssue(input: {
        draftIssueId: $draftId
        body: $body
      }) {
        draftIssue { id body }
      }
    }
  `;
  try {
    const result = execGraphQL(query, { draftId, body });
    if (result?.errors?.length) {
      return { ok: false, error: result.errors.map((e) => e.message).join('; ') };
    }
    return { ok: true, data: result?.data?.updateProjectV2DraftIssue };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}
