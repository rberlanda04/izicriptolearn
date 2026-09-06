const crypto = require('crypto');

// Seed não-destrutivo dos cursos.
//
// Problema que isso resolve: o seed antigo fazia `batch.set(doc, seedData)` com o
// documento INTEIRO a cada boot — todo restart apagava edições feitas pelo painel
// admin (títulos/textos ajustados, módulos e aulas criados à mão) e orfanava o
// progresso de aulas criadas pelo admin. O comentário no server.js até prometia
// "upsert por id", mas o código fazia overwrite total.
//
// Política (documentada aqui porque é a fonte da verdade):
//  1. Curso inexistente → criado integral a partir do seed (único caso de escrita total).
//  2. Entidades do admin (ids que NÃO estão no seed) → nunca tocadas, nunca apagadas,
//     mantidas após as do seed, preservando a ordem relativa entre si.
//  3. Conteúdo de entidades do seed (título da aula, texto, etc.) → atualizado a partir
//     do seed SOMENTE se o admin não tiver editado (detectado por hash: comparamos o
//     conteúdo atual do banco com o hash do que o seed escreveu/viu por último).
//     Edição do admin sempre vence — o seed nunca reverte texto do admin.
//  4. Estrutura do seed (módulos/aulas novos no seedData) → adicionada aos cursos
//     existentes apenas quando SEED_VERSION aumenta (deploy proposital de conteúdo
//     novo). Boots do dia a dia com versão igual não escrevem nada nos cursos.
//  5. `isPro` inicial vem do seed; depois, o painel admin é a fonte da verdade
//     (o seed não reverte o toggle do admin).
//  6. Limitação conhecida: se o admin APAGAR um módulo/aula do seed pelo painel,
//     um bump de SEED_VERSION re-adiciona (o seed garante presença da base).
//     Para "aposentar" conteúdo base, prefira editar o texto a apagar o módulo.
//
// Metadados de controle (versão + hashes) ficam na coleção separada `courses_meta`
// (um doc por curso) para não vazar `seedMeta` nas respostas públicas da API de cursos.

const SEED_VERSION = 2;

function stableHash(obj) {
  return crypto.createHash('md5').update(JSON.stringify(obj)).digest('hex');
}

function courseSig(seedCourse) {
  return {
    title: seedCourse.title || '',
    summary: seedCourse.summary || '',
    level: seedCourse.level || 'iniciante',
    category: seedCourse.category || 'Geral',
  };
}

function moduleSig(seedModule) {
  return { title: seedModule.title || '' };
}

function lessonSig(seedLesson) {
  return {
    title: seedLesson.title || '',
    content: seedLesson.content || '',
    durationMin: Number(seedLesson.durationMin) || 0,
    diagramKey: seedLesson.diagramKey || null,
    quiz: seedLesson.quiz || null,
  };
}

function seedLessonDoc(seedLesson, order) {
  return { ...lessonSig(seedLesson), id: seedLesson.id, order };
}

function seedModuleDoc(seedModule, order) {
  return {
    id: seedModule.id,
    title: seedModule.title,
    order,
    lessons: (seedModule.lessons || []).map((l, li) => seedLessonDoc(l, li)),
  };
}

// Une módulos: os do seed na ordem do seed, depois os criados pelo admin
// (ids fora do seed) na ordem relativa que já tinham. Nunca remove nada.
function mergeModules(existingModules, seedModules) {
  const existingById = new Map((existingModules || []).map((m) => [m.id, m]));
  const seedIds = new Set(seedModules.map((m) => m.id));
  const merged = [];

  for (const [mi, seedMod] of seedModules.entries()) {
    const current = existingById.get(seedMod.id);
    if (!current) {
      merged.push({ doc: seedModuleDoc(seedMod, mi), added: true });
      continue;
    }
    const currentLessons = current.lessons || [];
    const byId = new Map(currentLessons.map((l) => [l.id, l]));
    const seedLessonIds = new Set((seedMod.lessons || []).map((l) => l.id));
    const lessons = [];
    for (const [li, seedLes] of (seedMod.lessons || []).entries()) {
      const cur = byId.get(seedLes.id);
      lessons.push(cur ? { ...cur, order: li } : { ...seedLessonDoc(seedLes, li), added: true });
    }
    // Aulas do admin: preservadas após as do seed, ordem relativa mantida.
    const adminLessons = currentLessons
      .filter((l) => !seedLessonIds.has(l.id))
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    adminLessons.forEach((l, i) => lessons.push({ ...l, order: seedMod.lessons.length + i }));
    merged.push({ doc: { ...current, title: current.title, order: mi, lessons }, kept: true, seedModule: seedMod, current });
  }

  // Módulos do admin: preservados após os do seed, ordem relativa mantida.
  const adminModules = (existingModules || [])
    .filter((m) => !seedIds.has(m.id))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  adminModules.forEach((m, i) => merged.push({ doc: { ...m, order: seedModules.length + i }, admin: true }));

  return merged;
}

