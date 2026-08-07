/**
 * lib/platform.mjs — Detecção de plataforma e shell nativo.
 *
 * Funções utilitárias de ambiente (OS/shell), usadas pela geração de
 * workspaces e integração com IDE. Extraídas do antigo vscode-profiles.mjs
 * (providers foram removidos; estas funções são independentes de provider).
 */

import nodePath from 'node:path';
import os from 'node:os';
import { existsSync } from 'node:fs';

/**
 * Detecta a plataforma atual.
 * @returns {'windows' | 'darwin' | 'linux'}
 */
export function detectPlatform() {
  const platform = os.platform();
  if (platform === 'win32') return 'windows';
  if (platform === 'darwin') return 'darwin';
  return 'linux';
}

/**
 * Detecta o shell bash nativo da plataforma.
 * @returns {string} Caminho absoluto para o executável bash
 * @throws {Error} Se bash não for encontrado
 */
export function detectBashPath() {
  const platform = detectPlatform();

  if (platform === 'windows') {
    const programFiles = process.env['ProgramFiles'] || 'C:\\Program Files';
    const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const gitBashPaths = [
      nodePath.join(programFiles, 'Git', 'bin', 'bash.exe'),
      nodePath.join(programFilesX86, 'Git', 'bin', 'bash.exe'),
      nodePath.join(process.env.USERPROFILE || '', 'scoop', 'apps', 'git', 'current', 'bin', 'bash.exe'),
    ];

    for (const p of gitBashPaths) {
      if (existsSync(p)) return p;
    }

    throw new Error(
      'Git Bash nao encontrado. Instale via: https://git-scm.com/download/win ' +
      'ou ajuste o path em opts.bashPath'
    );
  }

  return '/bin/bash';
}
