/**
 * lib/yaml.mjs — Utilitários YAML
 *
 * Implementação de parser YAML minimalista para o subconjunto usado no projeto:
 * - Escalares (string, number, boolean, null)
 * - Listas inline: [a, b, c]
 * - Listas em bloco (linhas com "- valor")
 * - Objetos aninhados simples (indentação 2/4 espaços)
 * - Strings multi-linha com | e >
 * - Comentários (#)
 *
 * Para YAML complexo (anchors, merge keys, etc.) usar js-yaml diretamente.
 */

import { readText, writeText } from '#lib/fs';

// ─── readYaml ───────────────────────────────────────────────────────────────

/**
 * Lê e parseia um arquivo YAML.
 * @param {string} filePath — caminho absoluto
 * @returns {Promise<any>}
 */
export async function readYaml(filePath) {
  const text = await readText(filePath);
  return parseYaml(text);
}

// ─── writeYaml ──────────────────────────────────────────────────────────────

/**
 * Serializa e escreve um objeto como YAML.
 * @param {string} filePath — caminho absoluto
 * @param {any} data
 */
export async function writeYaml(filePath, data) {
  const text = dumpYaml(data);
  await writeText(filePath, text);
}

// ─── validateYaml ───────────────────────────────────────────────────────────

/**
 * Valida se uma string é YAML válido (parse sem erro).
 * @param {string} text
 * @returns {{ valid: boolean, error?: string }}
 */
export function validateYaml(text) {
  try {
    parseYaml(text);
    return { valid: true };
  } catch (err) {
    return { valid: false, error: err.message };
  }
}

// ─── parseYaml ──────────────────────────────────────────────────────────────

/**
 * Parser YAML minimalista (subconjunto suficiente para frontmatter e configs).
 * @param {string} text
 * @returns {any}
 */
export function parseYaml(text) {
  const lines = text.split('\n');
  const result = parseBlock(lines, 0, 0);
  return result.value;
}

/** Parseia um bloco de linhas a partir de um nível de indentação */
function parseBlock(lines, startLine, baseIndent) {
  const obj = {};
  let i = startLine;
  let isList = false;
  const listItems = [];

  while (i < lines.length) {
    const rawLine = lines[i];
    const line = rawLine.trimEnd();

    // Linha vazia ou só comentário
    if (line.trim() === '' || line.trim().startsWith('#')) {
      i++;
      continue;
    }

    const indent = getIndent(line);

    // Linha menos indentada que o bloco atual → retorna
    if (indent < baseIndent) break;

    // Item de lista
    if (line.trimStart().startsWith('- ') || line.trimStart() === '-') {
      isList = true;
      const valueStr = line.trimStart().slice(2).trim();

      if (valueStr === '' || valueStr === '|' || valueStr === '>') {
        // Valor é bloco na próxima linha
        const nextIndent = getNextContentIndent(lines, i + 1);
        const blockResult = parseBlock(lines, i + 1, nextIndent);
        listItems.push(blockResult.value);
        i = blockResult.nextLine;
      } else if (valueStr.startsWith('{')) {
        listItems.push(parseInlineMap(valueStr));
        i++;
      } else if (valueStr.startsWith('[')) {
        listItems.push(parseInlineList(valueStr));
        i++;
      } else {
        listItems.push(parseScalar(valueStr));
        i++;
      }
      continue;
    }

    // Par chave: valor
    const colonIdx = findKeyColon(line.trimStart());
    if (colonIdx !== -1) {
      const key = line.trimStart().slice(0, colonIdx).trim();
      const rest = line.trimStart().slice(colonIdx + 1).trim();

      if (rest === '' || rest === '|' || rest === '>') {
        // Valor multi-linha ou objeto aninhado
        const nextIndent = getNextContentIndent(lines, i + 1);
        if (nextIndent > indent && nextIndent < Infinity) {
          const nextLine = lines[nextIndent !== undefined ? i + 1 : i + 1];
          const nextTrimmed = (lines[i + 1] || '').trimStart();
          // Detecta lista vs objeto
          if (nextTrimmed.startsWith('- ') || nextTrimmed === '-') {
            const blockResult = parseBlock(lines, i + 1, nextIndent);
            obj[key] = blockResult.value;
            i = blockResult.nextLine;
          } else {
            const blockResult = parseBlock(lines, i + 1, nextIndent);
            obj[key] = blockResult.value;
            i = blockResult.nextLine;
          }
        } else {
          obj[key] = null;
          i++;
        }
      } else if (rest.startsWith('{')) {
        obj[key] = parseInlineMap(rest);
        i++;
      } else if (rest.startsWith('[')) {
        obj[key] = parseInlineList(rest);
        i++;
      } else {
        obj[key] = parseScalar(rest);
        i++;
      }
      continue;
    }

    // Linha não reconhecida — ignora
    i++;
  }

  if (isList) return { value: listItems, nextLine: i };
  if (Object.keys(obj).length > 0) return { value: obj, nextLine: i };
  return { value: null, nextLine: i };
}

