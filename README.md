# iziCripto — Plataforma de Cursos

Plataforma de cursos sobre Web3/cripto: catálogo, leitor de aulas (React Router), contas de
usuário com progresso salvo, paywall de cursos Pro, e um painel administrativo com CRUD
completo de cursos, módulos e aulas.

## Stack

- `server/` — API REST (Express) + banco de dados **Firestore** (via `firebase-admin`).
  Autenticação por e-mail/senha (bcrypt + JWT). Assinatura via **Stripe** (opcional,
  desligada por padrão — ver seção Billing).
- `client/` — React + React Router DOM + Tailwind v4.

## Como rodar

```bash
# Backend
cd server
npm install
cp .env.example .env        # edite JWT_SECRET (ver instruções no arquivo)
                            # dev local precisa de server/secrets/firebase-admin.json
                            # (chave de conta de serviço — nunca commitada)
npm start                   # aplica o seed no boot e sobe a API em http://localhost:4100

# Frontend (outro terminal)
cd client
npm install
npm run dev                 # http://localhost:5180 (proxy de /api para o backend)
```

Sem `ADMIN_SEED_PASSWORD` definida no `.env`, o seed cria o admin com uma senha de
desenvolvimento óbvia (avisada no terminal) — defina essa variável antes de rodar contra
qualquer banco que não seja local/descartável. O seed roda automaticamente a cada boot
(`ensureSeeded()` em `server.js`, via upsert — nunca apaga progresso de usuários).

## Seed não-destrutivo

O seed do boot (`server/src/seedFirestore.js` + `seedMerge.js`) mescla em vez de
sobrescrever: cursos/módulos/aulas novos no `seedData.js` entram sozinhos, mas
**edições feitas pelo painel admin (textos, módulos e aulas criados à mão,
toggle Pro) sobrevivem a todo restart** — o seed só atualiza conteúdo que o admin
não tocou (detecção por hash, controle em `courses_meta/*`). Boots sem novidade
não escrevem nada nos cursos.

## Contas e planos

- Qualquer pessoa pode criar conta gratuita (`/registrar`) e acessar os cursos marcados
  como gratuitos, com progresso salvo por aula.
- Cursos marcados `isPro` ficam bloqueados (conteúdo das aulas não é nem enviado pela API)
  até o usuário ter `plan: "pro"` — usuários com `role: "admin"` sempre veem tudo.
- `/admin` é protegido por rota (`role: "admin"`) — só o usuário de seed e quem for
  promovido manualmente no banco têm acesso.

## Billing (Stripe)

Desligado por padrão — `/api/billing/status` retorna `configured: false` e o botão
"Assinar Pro" mostra aviso de que nenhuma cobrança será feita. Para ativar:

1. Crie um preço recorrente no dashboard da Stripe (modo teste primeiro).
2. Preencha `STRIPE_SECRET_KEY`, `STRIPE_PRICE_ID_PRO` e `STRIPE_WEBHOOK_SECRET` no `.env`.
3. Configure o endpoint de webhook da Stripe apontando para `/api/billing/webhook`.

Nunca cole chaves da Stripe em chat/commit — elas só devem existir no `.env` local
(já está no `.gitignore`).

## Billing Pix (AbacatePay)

Alternativa/complemento ao Stripe para público BR: QR + copia-e-cola transparente
dentro de `/precos`, sem cartão e sem sair do site. Pix é pagamento **único** —
cada cobrança paga libera Pro por 30 dias (mensal, R$ 29) ou 365 dias (anual,
R$ 290), com expiração automática (`proExpiresAt`); renovar = gerar novo Pix.

1. Crie a conta em app.abacatepay.com e gere uma chave (dev: `abc_dev_...`).
2. Preencha `ABACATEPAY_API_KEY` no `.env` (dev = sandbox, sem dinheiro real).
3. Em dev, o botão "Simular pagamento" no `/precos` executa o fluxo completo
   (criar → pagar → virar Pro) sem Pix de verdade.
4. Em produção, cadastre o webhook `https://<sua-api>/api/billing/abacate-webhook`
   no dashboard com `ABACATEPAY_WEBHOOK_SECRET` igual ao `secret` de lá.

Garantias: o Pro só é liberado após confirmação `PAID` direto na API da AbacatePay
(webhook forjado sozinho nunca libera — polling e webhook reconferem); liberação
é idempotente (batch atômico, retry seguro); o JWT é renovado via
`POST /api/auth/refresh-token` após o pagamento (o token antigo diria `plan:free`).

Mesma regra das chaves Stripe: nunca em chat/commit, só no `.env` (gitignored).

## Rotas do app

- `/`, `/cursos`, `/cursos/:id`, `/cursos/:id/aulas/:lessonId`, `/glossario`, `/precos`
- `/entrar`, `/registrar` — autenticação
- `/admin`, `/admin/cursos/:id` — protegidas, só `role: admin`

## Documentos de planejamento

- Plano de negócio completo (modelo de receita, mercado, roadmap, escalabilidade técnica,
  projeções ilustrativas) e o portal educativo público — publicados como Artifacts,
  links compartilhados na conversa que gerou este projeto.

## Aviso

Conteúdo educativo — nada aqui é recomendação de investimento. Ver seção 9 do plano de
negócio para considerações legais (LGPD, disclaimers) antes de operar com usuários reais.
