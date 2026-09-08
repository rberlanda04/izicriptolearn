import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Award, BadgeCheck, BookOpenCheck, Compass, Flame, Heart, Loader2, Mail, ShieldCheck, Users } from 'lucide-react';
import { DiscordIcon, TelegramIcon, BRAND_CHIP } from '../components/brandIcons.jsx';
import { api } from '../api.js';
import { useAuth } from '../AuthContext.jsx';
import { Card, Badge } from '../components/ui/card.jsx';
import { Button } from '../components/ui/button.jsx';
import { Skeleton } from '../components/ui/Skeleton.jsx';
import { cn } from '../lib/utils.js';
import { useSeo } from '../lib/useSeo.js';

const VALUES = [
  { icon: Users, label: 'Inclusão', text: 'Não importa se você é iniciante total — o único requisito é vontade de aprender direito.' },
  { icon: Heart, label: 'Comunidade', text: 'Gente estudando o mesmo conteúdo, no mesmo momento, trocando dúvidas reais.' },
  { icon: Compass, label: 'Educação', text: 'Sem hype, sem sinal de trade disfarçado de "conteúdo" — só o que ajuda você a entender de verdade.' },
  { icon: BookOpenCheck, label: 'Inovação', text: 'O catálogo cresce junto com o que a comunidade mais precisa aprender.' },
];

// Os três níveis são reais: calculados a partir de aulas de fato concluídas (ver
// /api/journey no backend), não uma métrica de vaidade nem algo que se compra.
const LEVELS = [
  { id: 'explorador', label: 'Explorador', icon: Compass, min: 0, range: '0 a 9 aulas', text: 'Todo mundo começa aqui. Dá pra chegar só de criar conta e assistir a primeira aula.' },
  { id: 'nativo', label: 'Nativo', icon: Users, min: 10, range: '10 a 29 aulas', text: 'Já não é mais turista no ecossistema — base de verdade pelos fundamentos.' },
  { id: 'guardiao', label: 'Guardião', icon: ShieldCheck, min: 30, range: '30+ aulas', text: 'Reconhece risco, protege o que aprendeu e o que tem. Perto de dominar o catálogo.' },
];

const CHANNEL_BRAND = {
  discord: { Icon: DiscordIcon, chip: BRAND_CHIP.discord },
  telegram: { Icon: TelegramIcon, chip: BRAND_CHIP.telegram },
};

function WaitlistForm({ channel, label, defaultEmail }) {
  const { Icon, chip } = CHANNEL_BRAND[channel] || {};
  const [email, setEmail] = useState(defaultEmail || '');
  const [status, setStatus] = useState('idle'); // idle | busy | done | error

  // Se o usuário logar depois (ou trocar de conta), preenche sem apagar digitação.
  useEffect(() => {
    if (defaultEmail) setEmail((cur) => cur || defaultEmail);
  }, [defaultEmail]);

  const submit = async (e) => {
    e.preventDefault();
    setStatus('busy');
    try {
      await api.joinWaitlist(email, channel);
      setStatus('done');
    } catch {
      setStatus('error');
    }
  };

  return (
    <Card className="p-6 flex flex-col">
      <div className="flex items-center gap-2.5">
        <span className={cn('h-9 w-9 rounded-xl text-white flex items-center justify-center shrink-0', chip)}>{Icon && <Icon size={18} />}</span>
        <span className="font-bold">{label}</span>
        <Badge tone="signal" className="ml-auto">Em breve</Badge>
      </div>
      <p className="text-sm text-muted mt-3 flex-1">Ainda não existe — deixe seu e-mail e a gente te chama assim que abrir.</p>
      {status === 'done' ? (
        <p className="text-sm text-good font-semibold mt-4 flex items-center gap-1.5"><BadgeCheck size={15} /> Anotado — você está na lista do {label}.</p>
      ) : (
        <form onSubmit={submit} className="flex items-center gap-2 mt-4">
          <input
            type="email" required value={email} onChange={(e) => setEmail(e.target.value)}
            placeholder="voce@email.com" aria-label={`E-mail para a lista do ${label}`}
            className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-border-soft bg-paper text-sm focus:outline-none focus:border-accent"
          />
          <Button type="submit" size="sm" disabled={status === 'busy'} aria-label={`Entrar na lista do ${label}`}>
            {status === 'busy' ? <Loader2 size={14} className="animate-spin" /> : <Mail size={14} />}
          </Button>
        </form>
      )}
      {status === 'error' && <p className="text-xs text-red-500 mt-2">Não deu certo — confira o e-mail e tente de novo.</p>}
    </Card>
  );
}

