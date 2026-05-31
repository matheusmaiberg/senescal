/**
 * Helper: lê os 3 JSONs de feriados em `app/public/data/feriados/` e
 * gera array de `RoomSpecialPeriod` pra cada quarto.
 *
 * Usado pelo `seed-rooms-pocketbase.ts`.
 *
 * Estratégia:
 * - NACIONAL: sempre incluído
 * - ESTADUAL: filtra `uf === 'PR'`
 * - MUNICIPAL: filtra Paranaguá (Ilha do Mel pertence a Paranaguá)
 * - Cada feriado vira 1 specialPeriod single-day (start === end), priority 80
 * - Adiciona Réveillon + Carnaval explícitos (priority 100-110, ranges multi-dia)
 */

import { readFile } from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import type { Room, RoomSpecialPeriod } from '../app/src/data/rooms/types';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FERIADOS_DIR = path.join(__dirname, '..', 'app', 'public', 'data', 'feriados');

interface FeriadoRaw {
  data: string;     // "DD/MM/YYYY"
  nome: string;
  tipo: 'NACIONAL' | 'ESTADUAL' | 'MUNICIPAL' | 'FACULTATIVO';
  uf: string | null;
  codigo_ibge: number | null;
  descricao?: string;
}

interface FeriadoParsed {
  data: string;     // "YYYY-MM-DD"
  nome: string;
  tipo: 'NACIONAL' | 'ESTADUAL' | 'MUNICIPAL';
}

function parseDateBR(dateStr: string): string {
  const [d, m, y] = dateStr.split('/');
  return `${y}-${m}-${d}`;
}

function slugify(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

export async function loadFeriadosAplicaveis(): Promise<FeriadoParsed[]> {
  const [nacional, estadual, paranagua] = await Promise.all([
    readFile(path.join(FERIADOS_DIR, 'nacional.json'), 'utf-8').then((s) => JSON.parse(s) as FeriadoRaw[]),
    readFile(path.join(FERIADOS_DIR, 'estadual.json'), 'utf-8').then((s) => JSON.parse(s) as FeriadoRaw[]),
    readFile(path.join(FERIADOS_DIR, 'paranagua.json'), 'utf-8').then((s) => JSON.parse(s) as FeriadoRaw[]),
  ]);

  const nac: FeriadoParsed[] = nacional.map((f) => ({
    data: parseDateBR(f.data),
    nome: f.nome,
    tipo: 'NACIONAL',
  }));

  const est: FeriadoParsed[] = estadual
    .filter((f) => f.uf === 'PR')
    .map((f) => ({ data: parseDateBR(f.data), nome: f.nome, tipo: 'ESTADUAL' }));

  const mun: FeriadoParsed[] = paranagua.map((f) => ({
    data: parseDateBR(f.data),
    nome: f.nome,
    tipo: 'MUNICIPAL',
  }));

  const seen = new Set<string>();
  const all = [...nac, ...est, ...mun].filter((f) => {
    const key = `${f.data}|${f.nome}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  all.sort((a, b) => a.data.localeCompare(b.data));
  return all;
}

export function buildSpecialPeriodsForRoom(
  room: Room,
  feriados: FeriadoParsed[],
): RoomSpecialPeriod[] {
  const highAmount = room.pricing.rates.high.amount;
  const periods: RoomSpecialPeriod[] = [];

  for (const f of feriados) {
    const year = f.data.slice(0, 4);
    const isCarnaval = /carnaval/i.test(f.nome);
    const isReveillon = /ano novo|réveillon|reveillon/i.test(f.nome);
    if (isCarnaval || isReveillon) continue; // tratados separadamente abaixo

    periods.push({
      id: `feriado-${slugify(f.nome)}-${year}`,
      label: { 'pt-BR': f.nome },
      dateRange: { start: f.data, end: f.data },
      amount: highAmount,
      minimumStayNights: 3,
      priority: 80,
      visible: true,
      source: 'seed',
    });
  }

  // Eventos especiais com prioridade alta — multiplicadores sobre rates.high
  const reveillonAmount = Math.round(highAmount * 1.7);
  const carnavalAmount = Math.round(highAmount * 1.5);

  periods.push({
    id: 'reveillon-2026-2027',
    label: { 'pt-BR': 'Réveillon 2026/27', en: 'New Year 2026/27' },
    dateRange: { start: '2026-12-29', end: '2027-01-03' },
    amount: reveillonAmount,
    minimumStayNights: 5,
    priority: 110,
    visible: true,
    source: 'seed',
    marketingNote: { 'pt-BR': 'Inclui ceia de ano novo · Espumante na chegada · Mínimo 5 noites' },
  });

  periods.push({
    id: 'carnaval-2027',
    label: { 'pt-BR': 'Carnaval 2027', en: 'Carnival 2027' },
    dateRange: { start: '2027-02-12', end: '2027-02-17' },
    amount: carnavalAmount,
    minimumStayNights: 4,
    priority: 100,
    visible: true,
    source: 'seed',
    marketingNote: { 'pt-BR': 'Pacote mínimo 4 noites · Barca lotada · Reserve com 6 meses' },
  });

  return periods;
}
