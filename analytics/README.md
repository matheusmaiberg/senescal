# Scripts de Analytics Local

Coleta automática de dados via APIs do Google (GA4 + Search Console) e salva em JSON local para análise.

## Setup (one-time)

### 1. Criar Service Account no Google Cloud

1. Acesse [Google Cloud Console](https://console.cloud.google.com/)
2. Crie um projeto (ou use o existente)
3. Ative as APIs:
   - **Google Analytics Data API**
   - **Google Search Console API**
4. Vá em **IAM & Admin → Service Accounts**
5. Crie uma service account com papel **Viewer** (ou mais restrito)
6. Baixe a chave JSON

### 2. Autorizar a Service Account

- **GA4**: Admin do GA4 → Property Access Management → adicione o email da service account com papel **Viewer**
- **GSC**: Configurações do site → Usuários e permissões → adicione o email da service account com papel **Proprietário** ou **Leitor completo**

### 3. Colocar a chave no projeto

```bash
# Copie a chave JSON baixada para:
app/data/analytics/service-account.json
```

Este arquivo **nunca deve ser commitado** (já está no `.gitignore`).

### 4. Configurar variáveis de ambiente (opcional)

Crie um arquivo `.env` na raiz de `app/` ou defina as variáveis no shell:

```env
# GA4 — ID da propriedade (só os números, sem "properties/")
ANALYTICS_GA4_PROPERTY_ID=123456789

# GSC — URL do site
ANALYTICS_GSC_SITE_URL=sc-domain:vemprailhadomel.com.br
# ou: ANALYTICS_GSC_SITE_URL=https://vemprailhadomel.com.br/

# Período (padrão: mês anterior até hoje)
ANALYTICS_START_DATE=2026-04-01
ANALYTICS_END_DATE=2026-04-30
```

## Uso

```bash
# GA4 — último mês
node scripts/analytics/fetch-ga4.mjs

# GA4 — período específico
node scripts/analytics/fetch-ga4.mjs 2026-01-01 2026-01-31

# GSC — último mês
node scripts/analytics/fetch-gsc.mjs

# GSC — período específico
node scripts/analytics/fetch-gsc.mjs 2026-01-01 2026-01-31
```

## Saída

Os arquivos JSON são salvos em `app/data/analytics/`:

```
app/data/analytics/
├── ga4-2026-04-01_2026-04-30.json
├── gsc-2026-04-01_2026-04-30.json
└── service-account.json   ← (não commitar)
```

## Relatórios coletados

### GA4
- `visao-geral-diaria` — sessões, usuários, pageviews, bounce rate
- `paginas-populares` — pageviews por URL
- `fontes-trafego` — origem do tráfego
- `dispositivos` — mobile/desktop/tablet
- `eventos` — contagem de eventos customizados
- `eventos-por-provider` — WhatsApp clicks por parceiro
- `geolocalizacao` — país/estado/cidade
- `conversoes` — eventos de conversão

### GSC
- `performance-por-consulta` — queries, cliques, impressões, CTR, posição
- `performance-por-pagina` — mesmas métricas por URL
- `performance-por-pais` — por país
- `performance-por-dispositivo` — por tipo de dispositivo
- `performance-por-data` — série temporal diária
- `sitemaps` — status dos sitemaps enviados

## Análise com a IA

Após rodar os scripts, peça à IA:

> "Analise os dados de analytics do último mês"

A IA irá ler os JSONs em `app/data/analytics/` e gerar insights sobre:
- Tendências de tráfego
- Páginas com maior potencial de conversão
- Oportunidades de SEO (queries com alta impressão e baixo CTR)
- Performance de parceiros (clicks no WhatsApp)
- Problemas técnicos (páginas com queda de indexação)