export function CommunityPage() {
  const { user } = useAuth();
  const [journey, setJourney] = useState(null);
  const [categories, setCategories] = useState([]);
  const [stats, setStats] = useState(null);

  useSeo({
    title: 'Comunidade',
    description: 'A comunidade iziCripto conecta quem estuda cripto de verdade — níveis reais baseados em progresso, do Explorador ao Guardião.',
    path: '/comunidade',
  });

  useEffect(() => {
    if (user) api.getJourney().then(setJourney).catch(() => {});
    else setJourney(null);
    api.listCourses().then((cs) => setCategories([...new Set(cs.map((c) => c.category))].filter(Boolean))).catch(() => {});
    api.communityStats().then(setStats).catch(() => {});
  }, [user]);

  const myLevel = journey?.communityLevel;
  const myLevelIndex = LEVELS.findIndex((l) => l.id === myLevel?.id);
  const nextMin = myLevel?.next ? LEVELS[myLevelIndex + 1]?.min : null;
  const progressPct = myLevel?.next && journey && nextMin != null
    ? Math.max(6, Math.min(100, Math.round(((journey.totalCompleted - LEVELS[myLevelIndex].min) / (nextMin - LEVELS[myLevelIndex].min)) * 100)))
    : 100;

  return (
    <div>
      {/* Hero + prova social */}
      <section className="bg-ink text-on-dark-strong relative overflow-hidden">
        <div className="absolute -top-32 left-1/2 -translate-x-1/2 w-[36rem] h-[36rem] bg-accent/10 rounded-full blur-3xl" aria-hidden="true" />
        <div className="relative max-w-4xl mx-auto px-6 pt-16 pb-20 text-center">
          {/* Emblema acima do título: a rede da comunidade em medalhão */}
          <div className="flex justify-center mb-6" aria-hidden="true">
            <span className="relative flex h-20 w-20 items-center justify-center rounded-3xl bg-accent/15 border border-accent/30">
              <svg width="44" height="44" viewBox="0 0 48 48" fill="none">
                <g stroke="#8FB0FF" stroke-width="2.5" opacity="0.8">
                  <line x1="14" y1="24" x2="24" y2="14" /><line x1="24" y1="14" x2="34" y2="24" />
                  <line x1="14" y1="24" x2="24" y2="34" /><line x1="24" y1="34" x2="34" y2="24" />
                </g>
                <circle cx="14" cy="24" r="5" fill="#202A38" stroke="#8FB0FF" stroke-width="2.5" />
                <circle cx="24" cy="14" r="5" fill="#202A38" stroke="#8FB0FF" stroke-width="2.5" />
                <circle cx="34" cy="24" r="5" fill="#202A38" stroke="#8FB0FF" stroke-width="2.5" />
                <circle cx="24" cy="34" r="5" fill="#202A38" stroke="#2FAE6E" stroke-width="2.5" />
                <circle cx="24" cy="24" r="4" fill="#5B8DFF" />
              </svg>
              <span className="absolute -bottom-1.5 -right-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-good text-white">
                <Users size={14} />
              </span>
            </span>
          </div>
          <span className="font-[var(--font-mono)] text-xs uppercase tracking-widest text-accent">Comunidade iziCripto</span>
          <h1 className="font-[var(--font-display)] text-3xl md:text-4xl font-extrabold mt-4 leading-tight text-balance text-on-dark-strong">
            Quem estuda cripto de verdade, junto — não quem só especula.
          </h1>
          <p className="mt-4 text-on-dark text-lg max-w-2xl mx-auto">
            Sem sinal de trade disfarçado de conteúdo, sem grupo de “fica rico rápido”. Só gente aprendendo — com níveis que medem estudo real.
          </p>
          <div className="mt-8 flex items-center justify-center gap-8">
            {stats ? (
              <>
                <div>
                  <div className="font-[var(--font-mono)] text-2xl font-bold text-on-dark-strong">{stats.members}</div>
                  <div className="text-xs text-on-dark-muted uppercase tracking-wide mt-1">membros</div>
                </div>
                <div className="w-px h-10 bg-white/10" aria-hidden="true" />
                <div>
                  <div className="font-[var(--font-mono)] text-2xl font-bold text-on-dark-strong">{stats.lessonsCompleted}</div>
                  <div className="text-xs text-on-dark-muted uppercase tracking-wide mt-1">aulas concluídas</div>
                </div>
                <div className="w-px h-10 bg-white/10" aria-hidden="true" />
                <div>
                  <div className="font-[var(--font-mono)] text-2xl font-bold text-accent">{stats.guardians}</div>
                  <div className="text-xs text-on-dark-muted uppercase tracking-wide mt-1">guardiões</div>
                </div>
              </>
            ) : (
              <div className="flex items-center gap-8">
                <Skeleton className="h-8 w-16 bg-panel-2" />
                <Skeleton className="h-8 w-16 bg-panel-2" />
                <Skeleton className="h-8 w-16 bg-panel-2" />
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Seu nível (logado) / convite (visitante) */}
      <section className="max-w-5xl mx-auto px-6 -mt-8 relative">
        {user ? (
          <Card className="p-6 flex flex-wrap items-center gap-4 shadow-lg">
            {journey ? (
              <>
                <span className="h-12 w-12 rounded-2xl bg-accent/10 flex items-center justify-center shrink-0">
                  <Award size={22} className="text-accent-deep" />
                </span>
                <div className="flex-1 min-w-[200px]">
                  <div className="text-sm">
                    <span className="text-muted">Seu nível: </span>
                    <span className="font-bold">{myLevel?.label || 'Explorador'}</span>
                    {journey.streakDays > 0 && (
                      <span className="ml-2 inline-flex items-center gap-1 text-xs font-semibold text-signal bg-signal/15 border border-signal/30 rounded-full px-2 py-0.5">
                        <Flame size={12} /> {journey.streakDays}d seguidos
                      </span>
                    )}
                  </div>
                  {myLevel?.next ? (
                    <>
                      <div className="h-2 rounded-full bg-border-soft overflow-hidden mt-2.5">
                        <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${progressPct}%` }} />
                      </div>
                      <div className="text-xs text-muted mt-1.5">
                        {journey.totalCompleted} aulas concluídas · faltam {myLevel.next.lessonsToGo} para <strong>{myLevel.next.label}</strong>
                      </div>
                    </>
                  ) : (
                    <div className="text-xs text-good font-semibold mt-1.5">Nível máximo — {journey.totalCompleted} aulas concluídas.</div>
                  )}
                </div>
                <Link to="/painel"><Button size="sm">Continuar estudando <ArrowRight size={14} /></Button></Link>
              </>
            ) : (
              <div className="flex items-center gap-4 w-full">
                <Skeleton className="h-12 w-12 rounded-2xl" />
                <div className="flex-1 space-y-2"><Skeleton className="h-4 w-1/3" /><Skeleton className="h-2 w-full" /></div>
              </div>
            )}
          </Card>
        ) : (
          <Card className="p-6 flex flex-wrap items-center gap-4 shadow-lg">
            <span className="h-12 w-12 rounded-2xl bg-accent/10 flex items-center justify-center shrink-0">
              <Users size={22} className="text-accent-deep" />
            </span>
            <div className="flex-1 min-w-[200px]">
              <div className="font-bold">Seu nível aparece aqui</div>
              <div className="text-sm text-muted">Crie conta grátis, conclua aulas e suba de Explorador a Guardião.</div>
            </div>
            <Link to="/registrar"><Button size="sm">Criar conta grátis <ArrowRight size={14} /></Button></Link>
          </Card>
        )}
      </section>

      {/* Valores */}
      <section className="max-w-5xl mx-auto px-6 py-16">
        <div className="text-center mb-10">
          <span className="font-[var(--font-mono)] text-xs uppercase tracking-widest text-accent-deep">O que nos guia</span>
          <h2 className="text-2xl font-bold mt-2">Quatro compromissos que valem mais que qualquer promessa</h2>
        </div>
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {VALUES.map(({ icon: Icon, label, text }) => (
            <div key={label} className="text-center sm:text-left">
              <span className="inline-flex h-11 w-11 rounded-xl bg-accent/10 items-center justify-center">
                <Icon size={19} className="text-accent-deep" />
              </span>
              <h3 className="font-bold mt-4">{label}</h3>
              <p className="text-sm text-muted mt-1.5">{text}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Trilha de níveis */}
      <section className="max-w-5xl mx-auto px-6 py-4">
        <div className="text-center mb-10">
          <span className="font-[var(--font-mono)] text-xs uppercase tracking-widest text-accent-deep">Progressão</span>
          <h2 className="text-2xl font-bold mt-2">Três níveis, medidos pelo que você realmente concluiu</h2>
          <p className="text-muted mt-2 max-w-xl mx-auto">Nada de comprar nível ou se autodeclarar — o cálculo é direto: quantas aulas do catálogo você já terminou.</p>
        </div>
        <div className="relative grid sm:grid-cols-3 gap-5">
          <div className="hidden sm:block absolute top-11 left-[18%] right-[18%] h-0.5 bg-border-soft" aria-hidden="true" />
          {LEVELS.map((level, i) => {
            const isMine = myLevel?.id === level.id || (!myLevel && i === 0 && !user);
            const passed = myLevelIndex > i;
            const LevelIcon = level.icon;
            return (
              <Card key={level.id} className={cn('p-6 flex flex-col relative', isMine && user && 'border-accent border-2')}>
                {isMine && user && (
                  <span className="absolute -top-3 left-6 bg-accent-deep text-white text-[11px] font-bold px-3 py-1 rounded-full">Você está aqui</span>
                )}
                <span className={cn(
                  'inline-flex h-11 w-11 rounded-xl items-center justify-center relative z-10',
                  passed || (isMine && user) ? 'bg-accent text-white' : 'bg-accent/10'
                )}>
                  <LevelIcon size={19} className={passed || (isMine && user) ? 'text-white' : 'text-accent-deep'} />
                </span>
                <div className="text-xs font-[var(--font-mono)] text-muted mt-4">NÍVEL {i + 1} · {level.range}</div>
                <h3 className="font-bold text-lg mt-1">{level.label}</h3>
                <p className="text-sm text-muted mt-2 flex-1">{level.text}</p>
              </Card>
            );
          })}
        </div>
      </section>

      {/* Temas */}
      <section className="max-w-5xl mx-auto px-6 py-16">
        <div className="text-center mb-8">
          <span className="font-[var(--font-mono)] text-xs uppercase tracking-widest text-accent-deep">O que a comunidade estuda</span>
          <h2 className="text-2xl font-bold mt-2">Os mesmos temas do catálogo, na prática</h2>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          {categories.map((cat) => (
            <Link
              key={cat}
              to={`/cursos?q=${encodeURIComponent(cat)}`}
              className="text-sm font-medium px-4 py-2 rounded-full border border-border-soft bg-card text-text hover:border-accent hover:text-accent-deep transition-colors"
            >
              {cat}
            </Link>
          ))}
        </div>
      </section>

      {/* Canais */}
      <section className="max-w-5xl mx-auto px-6 pb-16">
        <div className="text-center mb-10">
          <span className="font-[var(--font-mono)] text-xs uppercase tracking-widest text-accent-deep">Canais</span>
          <h2 className="text-2xl font-bold mt-2">Onde a conversa vai acontecer</h2>
        </div>
        <div className="grid sm:grid-cols-2 gap-5 max-w-2xl mx-auto">
          <WaitlistForm channel="discord" label="Discord" defaultEmail={user?.email} />
          <WaitlistForm channel="telegram" label="Telegram" defaultEmail={user?.email} />
        </div>
      </section>

      {/* CTA final */}
      <section className="max-w-5xl mx-auto px-6 pb-20">
        <div className="rounded-2xl bg-ink text-on-dark-strong px-8 py-10 flex flex-wrap items-center justify-between gap-6 relative overflow-hidden">
          <div className="absolute -bottom-24 -left-24 w-64 h-64 bg-accent/15 rounded-full blur-3xl" aria-hidden="true" />
          <div className="relative">
            <h2 className="text-xl font-bold text-on-dark-strong">Nível se conquista estudando</h2>
            <p className="text-on-dark-muted text-sm mt-1">Comece pela primeira aula de Fundamentos — leva 5 minutos.</p>
          </div>
          <Link to={user ? '/painel' : '/registrar'} className="relative">
            <Button size="lg">{user ? 'Continuar estudando' : 'Criar conta grátis'} <ArrowRight size={16} /></Button>
          </Link>
        </div>
      </section>
    </div>
  );
}
