require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const http = require('http');
const { WebSocketServer } = require('ws');
const { db, FieldValue } = require('./firestore');
const { hashPassword, verifyPassword, signToken, verifyToken, authenticate, optionalAuthenticate, requireAdmin, resetTokenStatus } = require('./auth');
const { isBillingConfigured, isAnnualConfigured, createCheckoutSession, constructWebhookEvent } = require('./billing');
const { PIX_PRICES_CENTS, isAbacateConfigured, normalizePeriod, proPeriodDays, createPixCharge, checkPixCharge, simulatePixPayment } = require('./abacatepay');
const { TIMEFRAMES, TIMEFRAME_KEYS, defaultLimitFor } = require('./simulator/timeframes');
const { SimulatorSessionManager } = require('./simulator/sessionManager');
const { defaultSimulatorConfig } = require('./simulator/config');
const { runBacktest } = require('./simulator/backtest');

const app = express();

// Proteção de cabeçalhos HTTP via Helmet
app.use(helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    contentSecurityPolicy: false, // Desabilitado no backend para permitir flexibilidade com SPA e conexões WebSocket
}));

// CORS flexível
app.use(cors());

// Rate Limiters para proteção contra DoS, Brute-force e abuso de IA/Backtest
const generalLimiter = rateLimit({
    windowMs: 1 * 60 * 1000,
    max: 400,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Muitas requisições. Aguarde um momento antes de tentar novamente.' },
});

const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Muitas tentativas de autenticação. Tente novamente em 15 minutos.' },
});

const aiLimiter = rateLimit({
    windowMs: 1 * 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Limite de consultas à IA atingido. Aguarde um minuto.' },
});

const backtestLimiter = rateLimit({
    windowMs: 5 * 60 * 1000,
    max: 15,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Limite de execuções de backtest atingido. Tente novamente em alguns minutos.' },
});

app.use('/api', generalLimiter);

// Simulador de trade educacional: cada conta logada tem sua própria carteira simulada
// (saldo, posições, histórico, reset), criada sob demanda no primeiro acesso — ver
// sessionManager.js. Os dados de mercado (OKX) e o analista de IA continuam
// compartilhados entre todas as sessões, só a contabilidade de cada usuário é isolada.
const simulatorSessions = new SimulatorSessionManager({ ...defaultSimulatorConfig });

// Envolve toda rota async: sem isso, um erro (ex: Firestore rejeitando uma escrita) vira uma
// promise rejeitada sem handler e derruba o processo Node inteiro — uma única requisição
// mal formada tirava a API do ar para todo mundo. Com isso, o erro vai para o middleware
// de erro abaixo e vira uma resposta 500 comum, sem matar o servidor.
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// Webhook da Stripe precisa do corpo bruto (para verificar a assinatura) — por isso
// vem antes do express.json() global, que consumiria o corpo como JSON já parseado.
app.post('/api/billing/webhook', express.raw({ type: 'application/json' }), wrap(async (req, res) => {
    if (!isBillingConfigured()) return res.status(400).send('Billing não configurado.');
    let event;
    try {
        event = constructWebhookEvent(req.body, req.headers['stripe-signature']);
    } catch (err) {
        return res.status(400).send(`Webhook signature inválida: ${err.message}`);
    }

    if (event.type === 'checkout.session.completed') {
        const session = event.data.object;
        const userId = session.client_reference_id;
        if (userId) {
            // Guarda o customer para mapear eventos futuros (cancelamento, etc.).
            const patch = { plan: 'pro' };
            if (session.customer) patch.stripeCustomerId = session.customer;
            await db.collection('users').doc(userId).update(patch).catch(() => {});
        }
    }

    // Assinatura cancelada/encerrada no Stripe → rebaixa, EXCETO se houver um Pro
    // via Pix ainda válido (pagamento único com prazo próprio — independe do Stripe).
    if (event.type === 'customer.subscription.deleted') {
        const subscription = event.data.object;
        const customerId = typeof subscription.customer === 'string' ? subscription.customer : subscription.customer?.id;
        if (customerId) {
            const snap = await db.collection('users').where('stripeCustomerId', '==', customerId).limit(1).get().catch(() => null);
            if (snap && !snap.empty) {
                const ref = snap.docs[0].ref;
                const data = snap.docs[0].data();
                const pixValid = data.plan === 'pro' && data.proExpiresAt &&
                    (data.proExpiresAt.toDate ? data.proExpiresAt.toDate() : new Date(data.proExpiresAt)).getTime() > Date.now();
                if (!pixValid) await ref.update({ plan: 'free' }).catch(() => {});
            }
        }
    }

    // Falha de cobrança recorrente: só registra — o Stripe retenta sozinho e avisa
    // o cliente; rebaixar aqui puniria atraso temporário de cartão.
    if (event.type === 'invoice.payment_failed') {
        console.warn('[STRIPE] pagamento recorrente falhou:', event.data?.object?.id || '(sem id)');
    }
    res.json({ received: true });
}));

app.use(express.json({ limit: '2mb' }));

function publicUser(user) {
    return {
        id: user.id, email: user.email, name: user.name, role: user.role, plan: user.plan,
        proExpiresAt: user.proExpiresAt?.toDate ? user.proExpiresAt.toDate().toISOString() : (user.proExpiresAt || null),
    };
}

async function findUserByEmail(email) {
    const snap = await db.collection('users').where('email', '==', email).limit(1).get();
    if (snap.empty) return null;
    return { id: snap.docs[0].id, ...snap.docs[0].data() };
}

async function findUserById(id) {
    const doc = await db.collection('users').doc(id).get();
    if (!doc.exists) return null;
    return { id: doc.id, ...doc.data() };
}