function getIndent(line) {
  let i = 0;
  while (i < line.length && line[i] === ' ') i++;
  return i;
}

function getNextContentIndent(lines, startLine) {
  for (let i = startLine; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() !== '' && !line.trim().startsWith('#')) {
      return getIndent(line);
    }
  }
  return Infinity;
}

/** Encontra índice do ':' separador de chave (ignora ':' dentro de strings) */
function findKeyColon(str) {
  let inStr = false;
  let strChar = '';
  for (let i = 0; i < str.length; i++) {
    const c = str[i];
    if (!inStr && (c === '"' || c === "'")) {
      inStr = true;
      strChar = c;
    } else if (inStr && c === strChar) {
      inStr = false;
    } else if (!inStr && c === ':') {
      // Colon deve ser seguido de espaço ou fim de linha
      if (i + 1 >= str.length || str[i + 1] === ' ' || str[i + 1] === '\t') {
        return i;
      }
    }
  }
  return -1;
}

/** Parseia lista inline: [a, b, c] */
function parseInlineList(str) {
  const inner = str.replace(/^\[/, '').replace(/\]$/, '').trim();
  if (!inner) return [];
  return inner.split(',').map((s) => parseScalar(s.trim()));
}

/** Parseia map inline: {key: val, key2: val2} */
function parseInlineMap(str) {
  const inner = str.replace(/^\{/, '').replace(/\}$/, '').trim();
  if (!inner) return {};
  const result = {};
  for (const pair of inner.split(',')) {
    const idx = pair.indexOf(':');
    if (idx !== -1) {
      const k = pair.slice(0, idx).trim();
      const v = parseScalar(pair.slice(idx + 1).trim());
      result[k] = v;
    }
  }
  return result;
}

/** Converte string YAML para valor JS */
function parseScalar(str) {
  if (str === 'true') return true;
  if (str === 'false') return false;
  if (str === 'null' || str === '~' || str === '') return null;
  if (/^-?\d+$/.test(str)) return parseInt(str, 10);
  if (/^-?\d+\.\d+$/.test(str)) return parseFloat(str);
  // Remove aspas
  if ((str.startsWith('"') && str.endsWith('"')) ||
      (str.startsWith("'") && str.endsWith("'"))) {
    return str.slice(1, -1);
  }
  // Remove comentário inline
  const commentIdx = str.indexOf(' #');
  if (commentIdx !== -1) return str.slice(0, commentIdx).trim();
  return str;
}

// ─── dumpYaml ───────────────────────────────────────────────────────────────

/**
 * Serializa um valor JS para string YAML.
 * @param {any} data
 * @param {number} [indent]
 * @returns {string}
 */
export function dumpYaml(data, indent = 0) {
  const pad = ' '.repeat(indent);

  if (data === null || data === undefined) return 'null\n';
  if (typeof data === 'boolean') return `${data}\n`;
  if (typeof data === 'number') return `${data}\n`;
  if (typeof data === 'string') {
    if (data.includes('\n') || data.includes(': ') || data.includes('#')) {
      return `"${data.replace(/"/g, '\\"')}"\n`;
    }
    return `${data}\n`;
  }

  if (Array.isArray(data)) {
    if (data.length === 0) return '[]\n';
    return data.map((item) => {
      const val = dumpYaml(item, indent + 2).trimEnd();
      return `${pad}- ${val}\n`;
    }).join('');
  }

  if (typeof data === 'object') {
    const keys = Object.keys(data);
    if (keys.length === 0) return '{}\n';
    return keys.map((key) => {
      const val = data[key];
      if (val !== null && typeof val === 'object' && !Array.isArray(val) && Object.keys(val).length > 0) {
        return `${pad}${key}:\n${dumpYaml(val, indent + 2)}`;
      }
      if (Array.isArray(val) && val.length > 0) {
        return `${pad}${key}:\n${dumpYaml(val, indent + 2)}`;
      }
      return `${pad}${key}: ${dumpYaml(val, 0).trimEnd()}\n`;
    }).join('');
  }

  return `${String(data)}\n`;
}
