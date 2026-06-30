/**
 * Prova do seed NÃO-destrutivo da VITRINE (room_types) — Risco R1 / R-B2.1..R-B2.3.
 *
 * Garante que, depois de o dono editar preço/capacidade pelo painel, rodar o seed
 * SEM `--force` PRESERVA o valor do dono (o seed só decide 'preserve' e nem toca no PB).
 * E que COM `--force` o seed reseta pros defaults do código (comportamento documentado).
 */
import { describe, it } from 'node:test'
import assert from 'node:assert'
import { decideSeedAction } from '../lib/seed-room-types-decision.mjs'

describe('seed-room-types — decisão não-destrutiva (R-B2)', () => {
  it('cria quando o registro não existe', () => {
    assert.strictEqual(decideSeedAction(false, false), 'create')
    assert.strictEqual(decideSeedAction(false, true), 'create')
  })

  it('preserva quando o registro existe e force=false', () => {
    assert.strictEqual(decideSeedAction(true, false), 'preserve')
  })

  it('reseta quando o registro existe e force=true', () => {
    assert.strictEqual(decideSeedAction(true, true), 'reset')
  })
})
