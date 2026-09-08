// Escreve um HTML estático por rota pública em client/dist, com título, descrição,
// og:image e dados estruturados já preenchidos.
//
// O problema que isso resolve: o app é uma SPA renderizada no cliente, então o
// index.html servido é sempre o mesmo — os metadados por página só aparecem depois que o
// JavaScript roda (ver useSeo.js). O Google até executa JS, mas os previewers de link
// (WhatsApp, Telegram, Facebook, X) não executam. Sem isso, compartilhar o link de um
// curso mostrava o título genérico da home e o favicon como imagem.
//
// Como funciona no Firebase Hosting: arquivo estático tem precedência sobre o rewrite
// "**" -> /index.html. Escrevendo dist/cursos/<id>/index.html, quem pedir
// /cursos/<id> recebe esse HTML; qualquer rota não pré-renderizada continua caindo no
// index.html da SPA, como antes. O JS assume a página normalmente depois de carregar.
//
// Uso: node scripts/prerender.js  (roda depois do vite build, ver "build" em client/package.json)
const fs = require('fs');
const path = require('path');
const { courses } = require('../server/src/seedData');

const SITE_URL = process.env.SITE_URL || 'https://izicriptolearn.web.app';
const DIST = path.join(__dirname, '..', 'client', 'dist');
const SITE_NAME = 'iziCripto';

function contarAulas(course) {
  return (course.modules || []).reduce((s, m) => s + (m.lessons || []).length, 0);
}

const paginas = [
  {
    rota: '/cursos',
    titulo: 'Cursos de Cripto e Blockchain',
    descricao: `${courses.length} cursos conectados, do básico ao avançado, com progresso salvo e simulador de trade para praticar no caminho.`,
  },
  {
    rota: '/precos',
    titulo: 'Planos',
    descricao: 'Comece grátis, pra sempre. Avance para o Pro e desbloqueie os cursos avançados e o simulador de trade completo.',
  },
  {
    rota: '/glossario',
    titulo: 'Glossário de Cripto',
    descricao: 'Termos técnicos de blockchain e criptomoedas explicados em português simples.',
  },
  {
    rota: '/comunidade',
    titulo: 'Comunidade',
    descricao: 'A comunidade iziCripto conecta quem estuda cripto de verdade — níveis reais baseados em progresso, do Explorador ao Guardião.',
  },
  ...courses.map((c) => ({
    rota: `/cursos/${c.id}`,
    titulo: c.title,
    descricao: c.summary,
    imagem: `${SITE_URL}/og/${c.id}.jpg`,
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'Course',
      name: c.title,
      description: c.summary,
      url: `${SITE_URL}/cursos/${c.id}`,
      provider: { '@type': 'Organization', name: SITE_NAME, url: SITE_URL },
      ...(c.isPro
        ? { offers: { '@type': 'Offer', category: 'subscription', priceCurrency: 'BRL' } }
        : { isAccessibleForFree: true }),
      hasCourseInstance: {
        '@type': 'CourseInstance',
        courseMode: 'online',
        courseWorkload: `PT${contarAulas(c) * 10}M`,
      },
    },
  })),
];

function escapar(texto) {
  return String(texto).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// Troca o conteúdo das tags que o index.html já traz, em vez de acrescentar duplicatas —
// duas tags og:title na mesma página deixam o previewer escolher, e ele escolhe a primeira.
function aplicarMeta(html, { titulo, descricao, url, imagem }) {
  const tituloCompleto = `${titulo} · ${SITE_NAME}`;
  return html
    .replace(/<title>[^<]*<\/title>/, `<title>${escapar(tituloCompleto)}</title>`)
    .replace(/(<meta name="description" content=")[^"]*(")/, `$1${escapar(descricao)}$2`)
    .replace(/(<link rel="canonical" href=")[^"]*(")/, `$1${url}$2`)
    .replace(/(<meta property="og:title" content=")[^"]*(")/, `$1${escapar(tituloCompleto)}$2`)
    .replace(/(<meta property="og:description" content=")[^"]*(")/, `$1${escapar(descricao)}$2`)
    .replace(/(<meta property="og:url" content=")[^"]*(")/, `$1${url}$2`)
    .replace(/(<meta property="og:image" content=")[^"]*(")/, `$1${imagem}$2`);
}

function main() {
  const template = path.join(DIST, 'index.html');
  if (!fs.existsSync(template)) {
    console.error('dist/index.html não encontrado — rode o vite build antes.');
    process.exit(1);
  }
  const base = fs.readFileSync(template, 'utf8');
  const imagemPadrao = `${SITE_URL}/og/default.jpg`;

  // A própria home: só corrige a og:image, que hoje aponta para um SVG (previewers não
  // renderizam SVG, então o link aparecia sem imagem).
  fs.writeFileSync(template, base.replace(/(<meta property="og:image" content=")[^"]*(")/, `$1${imagemPadrao}$2`));

  for (const p of paginas) {
    const url = `${SITE_URL}${p.rota}`;
    let html = aplicarMeta(base, {
      titulo: p.titulo,
      descricao: p.descricao,
      url,
      imagem: p.imagem || imagemPadrao,
    });

    if (p.jsonLd) {
      html = html.replace('</head>', `  <script type="application/ld+json">${JSON.stringify(p.jsonLd)}</script>\n  </head>`);
    }

    const destino = path.join(DIST, p.rota.replace(/^\//, ''), 'index.html');
    fs.mkdirSync(path.dirname(destino), { recursive: true });
    fs.writeFileSync(destino, html);
  }

  console.log(`pré-renderizadas ${paginas.length} rotas (+ home) em client/dist`);
}

main();
