/**
 * lib/agent-versioning.mjs — Versão/revisão de um agent instalado (frontmatter).
 * Extraído de setup/run/claude.mjs para reuso em agent/check/release-notes.mjs.
 *
 * Chave atual: `senescal_version`. A chave legada `prismanage_version` (pré-rename)
 * continua lida como fallback — agents já instalados em máquinas de consumidores
 * podem ter sido carimbados com ela.
 */
export function frontmatterVersion(content) {
  // [ \t]* (não \s*): sob flag m, \s* cruzaria o newline de uma chave vazia e
  // capturaria a linha seguinte, matando o fallback para a chave legada.
  const version =
    content.match(/^senescal_version:[ \t]*(.+)$/m)?.[1]?.trim() ||
    content.match(/^prismanage_version:[ \t]*(.+)$/m)?.[1]?.trim();
  if (!version) return null;
  const rev = content.match(/^agent_revision:\s*(\d+)/m)?.[1];
  return { version, revision: rev ? Number(rev) : 1 };
}