// Mescla um curso existente com o seed. Retorna { doc, hashes, changed, notes }.
// `meta` = { seedVersion, hashes } lido de `courses_meta/{id}` (ou null na 1ª vez).
// Puro e síncrono — testável sem Firestore (ver __tests__/seedMerge.test.js).
function mergeCourseWithSeed(existing, seedCourse, courseIndex, isPro, meta) {
  const notes = [];
  const hashes = { ...(meta?.hashes || {}) };
  const seedVersion = meta?.seedVersion || 0;

  // 1. Curso novo: escrita total (único caso).
  if (!existing) {
    const doc = {
      title: seedCourse.title,
      summary: seedCourse.summary || '',
      level: seedCourse.level || 'iniciante',
      category: seedCourse.category || 'Geral',
      isPro: Boolean(isPro),
      order: courseIndex,
      modules: (seedCourse.modules || []).map((m, mi) => seedModuleDoc(m, mi)),
    };
    const h = { course: stableHash(courseSig(seedCourse)) };
    for (const m of seedCourse.modules || []) {
      h[`mod:${m.id}`] = stableHash(moduleSig(m));
      for (const l of m.lessons || []) h[`les:${l.id}`] = stableHash(lessonSig(l));
    }
    return { doc, hashes: h, seedVersion: SEED_VERSION, changed: true, created: true, notes };
  }

  // 2. Curso existente: começa do que está no banco (preserva tudo do admin).
  const merged = mergeModules(existing.modules, seedCourse.modules || []);
  const structuralBump = seedVersion < SEED_VERSION;
  const modules = [];
  let changed = false;

  for (const entry of merged) {
    if (entry.added) {
      // Módulo novo do seed só entra em bump de versão (regra 4).
      if (!structuralBump) continue;
      changed = true;
      notes.push(`módulo adicionado: ${entry.doc.id}`);
      for (const l of entry.doc.lessons) hashes[`les:${l.id}`] = stableHash(lessonSig(l));
      hashes[`mod:${entry.doc.id}`] = stableHash(moduleSig({ title: entry.doc.title }));
      modules.push(entry.doc);
      continue;
    }
    if (entry.admin) {
      modules.push(entry.doc);
      continue;
    }
    // Módulo do seed já presente: protege título + conteúdo das aulas por hash.
    const { seedModule, current } = entry;
    let modDoc = { ...entry.doc };
    const modKey = `mod:${seedModule.id}`;
    const currentModHash = stableHash(moduleSig({ title: current.title }));
    if (hashes[modKey] === undefined) {
      // Legado (sem meta): registra o estado atual como base, sem sobrescrever.
      hashes[modKey] = currentModHash;
    } else if (currentModHash !== hashes[modKey]) {
      notes.push(`módulo preservado (editado pelo admin): ${seedModule.id}`);
    } else if (current.title !== seedModule.title) {
      modDoc = { ...modDoc, title: seedModule.title };
      hashes[modKey] = stableHash(moduleSig(seedModule));
      changed = true;
      notes.push(`título do módulo atualizado pelo seed: ${seedModule.id}`);
    }

    const lessons = [];
    for (const les of modDoc.lessons) {
      if (les.added) {
        // Aula nova do seed só entra em bump de versão (regra 4).
        if (!structuralBump) continue;
        changed = true;
        notes.push(`aula adicionada: ${les.id}`);
        hashes[`les:${les.id}`] = stableHash(lessonSig(les));
        lessons.push(les);
        continue;
      }
      const seedLes = (seedModule.lessons || []).find((s) => s.id === les.id);
      if (!seedLes) {
        lessons.push(les); // aula do admin: intocável
        continue;
      }
      const lesKey = `les:${les.id}`;
      const currentHash = stableHash(lessonSig(les));
      if (hashes[lesKey] === undefined) {
        hashes[lesKey] = currentHash; // legado: registra base sem sobrescrever
        lessons.push(les);
      } else if (currentHash !== hashes[lesKey]) {
        notes.push(`aula preservada (editada pelo admin): ${les.id}`);
        lessons.push(les);
      } else {
        const fresh = seedLessonDoc(seedLes, les.order);
        if (stableHash(lessonSig(fresh)) !== currentHash) {
          changed = true;
          notes.push(`aula atualizada pelo seed: ${les.id}`);
          hashes[lesKey] = stableHash(lessonSig(fresh));
          lessons.push({ ...les, ...fresh });
        } else {
          lessons.push(les);
        }
      }
    }
    modules.push({ ...modDoc, lessons });
  }

  // 3. Topo do curso: protege título/resumo/nível/categoria por hash (regra 3).
  //    `isPro` e `order`: isPro o admin passa a ser dono (regra 5); order é
  //    determinística do seed e reaplicada sem risco.
  const doc = { ...existing, order: courseIndex, modules };
  const courseKey = 'course';
  const currentCourseHash = stableHash(courseSig(existing));
  if (hashes[courseKey] === undefined) {
    hashes[courseKey] = currentCourseHash;
  } else if (currentCourseHash !== hashes[courseKey]) {
    notes.push(`cabeçalho preservado (editado pelo admin): ${seedCourse.id}`);
  } else {
    const sig = courseSig(seedCourse);
    if (JSON.stringify(courseSig(doc)) !== JSON.stringify(sig)) {
      Object.assign(doc, sig);
      hashes[courseKey] = stableHash(sig);
      changed = true;
      notes.push(`cabeçalho atualizado pelo seed: ${seedCourse.id}`);
    }
  }

  if (!changed) {
    // Normaliza `order` sem marcar changed à toa? Não — order faz parte do doc;
    // se só order mudou, é mudança legítima e deve persistir.
    if (JSON.stringify(doc.modules) !== JSON.stringify(existing.modules) || doc.order !== existing.order) {
      changed = true;
    }
  }

  return { doc, hashes, seedVersion: Math.max(seedVersion, SEED_VERSION), changed, created: false, notes };
}

module.exports = {
  SEED_VERSION,
  stableHash,
  courseSig,
  moduleSig,
  lessonSig,
  mergeCourseWithSeed,
};
