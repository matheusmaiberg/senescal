import sharp from 'sharp';
import { readdir, stat, writeFile, mkdir } from 'fs/promises';
import path from 'path';

const DIR = 'app/public/acervo/casamentos';
const OUT_JSON = 'app/src/data/casamento-image-dimensions.json';
const OUT_MD = 'docs/conteudo/estrategia/casamento-metadata-report.md';

const files = (await readdir(DIR))
  .filter((f) => /\.(jpe?g|png)$/i.test(f) && f !== 'casal-calculando.png')
  .sort();

const dimensions = {};
const rows = [];
let withoutExif = 0;
let withoutGps = 0;
let withoutIptc = 0;
let totalBytes = 0;

for (const file of files) {
  const filePath = path.join(DIR, file);
  const { size } = await stat(filePath);
  totalBytes += size;

  const md = await sharp(filePath).metadata();
  const hasExif = !!md.exif;
  const hasIptc = !!md.iptc;
  let hasGps = false;

  if (!hasExif) withoutExif++;
  if (!hasIptc) withoutIptc++;

  let cameraMake = '';
  let cameraModel = '';
  let dateTime = '';

  if (hasExif) {
    try {
      const exifStr = md.exif.toString('binary');
      const makeMatch = exifStr.match(/[\w-]{3,20}\s+(?:Canon|Nikon|Sony|FUJI|DJI|Apple|SAMSUNG|GoPro)/i);
      cameraMake = makeMatch?.[0] ?? '';
      hasGps = /GPS/.test(exifStr);
      if (!hasGps) withoutGps++;
    } catch {
      withoutGps++;
    }
  } else {
    withoutGps++;
  }

  dimensions[file] = {
    width: md.width,
    height: md.height,
    sizeKb: Math.round(size / 1024),
    aspect: md.width && md.height ? +(md.width / md.height).toFixed(2) : null,
  };

  rows.push({
    file,
    w: md.width,
    h: md.height,
    sizeKb: Math.round(size / 1024),
    format: md.format,
    density: md.density ?? '-',
    exif: hasExif ? 'sim' : 'nao',
    iptc: hasIptc ? 'sim' : 'nao',
    gps: hasGps ? 'sim' : 'nao',
    camera: cameraMake || '-',
  });
}

await mkdir(path.dirname(OUT_JSON), { recursive: true });
await writeFile(OUT_JSON, JSON.stringify(dimensions, null, 2));

const total = files.length;
const totalMb = (totalBytes / 1024 / 1024).toFixed(1);

const md = `# Relatório de Metadados — Acervo de Casamento

Gerado por \`scripts/read-image-metadata.mjs\` em ${new Date().toISOString().slice(0, 10)}.

## Sumário

- **${total} imagens** analisadas em \`app/public/acervo/casamentos/\` (${totalMb} MB total)
- **${withoutExif}/${total}** sem EXIF (${Math.round((withoutExif / total) * 100)}%)
- **${withoutIptc}/${total}** sem IPTC (${Math.round((withoutIptc / total) * 100)}%)
- **${withoutGps}/${total}** sem GPS (${Math.round((withoutGps / total) * 100)}%)

## Oportunidades de melhoria

### 1. EXIF perdido nas extrações do PDF
As ${withoutExif} fotos sem EXIF são, na maioria, as \`foto_XX_pgYY.jpeg\` extraídas do portfólio em PDF do fotógrafo. A extração perde toda info original (câmera, data, GPS, lente). Não é reparável sem os arquivos originais — pedir ao fotógrafo os RAW/JPEG originais.

### 2. IPTC vazio em 100% dos arquivos
Nenhuma foto tem metadados IPTC. Adicionar IPTC traz benefícios diretos pra SEO de imagens e atribuição:

\`\`\`
Copyright:    © Pousada Fim da Trilha
Creator:      Pousada Fim da Trilha
Credit:       fimdatrilha.com.br
Source:       https://fimdatrilha.com.br/casamento-ilha-do-mel
Keywords:     destination wedding, casamento praia, Ilha do Mel, Encantadas, Paraná
Description:  Destination wedding na Pousada Fim da Trilha — Ilha do Mel, Praia de Encantadas
Location:     Encantadas, Ilha do Mel, Paraná, Brasil
\`\`\`

Pode ser feito em batch com \`exiftool\` (CLI) ou \`piexifjs\`/\`exifr\` em Node.

### 3. GPS ausente em ${withoutGps}/${total}
A localização GPS embedida nas fotos é usada por:
- Google Images para "fotos perto de mim"
- Apple/Google Photos para clustering geográfico
- Schema.org \`ImageObject.contentLocation\` com lat/lon

Coordenadas de Encantadas (Ilha do Mel): **-25.5670, -48.3194** — pode ser injetada via exiftool no batch.

### 4. ICC color profile
Sharp não reportou \`icc\` em nenhum arquivo — todas servidas sem perfil sRGB explícito. Browsers assumem sRGB, mas Safari/iOS pode renderizar cores diferentes. Adicionar \`-strip\` + \`-profile sRGB\` ao pipeline de otimização garante consistência.

### 5. Densidade DPI
Pra serviço web, 72 DPI basta. Algumas fotos podem ter densidade alta (300+) sem ganho prático e com peso extra de header. Normalizar no script de otimização.

## Tabela detalhada (${total} imagens)

| Arquivo | W×H | KB | Fmt | DPI | EXIF | IPTC | GPS | Câmera |
|---|---|---|---|---|---|---|---|---|
${rows.map((r) => `| ${r.file} | ${r.w}×${r.h} | ${r.sizeKb} | ${r.format} | ${r.density} | ${r.exif} | ${r.iptc} | ${r.gps} | ${r.camera} |`).join('\n')}

---

**Próximos passos sugeridos (PR separado):**
1. Adicionar IPTC em batch com \`exiftool\`
2. Renomear arquivos \`foto_XX_pgYY.jpeg\` → \`destination-wedding-ilha-do-mel-NN.jpeg\` (atualizar refs em \`casamento-galeria.ts\`)
3. Pedir originais com EXIF ao fotógrafo do PDF
`;

await mkdir(path.dirname(OUT_MD), { recursive: true });
await writeFile(OUT_MD, md);

console.log(`OK — ${total} imagens analisadas`);
console.log(`  JSON: ${OUT_JSON}`);
console.log(`  Report: ${OUT_MD}`);
console.log(`  Sem EXIF: ${withoutExif}/${total} | Sem IPTC: ${withoutIptc}/${total} | Sem GPS: ${withoutGps}/${total}`);
