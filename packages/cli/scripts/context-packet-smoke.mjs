/**
 * context-packet-smoke.mjs — smoke vivo do ContextPacket (gate CTX-003/004/005/016).
 *
 * Roda o módulo ponta-a-ponta FORA do harness de teste. É um arquivo (não um
 * `node -e "..."`) de propósito: comandos `node -e` com aspas aninhadas quebram
 * sob `cmd.exe /d /s /c` no Windows (o spawner do `check gates`). Gate portável.
 */

import {
  makeItem,
  makeSection,
  makeContextPacket,
  makeVerdict,
  isComplete,
  SOURCE_KIND,
  COMPLETENESS,
  PROVENANCE,
} from '../src/lib/context/packet.mjs';

const item = makeItem({ value: 'x', source: { kind: SOURCE_KIND.JOURNAL_ENTRY, actorRole: 'implementor' } });
const sec = makeSection({ name: 'journal', items: [item], completeness: COMPLETENESS.BEST_EFFORT });
const pkt = makeContextPacket({
  ref: 'owner/repo#47',
  sections: [sec],
  verdicts: [makeVerdict({ verdict: 'needs_fixes', cycle: 1 })],
});

const ok =
  item.provenance === PROVENANCE.AGENT_ASSERTION && // CTX-003: diário assinado por ator
  item.verified === false && //                        CTX-003: afirmação-de-agente não-verificada
  pkt.sections[0].completeness === COMPLETENESS.BEST_EFFORT && // CTX-004: completude carregada
  Boolean(pkt.generatedAt) && //                       CTX-005: carimbo de frescor
  pkt.verdicts[0].verdict === 'needs_fixes' && //      CTX-016: verdict legível por máquina
  isComplete(pkt) === false; //                        CTX-004: meio-vazio não é completo

if (!ok) {
  console.error('packet smoke FALHOU', { item, packet: pkt });
  process.exit(1);
}
console.log('packet smoke OK — proveniencia/completude/frescor/verdict');
