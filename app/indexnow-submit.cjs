const fs = require('fs');
const path = require('path');
const https = require('https');

const BASE_URL = 'https://vemprailhadomel.com.br';
const KEY = '1d25561e5279405e92ebe33b59b484a0';
const KEY_LOCATION = `${BASE_URL}/${KEY}.txt`;
const INDEXNOW_API = 'api.indexnow.org';
const LANGS = ['es', 'en', 'de', 'fr'];

const categoryFiles = {
  praia: 'praias',
  trilha: 'trilhas',
  atracao: 'atracoes',
  passeio: 'passeios',
  pousada: 'pousadas',
  restaurante: 'restaurantes',
  morro: 'morros',
  vila: 'vilas',
  ilha: 'ilhas',
  trapiche: 'trapiches',
};

function loadJson(name) {
  const filePath = path.resolve(__dirname, `../src/data/${name}.json`);
  return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
}

function getBlogSlugs() {
  const blogDir = path.resolve(__dirname, '../src/content/blog/pt');
  if (!fs.existsSync(blogDir)) return [];
  return fs
    .readdirSync(blogDir)
    .filter(f => f.endsWith('.mdx'))
    .map(f => {
      const slug = f.replace(/\.mdx$/, '');
      const content = fs.readFileSync(path.join(blogDir, f), 'utf-8');
      const statusMatch = content.match(/status\s*:\s*['"']?(\w+)['"']?/);
      const status = statusMatch ? statusMatch[1] : 'published';
      return { slug, status };
    })
    .filter(item => item.status !== 'draft')
    .map(item => item.slug);
}

function generateAllUrls() {
  const routes = ['/', '/guia-completo', '/experiencias', '/o-que-fazer', '/como-chegar', '/blog'];

  for (const [cat, file] of Object.entries(categoryFiles)) {
    routes.push(`/${cat}`);
    const items = loadJson(file);
    for (const item of items) {
      if (item.status === 'published' && item.handle) {
        routes.push(`/${cat}/${item.handle}`);
      }
    }
  }

  for (const slug of getBlogSlugs()) {
    routes.push(`/blog/${slug}`);
  }

  const uniqueRoutes = [...new Set(routes)];
  const urls = [];

  for (const route of uniqueRoutes) {
    urls.push(`${BASE_URL}${route}`);
    for (const lang of LANGS) {
      urls.push(`${BASE_URL}/${lang}${route}`);
    }
  }

  return [...new Set(urls)];
}

function submitToIndexNow(urlList) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify({
      host: 'vemprailhadomel.com.br',
      key: KEY,
      keyLocation: KEY_LOCATION,
      urlList,
    });

    const options = {
      hostname: INDEXNOW_API,
      path: '/IndexNow',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(payload),
      },
    };

    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => {
        resolve({ status: res.statusCode, body: data });
      });
    });

    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

async function main() {
  console.log('🔍 Gerando lista de URLs...');
  const urls = generateAllUrls();
  console.log(`📄 Total de URLs: ${urls.length}`);

  // IndexNow suporta até 10.000 URLs por request
  const batchSize = 10000;
  const batches = [];
  for (let i = 0; i < urls.length; i += batchSize) {
    batches.push(urls.slice(i, i + batchSize));
  }

  console.log(`📦 Enviando em ${batches.length} lote(s)...\n`);

  for (let i = 0; i < batches.length; i++) {
    const batch = batches[i];
    console.log(`  → Lote ${i + 1}/${batches.length} (${batch.length} URLs)...`);

    try {
      const result = await submitToIndexNow(batch);
      console.log(`    Status: ${result.status}`);
      if (result.body) console.log(`    Resposta: ${result.body}`);

      if (result.status === 200) {
        console.log('    ✅ Enviado com sucesso!\n');
      } else if (result.status === 202) {
        console.log('    ⏳ Aceito — URLs serão processados em breve.\n');
      } else {
        console.log(`    ⚠️ Resposta inesperada (HTTP ${result.status})\n`);
      }
    } catch (err) {
      console.error(`    ❌ Erro: ${err.message}\n`);
      process.exit(1);
    }
  }

  console.log('🎉 Concluído! Verifique em: https://www.bing.com/webmasters');
}

main();
