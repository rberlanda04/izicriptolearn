// Testes do seed não-destrutivo — módulo puro, sem Firestore/rede.
// Roda com: npm test  (node --test, sem dependências novas)
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { SEED_VERSION, mergeCourseWithSeed } = require('../src/seedMerge');

function seedCourse() {
  return {
    id: 'curso-x',
    title: 'Curso X',
    summary: 'Resumo',
    level: 'iniciante',
    category: 'Cat',
    modules: [
      {
        id: 'mod-1',
        title: 'Módulo 1',
        lessons: [
          { id: 'les-1', title: 'Aula 1', content: 'texto 1', durationMin: 5 },
          { id: 'les-2', title: 'Aula 2', content: 'texto 2', durationMin: 7 },
        ],
      },
    ],
  };
}

function seedWithMeta() {
  const seed = seedCourse();
  const first = mergeCourseWithSeed(null, seed, 0, false, null);
  assert.equal(first.created, true);
  const meta = { seedVersion: first.seedVersion, hashes: first.hashes };
  return { seed, doc: first.doc, meta };
}

describe('seedMerge', () => {
  it('curso inexistente → criado integral com hashes', () => {
    const { doc, hashes, seedVersion, created } = mergeCourseWithSeed(null, seedCourse(), 3, true, null);
    assert.equal(created, true);
    assert.equal(doc.isPro, true);
    assert.equal(doc.order, 3);
    assert.equal(doc.modules[0].lessons.length, 2);
    assert.equal(seedVersion, SEED_VERSION);
    assert.ok(hashes['les:les-1']);
    assert.ok(hashes['mod:mod-1']);
    assert.ok(hashes.course);
  });

  it('doc idêntico ao seed + meta atual → nenhuma escrita', () => {
    const { seed, doc, meta } = seedWithMeta();
    const again = mergeCourseWithSeed(doc, seed, 0, false, meta);
    assert.equal(again.changed, false);
    assert.deepEqual(again.notes, []);
  });

  it('edição do admin no texto da aula é preservada; aula intocada recebe update do seed', () => {
    const { seed, doc, meta } = seedWithMeta();
    // Admin edita o título da les-1 direto no banco:
    doc.modules[0].lessons[0].title = 'Aula 1 (versão do professor)';
    // Seed lança texto novo na les-2 (intocada pelo admin):
    const newSeed = seedCourse();
    newSeed.modules[0].lessons[1].content = 'texto 2 revisado';

    const out = mergeCourseWithSeed(doc, newSeed, 0, false, meta);
    const lessons = out.doc.modules[0].lessons;
    assert.equal(lessons[0].title, 'Aula 1 (versão do professor)');
    assert.equal(lessons[1].content, 'texto 2 revisado');
    assert.ok(out.notes.some((n) => n.includes('les-1')));
  });

  it('módulo/aula do admin são preservados e ordenados após os do seed', () => {
    const { seed, doc, meta } = seedWithMeta();
    doc.modules.push({ id: 'mod-admin', title: 'Extra do admin', order: 9, lessons: [] });
    doc.modules[0].lessons.push({ id: 'les-admin', title: 'Aula extra', content: 'x', durationMin: 3, diagramKey: null, quiz: null, order: 9 });

    const out = mergeCourseWithSeed(doc, seed, 0, false, meta);
    assert.equal(out.doc.modules.length, 2);
    assert.equal(out.doc.modules[1].id, 'mod-admin');
    assert.equal(out.doc.modules[1].order, 1);
    const lessons = out.doc.modules[0].lessons;
    assert.equal(lessons[2].id, 'les-admin');
  });

  it('conteúdo novo do seed só entra em bump de versão', () => {
    const { seed, doc, meta } = seedWithMeta();
    const newSeed = seedCourse();
    newSeed.modules[0].lessons.push({ id: 'les-3', title: 'Nova', content: 'n', durationMin: 4 });

    // Mesma versão → aula nova NÃO entra:
    const same = mergeCourseWithSeed(doc, newSeed, 0, false, meta);
    assert.equal(same.doc.modules[0].lessons.length, 2);
    assert.ok(!same.doc.modules[0].lessons.some((l) => l.id === 'les-3'));

    // Versão antiga → aula nova entra:
    const bumped = mergeCourseWithSeed(doc, newSeed, 0, false, { ...meta, seedVersion: 0 });
    assert.ok(bumped.doc.modules[0].lessons.some((l) => l.id === 'les-3'));
    assert.ok(bumped.notes.some((n) => n.includes('les-3')));
  });

  it('isPro existente não é revertido pelo seed', () => {
    const { seed, doc, meta } = seedWithMeta(); // criado com isPro=false
    doc.isPro = true; // admin promoveu via painel
    const out = mergeCourseWithSeed(doc, seed, 0, true, meta); // seed diria true de qualquer forma
    assert.equal(out.doc.isPro, true);
    doc.isPro = false;
    const out2 = mergeCourseWithSeed(doc, seed, 0, true, meta);
    assert.equal(out2.doc.isPro, false);
  });

  it('módulo do seed apagado pelo admin ressuscita em bump (limitação documentada)', () => {
    const { seed, doc, meta } = seedWithMeta();
    doc.modules = []; // admin apagou tudo
    const out = mergeCourseWithSeed(doc, seed, 0, false, { ...meta, seedVersion: 0 });
    assert.equal(out.doc.modules.length, 1);
    assert.equal(out.doc.modules[0].id, 'mod-1');
  });
});