async function listCourses() {
    const snap = await db.collection('courses').orderBy('order', 'asc').get();
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

// Cada curso é UM documento Firestore com módulos/aulas embutidos como array aninhado
// (ver seedFirestore.js) — sem isso ser um único doc, listar um curso completo exigiria
// várias consultas de subcoleção em vez de uma leitura só.
async function getFullCourse(id) {
    const doc = await db.collection('courses').doc(id).get();
    if (!doc.exists) return null;
    const modules = (doc.data().modules || []).slice().sort((a, b) => a.order - b.order).map((m) => ({
        ...m,
        lessons: (m.lessons || []).slice().sort((a, b) => a.order - b.order),
    }));
    return { id: doc.id, ...doc.data(), modules };
}

// Ter conta é o requisito mínimo pra ler qualquer aula, mesmo em curso gratuito — o
// catálogo continua público (título/resumo), só o conteúdo em si exige login. Cursos Pro
// seguem exigindo, além disso, plano pro (ou ser admin).
function isUnlocked(course, user) {
    if (!user) return false;
    if (!course.isPro) return true;
    return user.role === 'admin' || user.plan === 'pro';
}

// Plano com expiração (Pix = Pro por 30/365 dias, não assinatura recorrente):
// o JWT carrega o plano de quando o token foi emitido — após pagar Pix ou vencer
// o prazo, ele fica obsoleto. Por isso as rotas que decidem acesso resolvem o plano
// no BANCO aqui, e rebaixam para free quando `proExpiresAt` passou (write único).
// (Assinatura Stripe recorrente não tem expiração — segue vitalícia até cancelamento.)
function proExpired(user) {
    if (!user || user.plan !== 'pro' || !user.proExpiresAt) return false;
    const exp = user.proExpiresAt.toDate ? user.proExpiresAt.toDate() : new Date(user.proExpiresAt);
    return exp.getTime() <= Date.now();
}

async function withEffectivePlan(user) {
    if (user && proExpired(user)) {
        await db.collection('users').doc(user.id).update({ plan: 'free' }).catch(() => {});
        return { ...user, plan: 'free' };
    }
    return user;
}

// { role, plan } efetivos para decisão de acesso — prefere o banco ao JWT.
async function requestAccess(req) {
    if (!req.user) return { role: null, plan: 'free' };
    const user = await findUserById(req.user.sub).catch(() => null);
    if (!user) return { role: req.user.role, plan: 'free' };
    const fresh = await withEffectivePlan(user);
    return { role: fresh.role || req.user.role, plan: fresh.plan || 'free' };
}

// Portão Pro do simulador: núcleo (trade ao vivo, métricas, candles) é grátis;
// IA e backtest são o "simulador completo" do plano Pro. Responde 403 com
// `proRequired: true` para o frontend trocar a aba por upsell em vez de erro seco.
async function denyUnlessPro(req, res, feature) {
    const access = await requestAccess(req);
    if (access.plan === 'pro' || access.role === 'admin') return false;
    res.status(403).json({ error: `${feature} é um recurso do plano Pro.`, proRequired: true });
    return true;
}

// ---------- Auth ----------

// Cruzamento de dados: mapeia o objetivo respondido no cadastro pro curso que a jornada
// sugere primeiro (ver recommendedCourseIdFor, usado em /api/journey mais abaixo).
const GOAL_TO_COURSE = {
    fundamentos: 'fundamentos-blockchain',
    seguranca: 'carteiras-e-seguranca',
    defi: 'defi-na-pratica',
    trading: 'trading-e-gestao-de-risco',
};
function recommendedCourseIdFor(profile) {
    if (!profile) return null;
    // Quem nunca mexeu com cripto começa em fundamentos mesmo que o objetivo declarado seja
    // mais avançado — pular a base não ajuda ninguém a chegar lá de verdade.
    if (profile.experience === 'iniciante') return 'fundamentos-blockchain';
    return GOAL_TO_COURSE[profile.goal] || 'fundamentos-blockchain';
}

// Sistema de níveis da Comunidade iziCripto — real, baseado em aulas de fato concluídas
// (não em compra de plano nem em auto-declaração). Usado em /api/journey e na página
// /comunidade do cliente.
const COMMUNITY_LEVELS = [
    { id: 'explorador', label: 'Explorador', min: 0 },
    { id: 'nativo', label: 'Nativo', min: 10 },
    { id: 'guardiao', label: 'Guardião', min: 30 },
];
function communityLevelFor(totalCompleted) {
    let current = COMMUNITY_LEVELS[0];
    for (const level of COMMUNITY_LEVELS) {
        if (totalCompleted >= level.min) current = level;
    }
    const next = COMMUNITY_LEVELS.find((l) => l.min > current.min) || null;
    return {
        id: current.id,
        label: current.label,
        next: next ? { id: next.id, label: next.label, lessonsToGo: next.min - totalCompleted } : null,
    };
}

const VALID_EXPERIENCE = ['iniciante', 'intermediario', 'avancado'];
const VALID_GOAL = Object.keys(GOAL_TO_COURSE);

// Aceita só valores conhecidos do questionário — nunca grava o que vier solto no corpo da
// requisição direto no perfil do usuário.
function sanitizeProfile(profile) {
    if (!profile || typeof profile !== 'object') return null;
    const experience = VALID_EXPERIENCE.includes(profile.experience) ? profile.experience : null;
    const goal = VALID_GOAL.includes(profile.goal) ? profile.goal : null;
    return experience && goal ? { experience, goal } : null;
}

app.post('/api/auth/register', authLimiter, wrap(async (req, res) => {
    const { email, password, name, profile } = req.body || {};
    if (!email || !password || password.length < 6) {
        return res.status(400).json({ error: 'E-mail e senha (mín. 6 caracteres) são obrigatórios.' });
    }
    const existing = await findUserByEmail(email);
    if (existing) return res.status(409).json({ error: 'Já existe uma conta com este e-mail.' });

    const data = {
        email, passwordHash: await hashPassword(password), name: name || null,
        role: 'student', plan: 'free', profile: sanitizeProfile(profile), createdAt: FieldValue.serverTimestamp(),
    };
    const ref = await db.collection('users').add(data);
    const user = { id: ref.id, ...data };
    res.status(201).json({ token: signToken(user), user: publicUser(user) });
}));

app.post('/api/auth/login', authLimiter, wrap(async (req, res) => {
    const { email, password } = req.body || {};
    const user = email ? await findUserByEmail(email) : null;
    if (!user || !(await verifyPassword(password || '', user.passwordHash))) {
        return res.status(401).json({ error: 'E-mail ou senha incorretos.' });
    }
    const fresh = await withEffectivePlan(user);
    res.json({ token: signToken(fresh), user: publicUser(fresh) });
}));

// ---------- Recuperação de senha ----------
// Sem provedor de e-mail configurado (RESEND_API_KEY), o link vai para o log do
// servidor (dev local). Com Resend, envia de verdade. Resposta sempre 200 com
// { ok:true } — mesmo para e-mail inexistente — para não permitir enumeração
// de contas (saber quais e-mails têm cadastro).
app.post('/api/auth/forgot', authLimiter, wrap(async (req, res) => {
    const { email } = req.body || {};
    const user = email ? await findUserByEmail(email).catch(() => null) : null;
    if (user) {
        const crypto = require('crypto');
        const token = crypto.randomBytes(32).toString('hex');
        await db.collection('password_resets').doc(token).set({
            userId: user.id,
            expiresAt: new Date(Date.now() + 3600000), // 1h
            used: false,
            createdAt: FieldValue.serverTimestamp(),
        });
        const link = `${process.env.CLIENT_URL || 'http://localhost:5180'}/redefinir/${token}`;
        await sendPasswordResetEmail(user.email, link);
    }
    // `delivery` é um fato do servidor (existe provedor de e-mail?), não da conta —
    // dizer isso não revela se o e-mail digitado tem cadastro, então a proteção contra
    // enumeração continua de pé. Sem provedor, a tela precisa admitir que nada foi
    // enviado, em vez de prometer um e-mail que nunca vai chegar.
    res.json({
        ok: true,
        delivery: isEmailDeliveryConfigured() ? 'email' : 'none',
        // Só devolve um canal de suporte se ele de fato existir (SUPPORT_EMAIL) — mandar
        // o usuário escrever para um endereço inventado é o mesmo beco sem saída que a
        // mensagem de "link enviado" já era.
        supportEmail: process.env.SUPPORT_EMAIL || null,
    });
}));

function isEmailDeliveryConfigured() {
    return Boolean(process.env.RESEND_API_KEY);
}

async function sendPasswordResetEmail(to, link) {
    const apiKey = process.env.RESEND_API_KEY || '';
    if (!apiKey) {
        console.log(`[DEV] link de redefinição para ${to}: ${link}`);
        return;
    }
    // Sem PASSWORD_RESET_FROM definido, usa o remetente de teste do Resend — que só
    // entrega para o e-mail dono da conta Resend. Um domínio próprio verificado é o que
    // permite enviar para usuários de verdade.
    const from = process.env.PASSWORD_RESET_FROM || 'iziCripto <onboarding@resend.dev>';
    const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
            from,
            to,
            subject: 'Redefina sua senha — iziCripto',
            html: `<p>Você pediu para redefinir sua senha na iziCripto.</p><p><a href="${link}">Clique aqui para criar uma nova senha</a> (vale por 1 hora).</p><p>Se não foi você, ignore este e-mail.</p>`,
        }),
    });
    if (!res.ok) console.error('[EMAIL] Resend falhou:', await res.text().catch(() => res.status));
}

