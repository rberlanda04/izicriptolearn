require('dotenv').config();
const { db, FieldValue } = require('./firestore');
const { hashPassword } = require('./auth');
const { courses } = require('./seedData');
const { mergeCourseWithSeed } = require('./seedMerge');

// Cursos mais avançados ficam atrás do plano Pro, para demonstrar o paywall de verdade.
const PRO_COURSE_IDS = new Set(['defi-na-pratica', 'stablecoins-e-risco', 'trading-e-gestao-de-risco']);

// Seed NÃO-DESTRUTIVO (ver seedMerge.js para a política completa):
//  - curso novo → criado integral;
//  - curso existente → mescla: adiciona o que falta do seed (em bump de versão),
//    atualiza conteúdo do seed só onde o admin não editou, e NUNCA apaga nada
//    (módulos/aulas do admin, progresso de usuários e toggles de isPro sobrevivem
//    a todo restart — era exatamente isso que o seed antigo quebrava).
// Metadados de controle (versão + hashes) ficam em `courses_meta/{courseId}` para
// não vazar campo interno nas respostas públicas da API de cursos.
async function seed() {
  const batch = db.batch();
  let writes = 0;

  const snaps = await Promise.all(
    courses.map((course) => Promise.all([
      db.collection('courses').doc(course.id).get(),
      db.collection('courses_meta').doc(course.id).get(),
    ]))
  );

  for (const [ci, course] of courses.entries()) {
    const [courseSnap, metaSnap] = snaps[ci];
    const existing = courseSnap.exists ? { id: courseSnap.id, ...courseSnap.data() } : null;
    const meta = metaSnap.exists ? metaSnap.data() : null;

    const { doc, hashes, seedVersion, changed, created, notes } = mergeCourseWithSeed(
      existing, course, ci, PRO_COURSE_IDS.has(course.id), meta
    );

    if (changed || created) {
      // Escreve o doc mesclado (que já preserva campos extras do admin) —
      // `isPro` inicial vem do seed; depois o painel admin é o dono (regra 5).
      const { id: _dropId, ...docToWrite } = doc;
      batch.set(db.collection('courses').doc(course.id), {
        ...docToWrite,
        isPro: created ? doc.isPro : (existing.isPro ?? doc.isPro),
      }, { merge: false });
      writes++;
    }
    // Meta de controle: só persiste quando estreou ou mudou (boots do dia a dia
    // com tudo intacto não geram escrita nenhuma nos cursos).
    const metaChanged = created || !meta || seedVersion !== meta.seedVersion
      || JSON.stringify(hashes) !== JSON.stringify(meta.hashes || {});
    if (metaChanged) {
      batch.set(db.collection('courses_meta').doc(course.id), { seedVersion, hashes }, { merge: true });
      writes++;
    }

    const tag = created ? 'criado' : (changed ? 'mesclado' : 'intacto');
    console.log(`[SEED] ${course.id}: ${tag}${notes.length ? ` (${notes.join('; ')})` : ''}`);
  }
  await batch.commit();
  console.log(`Seed aplicado: ${courses.length} cursos no Firestore (${writes} escritas).`);

  // Senha do admin de seed: SEMPRE via variável de ambiente, nunca hardcoded no
  // código-fonte (este arquivo é público no repositório). Sem ADMIN_SEED_PASSWORD
  // definida, usa um valor de desenvolvimento óbvio e avisa bem alto sobre isso —
  // nunca faça deploy em produção sem definir a variável com uma senha própria.
  const adminEmail = process.env.ADMIN_SEED_EMAIL || 'admin@izicripto.dev';
  const adminPassword = process.env.ADMIN_SEED_PASSWORD;
  const usingFallback = !adminPassword;
  const finalPassword = adminPassword || 'dev-only-troque-isso';

  const existingSnap = await db.collection('users').where('email', '==', adminEmail).limit(1).get();
  if (existingSnap.empty) {
    await db.collection('users').add({
      email: adminEmail,
      passwordHash: await hashPassword(finalPassword),
      name: 'Admin iziCripto',
      role: 'admin',
      plan: 'pro',
      createdAt: FieldValue.serverTimestamp(),
    });
    if (usingFallback) {
      console.warn(`\n⚠ ADMIN_SEED_PASSWORD não definida — usuário admin criado com senha de DESENVOLVIMENTO ('${finalPassword}').`);
      console.warn(`  Defina ADMIN_SEED_PASSWORD no .env antes de rodar isso contra um banco de produção.\n`);
    } else {
      console.log(`Usuário admin criado: ${adminEmail}`);
    }
  } else {
    console.log('Usuário admin já existia, mantido.');
  }
}

if (require.main === module) {
  seed()
    .then(() => process.exit(0))
    .catch((e) => { console.error(e); process.exit(1); });
}

module.exports = { seed, PRO_COURSE_IDS };
