// Gera as imagens de compartilhamento (og:image) em client/public/og/ a partir das capas.
//
// Por que não reusar a capa .webp direto: as capas são WebP, e boa parte dos previewers
// (WhatsApp, Facebook) só renderiza JPEG/PNG de forma confiável — apontar og:image para
// WebP costuma resultar em preview sem imagem nenhuma. 1200x630 é o formato que as redes
// recortam sem cortar nada.
//
// Uso: node scripts/generate-og-images.js  (roda no build, ver "prebuild" em client/package.json)
const fs = require('fs');
const path = require('path');
const sharp = require('../server/node_modules/sharp');
const { courses } = require('../server/src/seedData');

const COVERS_DIR = path.join(__dirname, '..', 'client', 'public', 'covers');
const OG_DIR = path.join(__dirname, '..', 'client', 'public', 'og');

async function main() {
  fs.mkdirSync(OG_DIR, { recursive: true });
  let feitas = 0;

  for (const course of courses) {
    const cover = path.join(COVERS_DIR, `${course.id}.webp`);
    if (!fs.existsSync(cover)) {
      console.log(`  (sem capa, pulando) ${course.id}`);
      continue;
    }
    await sharp(cover)
      .resize(1200, 630, { fit: 'cover' })
      .jpeg({ quality: 82, mozjpeg: true })
      .toFile(path.join(OG_DIR, `${course.id}.jpg`));
    feitas++;
  }

  // Imagem padrão das páginas que não são de curso (home, catálogo, preços…): usa a capa
  // de fundamentos, que é a porta de entrada da trilha.
  const base = path.join(COVERS_DIR, 'fundamentos-blockchain.webp');
  if (fs.existsSync(base)) {
    await sharp(base).resize(1200, 630, { fit: 'cover' }).jpeg({ quality: 82, mozjpeg: true })
      .toFile(path.join(OG_DIR, 'default.jpg'));
    feitas++;
  }

  console.log(`og:image gerado: ${feitas} arquivos em client/public/og/`);
}

main();