app.post('/api/auth/reset', authLimiter, wrap(async (req, res) => {
    const { token, password } = req.body || {};
    if (!token || !password || password.length < 6) {
        return res.status(400).json({ error: 'Token e senha (mín. 6 caracteres) são obrigatórios.' });
    }
    const ref = db.collection('password_resets').doc(token);
    const snap = await ref.get();
    if (resetTokenStatus(snap.exists ? snap.data() : null, Date.now()) !== 'ok') {
        return res.status(400).json({ error: 'Link inválido ou expirado. Peça um novo em /esqueci.' });
    }
    const { userId } = snap.data();
    await db.collection('users').doc(userId).update({ passwordHash: await hashPassword(password) });
    await ref.update({ used: true }).catch(() => {});
    res.json({ ok: true });
}));

app.get('/api/auth/me', authenticate, wrap(async (req, res) => {
    const user = await findUserById(req.user.sub);
    if (!user) return res.status(404).json({ error: 'Usuário não encontrado.' });
    const fresh = await withEffectivePlan(user);
    res.json(publicUser(fresh));
}));

// Token renovado com plano/role atuais do banco — o frontend chama após confirmar
// um pagamento Pix (o JWT antigo ainda diria plan:free e o Pro não destravaria).
app.post('/api/auth/refresh-token', authenticate, wrap(async (req, res) => {
    const user = await findUserById(req.user.sub);
    if (!user) return res.status(404).json({ error: 'Usuário não encontrado.' });
    const fresh = await withEffectivePlan(user);
    res.json({ token: signToken(fresh), user: publicUser(fresh) });
}));

// ---------- Courses ----------

app.get('/api/courses', optionalAuthenticate, wrap(async (req, res) => {
    const courses = await listCourses();
    const access = await requestAccess(req);
    res.json(courses.map((c) => ({
        id: c.id, title: c.title, summary: c.summary, level: c.level, category: c.category,
        isPro: c.isPro, unlocked: isUnlocked(c, access),
        moduleCount: (c.modules || []).length,
        lessonCount: (c.modules || []).reduce((s, m) => s + (m.lessons || []).length, 0),
    })));
}));

app.get('/api/courses/:id', optionalAuthenticate, wrap(async (req, res) => {
    const course = await getFullCourse(req.params.id);
    if (!course) return res.status(404).json({ error: 'Curso não encontrado.' });

    const access = await requestAccess(req);
    const unlocked = isUnlocked(course, access);
    const payload = {
        ...course,
        unlocked,
        modules: course.modules.map((m) => ({
            ...m,
            lessons: m.lessons.map((l) => (unlocked ? l : { ...l, content: null, locked: true })),
        })),
    };
    res.json(payload);
}));

function slugify(title) {
    return title.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
}

function randomId(prefix) {
    return `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

app.post('/api/courses', authenticate, requireAdmin, wrap(async (req, res) => {
    const { title, summary, level, category, isPro } = req.body || {};
    if (!title?.trim()) return res.status(400).json({ error: 'Título é obrigatório.' });

    const base = slugify(title);
    let id = base, n = 2;
    while ((await db.collection('courses').doc(id).get()).exists) { id = `${base}-${n}`; n++; }

    const countSnap = await db.collection('courses').count().get();
    const data = {
        title: title.trim(), summary: summary || '', level: level || 'iniciante',
        category: category || 'Geral', isPro: Boolean(isPro), order: countSnap.data().count, modules: [],
    };
    await db.collection('courses').doc(id).set(data);
    res.status(201).json({ id, ...data });
}));

app.put('/api/courses/:id', authenticate, requireAdmin, wrap(async (req, res) => {
    const ref = db.collection('courses').doc(req.params.id);
    const doc = await ref.get();
    if (!doc.exists) return res.status(404).json({ error: 'Curso não encontrado.' });

    const { title, summary, level, category, isPro } = req.body || {};
    const data = {};
    if (title !== undefined) data.title = title;
    if (summary !== undefined) data.summary = summary;
    if (level !== undefined) data.level = level;
    if (category !== undefined) data.category = category;
    if (isPro !== undefined) data.isPro = Boolean(isPro);
    await ref.update(data);
    const updated = await ref.get();
    res.json({ id: updated.id, ...updated.data() });
}));

app.delete('/api/courses/:id', authenticate, requireAdmin, wrap(async (req, res) => {
    const ref = db.collection('courses').doc(req.params.id);
    if (!(await ref.get()).exists) return res.status(404).json({ error: 'Curso não encontrado.' });
    await ref.delete();
    res.status(204).end();
}));

// ---------- Modules ----------
// Módulos/aulas vivem como array aninhado dentro do próprio documento do curso (ver
// seedFirestore.js) — toda mutação segue o mesmo padrão ler-modificar-escrever o doc inteiro.

app.post('/api/courses/:id/modules', authenticate, requireAdmin, wrap(async (req, res) => {
    const { title } = req.body || {};
    if (!title?.trim()) return res.status(400).json({ error: 'Título do módulo é obrigatório.' });
    const ref = db.collection('courses').doc(req.params.id);
    const doc = await ref.get();
    if (!doc.exists) return res.status(404).json({ error: 'Curso não encontrado.' });

    const modules = doc.data().modules || [];
    const newModule = { id: randomId('mod'), title: title.trim(), order: modules.length, lessons: [] };
    await ref.update({ modules: [...modules, newModule] });
    res.status(201).json(await getFullCourse(req.params.id));
}));

app.put('/api/courses/:id/modules/:moduleId', authenticate, requireAdmin, wrap(async (req, res) => {
    const ref = db.collection('courses').doc(req.params.id);
    const doc = await ref.get();
    if (!doc.exists) return res.status(404).json({ error: 'Curso não encontrado.' });
    const modules = doc.data().modules || [];
    const idx = modules.findIndex((m) => m.id === req.params.moduleId);
    if (idx === -1) return res.status(404).json({ error: 'Módulo não encontrado.' });

    modules[idx] = { ...modules[idx], title: req.body?.title ?? modules[idx].title };
    await ref.update({ modules });
    res.json(await getFullCourse(req.params.id));
}));

app.delete('/api/courses/:id/modules/:moduleId', authenticate, requireAdmin, wrap(async (req, res) => {
    const ref = db.collection('courses').doc(req.params.id);
    const doc = await ref.get();
    if (!doc.exists) return res.status(404).json({ error: 'Curso não encontrado.' });
    const modules = doc.data().modules || [];
    const idx = modules.findIndex((m) => m.id === req.params.moduleId);
    if (idx === -1) return res.status(404).json({ error: 'Módulo não encontrado.' });

    modules.splice(idx, 1);
    await ref.update({ modules });
    res.json(await getFullCourse(req.params.id));
}));

// ---------- Lessons ----------

app.post('/api/courses/:id/modules/:moduleId/lessons', authenticate, requireAdmin, wrap(async (req, res) => {
    const { title, content, durationMin } = req.body || {};
    if (!title?.trim()) return res.status(400).json({ error: 'Título da aula é obrigatório.' });
    const ref = db.collection('courses').doc(req.params.id);
    const doc = await ref.get();
    if (!doc.exists) return res.status(404).json({ error: 'Curso não encontrado.' });
    const modules = doc.data().modules || [];
    const modIdx = modules.findIndex((m) => m.id === req.params.moduleId);
    if (modIdx === -1) return res.status(404).json({ error: 'Módulo não encontrado.' });

    const lessons = modules[modIdx].lessons || [];
    const newLesson = {
        id: randomId('les'), title: title.trim(), content: content || '',
        durationMin: Number(durationMin) || 5, order: lessons.length, diagramKey: null, quiz: null,
    };
    modules[modIdx] = { ...modules[modIdx], lessons: [...lessons, newLesson] };
    await ref.update({ modules });
    res.status(201).json(await getFullCourse(req.params.id));
}));

app.put('/api/courses/:id/modules/:moduleId/lessons/:lessonId', authenticate, requireAdmin, wrap(async (req, res) => {
    const ref = db.collection('courses').doc(req.params.id);
    const doc = await ref.get();
    if (!doc.exists) return res.status(404).json({ error: 'Curso não encontrado.' });
    const modules = doc.data().modules || [];
    const modIdx = modules.findIndex((m) => m.id === req.params.moduleId);
    if (modIdx === -1) return res.status(404).json({ error: 'Módulo não encontrado.' });
    const lessons = modules[modIdx].lessons || [];
    const lesIdx = lessons.findIndex((l) => l.id === req.params.lessonId);
    if (lesIdx === -1) return res.status(404).json({ error: 'Aula não encontrada.' });

    const { title, content, durationMin, diagramKey } = req.body || {};
    const current = lessons[lesIdx];
    lessons[lesIdx] = {
        ...current,
        title: title !== undefined ? title : current.title,
        content: content !== undefined ? content : current.content,
        durationMin: durationMin !== undefined ? Number(durationMin) : current.durationMin,
        diagramKey: diagramKey !== undefined ? (diagramKey || null) : current.diagramKey,
    };
    modules[modIdx] = { ...modules[modIdx], lessons };
    await ref.update({ modules });
    res.json(await getFullCourse(req.params.id));
}));

app.delete('/api/courses/:id/modules/:moduleId/lessons/:lessonId', authenticate, requireAdmin, wrap(async (req, res) => {
    const ref = db.collection('courses').doc(req.params.id);
    const doc = await ref.get();
    if (!doc.exists) return res.status(404).json({ error: 'Curso não encontrado.' });
    const modules = doc.data().modules || [];
    const modIdx = modules.findIndex((m) => m.id === req.params.moduleId);
    if (modIdx === -1) return res.status(404).json({ error: 'Módulo não encontrado.' });
    const lessons = modules[modIdx].lessons || [];
    const lesIdx = lessons.findIndex((l) => l.id === req.params.lessonId);
    if (lesIdx === -1) return res.status(404).json({ error: 'Aula não encontrada.' });

    lessons.splice(lesIdx, 1);
    modules[modIdx] = { ...modules[modIdx], lessons };
    await ref.update({ modules });
    res.json(await getFullCourse(req.params.id));
}));

// ---------- Progress ----------

app.get('/api/progress', authenticate, wrap(async (req, res) => {
    const snap = await db.collection('users').doc(req.user.sub).collection('progress').get();
    res.json(snap.docs.map((d) => d.id));
}));

app.post('/api/progress/:lessonId', authenticate, wrap(async (req, res) => {
    // Confirma que a aula existe de verdade em algum curso antes de marcar progresso —
    // evita registrar progresso pra um id inventado/errado.
    const coursesSnap = await db.collection('courses').get();
    const exists = coursesSnap.docs.some((d) =>
        (d.data().modules || []).some((m) => (m.lessons || []).some((l) => l.id === req.params.lessonId))
    );
    if (!exists) return res.status(404).json({ error: 'Aula não encontrada.' });

    await db.collection('users').doc(req.user.sub).collection('progress').doc(req.params.lessonId).set({
        completedAt: FieldValue.serverTimestamp(),
    });
    res.status(204).end();
}));

app.delete('/api/progress/:lessonId', authenticate, wrap(async (req, res) => {
    await db.collection('users').doc(req.user.sub).collection('progress').doc(req.params.lessonId).delete().catch(() => {});
    res.status(204).end();
}));

// ---------- Jornada (progresso agregado + próxima aula + sequência de dias) ----------
// Alimenta o painel "Sua Jornada" da home logada: uma visão única que conecta cursos e
// simulador, em vez de o usuário ter que descobrir sozinho onde parou ou o que fazer a seguir.
// (GOAL_TO_COURSE e recommendedCourseIdFor ficam definidos lá em cima, perto do registro —
// são usados tanto lá quanto aqui.)

app.get('/api/journey', authenticate, wrap(async (req, res) => {
    const userId = req.user.sub;
    const [progressSnap, courses, user] = await Promise.all([
        db.collection('users').doc(userId).collection('progress').get(),
        listCourses(),
        findUserById(userId),
    ]);

    const completedIds = new Set(progressSnap.docs.map((d) => d.id));
    const totalLessons = courses.reduce((s, c) => s + (c.modules || []).reduce((s2, m) => s2 + (m.lessons || []).length, 0), 0);
    const recommendedCourseId = recommendedCourseIdFor(user?.profile);
    // Plano efetivo do banco (com expiração do Pro-Pix aplicada) — o JWT pode
    // estar obsoleto após pagamento ou vencimento.
    const effective = user ? await withEffectivePlan(user) : null;
    const access = { role: effective?.role, plan: effective?.plan || 'free' };

    // Só reordena pra priorizar o curso recomendado enquanto o aluno não começou nada de
    // verdade — depois disso, continuar o que já está em andamento importa mais do que a
    // recomendação inicial.
    const orderedCourses = (recommendedCourseId && completedIds.size === 0)
        ? [...courses].sort((a, b) => (a.id === recommendedCourseId ? -1 : 0) - (b.id === recommendedCourseId ? -1 : 0))
        : courses;

    // Sequência (streak): dias de calendário (UTC) consecutivos, terminando hoje ou ontem,
    // com pelo menos uma aula concluída em cada um.
    const daysWithActivity = new Set(
        progressSnap.docs.map((d) => d.data().completedAt).filter(Boolean).map((ts) => ts.toDate().toISOString().slice(0, 10))
    );
    let streakDays = 0;
    const cursor = new Date();
    if (!daysWithActivity.has(cursor.toISOString().slice(0, 10))) cursor.setUTCDate(cursor.getUTCDate() - 1);
    while (daysWithActivity.has(cursor.toISOString().slice(0, 10))) {
        streakDays++;
        cursor.setUTCDate(cursor.getUTCDate() - 1);
    }

    const courseProgress = [];
    for (const course of courses) {
        const modules = (course.modules || []).slice().sort((a, b) => a.order - b.order);
        const lessonIds = modules.flatMap((m) => (m.lessons || []).map((l) => l.id));
        const completed = lessonIds.filter((id) => completedIds.has(id)).length;
        courseProgress.push({ id: course.id, title: course.title, isPro: course.isPro, completed, total: lessonIds.length });
    }

    let nextLesson = null;
    for (const course of orderedCourses) {
        if (!isUnlocked(course, access)) continue;
        const modules = (course.modules || []).slice().sort((a, b) => a.order - b.order);
        for (const mod of modules) {
            const lesson = (mod.lessons || []).slice().sort((a, b) => a.order - b.order).find((l) => !completedIds.has(l.id));
            if (lesson) { nextLesson = { courseId: course.id, courseTitle: course.title, lessonId: lesson.id, lessonTitle: lesson.title }; break; }
        }
        if (nextLesson) break;
    }

    res.json({
        streakDays,
        recommendedCourseId,
        totalCompleted: completedIds.size,
        totalLessons,
        xp: completedIds.size * 10,
        communityLevel: communityLevelFor(completedIds.size),
        nextLesson,
        courseProgress,
    });
}));

// ---------- Billing ----------

app.get('/api/billing/status', (req, res) => {
    res.json({
        configured: isBillingConfigured(),
        annualConfigured: isAnnualConfigured(),
        abacate: { configured: isAbacateConfigured() },
    });
});

app.post('/api/billing/checkout', authenticate, wrap(async (req, res) => {
    try {
        const period = req.body?.period === 'annual' ? 'annual' : 'monthly';
        const user = await findUserById(req.user.sub);
        const session = await createCheckoutSession(user, period);
        res.json({ url: session.url });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
}));

// ---------- Pix via AbacatePay (transparente: QR + copia-e-cola no site) ----------
// Pix é pagamento ÚNICO — cada cobrança paga libera Pro por 30/365 dias
// (`proExpiresAt`), não assinatura recorrente. Renovação = novo Pix.

async function grantProFromPix(paymentRef, payment) {
    // Idempotente em batch atômico: ou Pro + marcação acontecem juntos, ou nada
    // acontece — retry de webhook/polling nunca duplica nem perde a liberação.
    if (payment.status === 'APPLIED') return { already: true };
    const days = proPeriodDays(payment.period);
    const batch = db.batch();
    batch.update(db.collection('users').doc(payment.userId), {
        plan: 'pro',
        proExpiresAt: new Date(Date.now() + days * 86400000),
        lastPixPayment: paymentRef.id,
    });
    batch.update(paymentRef, { status: 'APPLIED', appliedAt: FieldValue.serverTimestamp() });
    await batch.commit();
    return { already: false };
}

async function confirmPixPayment(paymentRef, payment) {
    // Fonte da verdade é sempre a API da AbacatePay, nunca o que o cliente diz.
    const charge = await checkPixCharge(paymentRef.id);
    if (charge?.status === 'PAID') {
        await grantProFromPix(paymentRef, payment.status === 'APPLIED' ? payment : { ...payment, status: charge.status });
        return { status: 'PAID', applied: true };
    }
    if (charge?.status && charge.status !== payment.status) {
        await paymentRef.update({ status: charge.status }).catch(() => {});
    }
    return { status: charge?.status || payment.status, applied: false };
}

app.post('/api/billing/pix', authenticate, authLimiter, wrap(async (req, res) => {
    if (!isAbacateConfigured()) return res.status(400).json({ error: 'Pagamento via Pix não configurado neste ambiente.' });
    try {
        const period = normalizePeriod(req.body?.period);
        const user = await findUserById(req.user.sub);
        if (!user) return res.status(404).json({ error: 'Usuário não encontrado.' });
        const charge = await createPixCharge({
            amountCents: PIX_PRICES_CENTS[period],
            description: `iziCripto Pro ${period === 'annual' ? 'anual' : 'mensal'} — ${user.email}`,
            metadata: { userId: user.id, period },
            expiresInSec: 1800, // QR vale 30 min; vencido = gerar outro
        });
        await db.collection('pix_payments').doc(charge.id).set({
            userId: user.id,
            period,
            amountCents: charge.amount,
            status: charge.status || 'PENDING',
            devMode: Boolean(charge.devMode),
            createdAt: FieldValue.serverTimestamp(),
        });
        res.status(201).json({
            id: charge.id,
            brCode: charge.brCode,
            brCodeBase64: charge.brCodeBase64,
            expiresAt: charge.expiresAt,
            amountCents: charge.amount,
            devMode: Boolean(charge.devMode),
        });
    } catch (err) {
        res.status(502).json({ error: `Falha ao gerar o Pix: ${err.message}` });
    }
}));

// Histórico de cobranças Pix do próprio usuário (para a página /conta).
app.get('/api/billing/pix/history', authenticate, wrap(async (req, res) => {
    const snap = await db.collection('pix_payments').where('userId', '==', req.user.sub).get();
    const items = snap.docs
        .map((d) => {
            const p = d.data();
            return {
                id: d.id,
                period: p.period || 'monthly',
                amountCents: p.amountCents || null,
                status: p.status || 'PENDING',
                createdAt: p.createdAt?.toDate ? p.createdAt.toDate().toISOString() : null,
            };
        })
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    res.json(items);
}));

async function loadOwnPixPayment(req, res) {
    const paymentRef = db.collection('pix_payments').doc(req.params.id);
    const snap = await paymentRef.get();
    if (!snap.exists) {
        res.status(404).json({ error: 'Cobrança não encontrada.' });
        return null;
    }
    const payment = { id: snap.id, ...snap.data() };
    if (payment.userId !== req.user.sub) {
        res.status(403).json({ error: 'Cobrança de outro usuário.' });
        return null;
    }
    return { paymentRef, payment };
}

app.get('/api/billing/pix/:id', authenticate, wrap(async (req, res) => {
    if (!isAbacateConfigured()) return res.status(400).json({ error: 'Pagamento via Pix não configurado.' });
    const found = await loadOwnPixPayment(req, res);
    if (!found) return;
    try {
        const result = await confirmPixPayment(found.paymentRef, found.payment);
        res.json({ ...result, plan: result.applied ? 'pro' : undefined });
    } catch (err) {
        res.status(502).json({ error: `Falha ao consultar o Pix: ${err.message}` });
    }
}));

// Atalho de teste: simula o pagamento de um QR devMode (a API real rejeita em
// produção). Só aparece no frontend quando a cobrança veio com devMode=true.
app.post('/api/billing/pix/:id/simulate', authenticate, wrap(async (req, res) => {
    if (!isAbacateConfigured()) return res.status(400).json({ error: 'Pagamento via Pix não configurado.' });
    const found = await loadOwnPixPayment(req, res);
    if (!found) return;
    if (!found.payment.devMode) return res.status(400).json({ error: 'Simulação disponível só em ambiente de teste.' });
    try {
        await simulatePixPayment(found.paymentRef.id);
        const result = await confirmPixPayment(found.paymentRef, found.payment);
        res.json({ ...result, plan: result.applied ? 'pro' : undefined });
    } catch (err) {
        res.status(502).json({ error: `Falha ao simular: ${err.message}` });
    }
}));

// Webhook da AbacatePay (produção): cadastre
// ABACATEPAY_WEBHOOK_URL=https://<sua-api>/api/billing/abacate-webhook no dashboard.
// Mesmo com HMAC configurado, a liberação SEMPRE reconfere o status na API —
// payload forjado sozinho nunca vira Pro.
app.post('/api/billing/abacate-webhook', express.raw({ type: 'application/json' }), wrap(async (req, res) => {
    if (!isAbacateConfigured()) return res.status(400).send('Pix não configurado.');
    const secret = process.env.ABACATEPAY_WEBHOOK_SECRET || '';
    if (secret) {
        const crypto = require('crypto');
        const raw = req.body.toString('utf8');
        const digest = crypto.createHmac('sha256', secret).update(raw).digest('hex');
        const got = req.headers['x-webhook-signature'] || req.headers['x-signature'] || '';
        const match = got && got.length === digest.length
            && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(digest));
        if (!match) {
            // Sem header de assinatura (ou inválido): não nega de cara — a
            // confirmação via API abaixo é o portão real. Só registra.
            console.warn('[ABACATEPAY] webhook sem assinatura HMAC válida; conferindo via API.');
        }
    }
    let event;
    try {
        event = JSON.parse(req.body.toString('utf8'));
    } catch {
        return res.status(400).send('JSON inválido.');
    }
    const chargeId = event?.data?.id || event?.id || null;
    if (!chargeId) return res.json({ received: true });
    try {
        const paymentRef = db.collection('pix_payments').doc(chargeId);
        const snap = await paymentRef.get();
        if (!snap.exists) return res.json({ received: true }); // não é nossa: ack p/ não retentar
        await confirmPixPayment(paymentRef, { id: snap.id, ...snap.data() });
    } catch (err) {
        console.error('[ABACATEPAY] falha ao confirmar webhook:', err.message);
    }
    res.json({ received: true });
}));

// ---------- Comunidade ----------
// Os canais (Discord/Telegram) ainda não existem de verdade — em vez de simular um link que
// não leva a lugar nenhum, capturamos interesse real numa lista de espera. Rota pública
// (não exige login: alguém pode querer entrar na lista antes mesmo de criar conta).
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

app.post('/api/community/waitlist', authLimiter, wrap(async (req, res) => {
    const { email, channel } = req.body || {};
    if (!email || !EMAIL_RE.test(email)) {
        return res.status(400).json({ error: 'E-mail inválido.' });
    }
    await db.collection('community_waitlist').doc(email.toLowerCase()).set({
        email: email.toLowerCase(),
        channel: ['discord', 'telegram'].includes(channel) ? channel : 'geral',
        createdAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    res.status(201).json({ ok: true });
}));

// Estatísticas públicas da comunidade (só contagens, nenhum dado pessoal):
// membros (alunos, sem admins), aulas concluídas no total e quantos chegaram a
// Guardião. Cache de 60s em memória — o cálculo varre as subcoleções de
// progresso, barato na escala atual e sem custo repetido por pageview.
let communityStatsCache = { at: 0, data: null };

app.get('/api/community/stats', wrap(async (req, res) => {
    if (communityStatsCache.data && Date.now() - communityStatsCache.at < 60000) {
        return res.json(communityStatsCache.data);
    }
    const usersSnap = await db.collection('users').get();
    const members = usersSnap.docs.filter((d) => d.data().role !== 'admin');
    const progSnaps = await Promise.all(
        members.map((u) => db.collection('users').doc(u.id).collection('progress').get())
    );
    let lessonsCompleted = 0;
    let guardians = 0;
    for (const snap of progSnaps) {
        lessonsCompleted += snap.size;
        if (snap.size >= 30) guardians++;
    }
    communityStatsCache = {
        at: Date.now(),
        data: { members: members.length, lessonsCompleted, guardians },
    };
    res.json(communityStatsCache.data);
}));

// ---------- Simulador de trade (educacional) ----------
// Cada conta logada opera sua própria carteira simulada isolada (ver sessionManager.js) —
// por isso toda rota abaixo exige login, inclusive as de leitura: não existe mais "o"
// estado do simulador, só "o seu" estado.

function redactSimulatorConfig(config) {
    const { aiAnalyst, ...safe } = config;
    return { ...safe, aiAnalyst: { enabled: Boolean(aiAnalyst?.enabled) } };
}

function redactSimulatorSnapshot(snapshot) {
    return { ...snapshot, config: redactSimulatorConfig(snapshot.config) };
}

app.get('/api/simulator/status', authenticate, wrap(async (req, res) => {
    const sim = await simulatorSessions.getOrCreate(req.user.sub);
    res.json(redactSimulatorSnapshot(sim.getSnapshot()));
}));

app.get('/api/simulator/config', authenticate, wrap(async (req, res) => {
    const sim = await simulatorSessions.getOrCreate(req.user.sub);
    res.json(redactSimulatorConfig(sim.config));
}));

app.get('/api/simulator/trades', authenticate, wrap(async (req, res) => {
    const sim = await simulatorSessions.getOrCreate(req.user.sub);
    res.json(sim.engine.trades);
}));

app.post('/api/simulator/backtest', authenticate, backtestLimiter, wrap(async (req, res) => {
    if (await denyUnlessPro(req, res, 'O backtest')) return;
    const sim = await simulatorSessions.getOrCreate(req.user.sub);
    const days = Math.min(30, Math.max(1, Number(req.body?.days || 7)));
    try {
        const result = await runBacktest({ ...sim.config }, days);
        res.json(result);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
}));

app.post('/api/simulator/ai-chat', authenticate, aiLimiter, wrap(async (req, res) => {
    if (await denyUnlessPro(req, res, 'O chat com o analista de IA')) return;
    const sim = await simulatorSessions.getOrCreate(req.user.sub);
    if (!sim.aiAnalyst.isEnabled()) {
        return res.status(400).json({ error: 'Analista de IA não configurado neste ambiente.' });
    }
    const history = Array.isArray(req.body?.messages) ? req.body.messages.slice(-20) : [];
    if (history.length === 0) return res.status(400).json({ error: 'Envie ao menos uma mensagem em "messages".' });

    const reply = await sim.chatWithAnalyst(history);
    if (!reply) return res.status(502).json({ error: 'IA não respondeu (indisponível no momento).' });
    res.json({ reply });
}));

app.post('/api/simulator/ai-insight/:symbol', authenticate, aiLimiter, wrap(async (req, res) => {
    if (await denyUnlessPro(req, res, 'As análises da IA')) return;
    const sim = await simulatorSessions.getOrCreate(req.user.sub);
    if (!sim.aiAnalyst.isEnabled()) {
        return res.status(400).json({ error: 'Analista de IA não configurado neste ambiente.' });
    }
    const text = await sim.requestMarketRead(decodeURIComponent(req.params.symbol));
    if (!text) return res.status(502).json({ error: 'IA não retornou análise (sem dados de mercado ainda, ou indisponível).' });
    res.json({ text });
}));

// Candles reais (OHLCV) pro gráfico de velas — mesma fonte (MarketData/OKX, com cache)
// que a engine já usa pra calcular os indicadores. Aceita ?tf=5m|15m|1h|4h|1d|1w|1M.
app.get('/api/simulator/candles/:symbol', authenticate, wrap(async (req, res) => {
    const sim = await simulatorSessions.getOrCreate(req.user.sub);
    const symbol = decodeURIComponent(req.params.symbol);
    if (!sim.config.symbols.includes(symbol)) return res.status(400).json({ error: 'Símbolo não suportado.' });
    const tf = String(req.query.tf || sim.config.primaryTimeframe);
    if (!TIMEFRAME_KEYS.has(tf)) return res.status(400).json({ error: 'Timeframe inválido.' });
    try {
        const candles = await sim.market.fetchOHLCV(symbol, tf, defaultLimitFor(tf));
        res.json({ symbol, timeframe: tf, candles });
    } catch (err) {
        res.status(502).json({ error: `Falha ao buscar candles: ${err.message}` });
    }
}));

// ---------- Rotas de Operação Manual & Gestão de Posições (Exchange Style) ----------

app.post('/api/simulator/trade/open', authenticate, wrap(async (req, res) => {
    const sim = await simulatorSessions.getOrCreate(req.user.sub);
    try {
        const position = sim.openManualPosition(req.body || {});
        simulatorSessions.saveUserState(req.user.sub).catch(() => {});
        res.status(201).json({ ok: true, position });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
}));

app.post('/api/simulator/trade/close', authenticate, wrap(async (req, res) => {
    const sim = await simulatorSessions.getOrCreate(req.user.sub);
    const { symbol, positionId, reason } = req.body || {};
    if (!symbol) return res.status(400).json({ error: 'Símbolo é obrigatório.' });
    try {
        const trade = sim.closePositionManual(symbol, positionId, reason || 'MANUAL_CLOSE');
        simulatorSessions.saveUserState(req.user.sub).catch(() => {});
        res.json({ ok: true, trade });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
}));

app.post('/api/simulator/trade/close-all', authenticate, wrap(async (req, res) => {
    const sim = await simulatorSessions.getOrCreate(req.user.sub);
    try {
        const closed = sim.closeAllPositionsManual(req.body?.reason || 'MANUAL_CLOSE_ALL');
        simulatorSessions.saveUserState(req.user.sub).catch(() => {});
        res.json({ ok: true, closedCount: closed.length, closed });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
}));

app.post('/api/simulator/trade/update-stops', authenticate, wrap(async (req, res) => {
    const sim = await simulatorSessions.getOrCreate(req.user.sub);
    const { symbol, positionId, takeProfit, stopLoss, isTrailingStop } = req.body || {};
    if (!symbol) return res.status(400).json({ error: 'Símbolo é obrigatório.' });
    try {
        const position = sim.updateStopsManual(symbol, positionId, { takeProfit, stopLoss, isTrailingStop });
        simulatorSessions.saveUserState(req.user.sub).catch(() => {});
        res.json({ ok: true, position });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
}));

app.post('/api/simulator/reset', authenticate, wrap(async (req, res) => {
    const sim = await simulatorSessions.getOrCreate(req.user.sub);
    try {
        const initialCapital = Number(req.body?.initialCapital) || 10000;
        const result = sim.resetAccount(initialCapital);
        simulatorSessions.saveUserState(req.user.sub).catch(() => {});
        res.json(result);
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
}));

app.post('/api/simulator/toggle-bot', authenticate, wrap(async (req, res) => {
    const sim = await simulatorSessions.getOrCreate(req.user.sub);
    const result = sim.toggleBotAuto(req.body?.enabled);
    simulatorSessions.saveUserState(req.user.sub).catch(() => {});
    res.json(result);
}));

// ---------- 404 + tratamento de erro global ----------
// Sem isso, qualquer erro não previsto (Firestore, bug de lógica, etc.) derruba o
// processo Node inteiro em vez de responder 500 só para quem fez aquela requisição.

app.use((req, res) => {
    res.status(404).json({ error: 'Rota não encontrada.' });
});

app.use((err, req, res, next) => {
    console.error('[ERRO NÃO TRATADO]', err);
    if (res.headersSent) return next(err);
    res.status(500).json({ error: 'Erro interno do servidor.' });
});

process.on('unhandledRejection', (err) => {
    console.error('[UNHANDLED REJECTION]', err);
});

const PORT = process.env.PORT || 4100;

// Auto-seed no boot, sempre (não só quando o banco está vazio): em hosts de plano gratuito
// (ex: Render free tier) o disco não é garantidamente persistente entre reinícios — a
// instância pode "dormir" por inatividade e voltar com um banco vazio, recriando catálogo
// e admin automaticamente. O seed é NÃO-DESTRUTIVO (ver seedMerge.js: mescla por id,
// preserva edições do admin via hash, nunca apaga módulos/aulas nem progresso) —
// então rodar sempre também garante que cursos novos do seedData entrem em produção
// no próximo deploy sem acesso manual ao banco.
async function ensureSeeded() {
    try {
        const { seed } = require('./seedFirestore');
        await seed();
    } catch (err) {
        console.error('[SEED] Falha ao verificar/aplicar seed inicial:', err.message);
    }
}

// WebSocket do simulador de trade: uma conexão por usuário, escutando só os eventos da
// carteira DELE (ver sessionManager.js). O navegador não consegue mandar um header
// Authorization num WebSocket, então o token vem via query string (?token=...) e é
// validado aqui do mesmo jeito que o middleware `authenticate` faria numa rota REST.
const SIMULATOR_WS_EVENTS = ['log', 'analysis', 'trade_opened', 'trade_closed', 'stats', 'optimizer', 'circuit_breaker', 'ai_insight'];

const httpServer = http.createServer(app);
const wss = new WebSocketServer({ server: httpServer, path: '/ws/simulator' });

wss.on('connection', async (ws, req) => {
    const url = new URL(req.url, 'http://localhost');
    const token = url.searchParams.get('token');

    let userId;
    try {
        userId = verifyToken(token).sub;
    } catch {
        ws.close(4001, 'Não autenticado');
        return;
    }

    const sim = await simulatorSessions.getOrCreate(userId);
    ws.send(JSON.stringify({ type: 'snapshot', payload: redactSimulatorSnapshot(sim.getSnapshot()) }));

    const handlers = SIMULATOR_WS_EVENTS.map((evt) => {
        const handler = (payload) => { if (ws.readyState === 1) ws.send(JSON.stringify({ type: evt, payload })); };
        sim.on(evt, handler);
        return [evt, handler];
    });

    ws.on('close', () => {
        for (const [evt, handler] of handlers) sim.off(evt, handler);
    });
});

ensureSeeded().finally(() => {
    httpServer.listen(PORT, () => {
        console.log(`iziCripto Platform API rodando em http://localhost:${PORT}`);
        console.log(`Billing (Stripe) configurado: ${isBillingConfigured()}`);
    });
});
