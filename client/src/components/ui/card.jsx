import { cn } from '../../lib/utils.js';

export function Card({ className, ...props }) {
  return <div className={cn('rounded-2xl border border-border-soft bg-card', className)} {...props} />;
}

// Subcomponentes usados pelos cards do simulador de trade (dashboard mais denso em dados
// do que os cards de marketing do resto do site, por isso o cabeçalho/conteúdo separados).
export function CardHeader({ className, ...props }) {
  return <div className={cn('flex items-center justify-between gap-3 px-5 pt-4 pb-3', className)} {...props} />;
}
export function CardTitle({ className, ...props }) {
  return <h3 className={cn('text-sm font-semibold text-text-strong tracking-wide', className)} {...props} />;
}
export function CardContent({ className, ...props }) {
  return <div className={cn('px-5 pb-5', className)} {...props} />;
}

// Badge — pílula de rótulo em UMA linha. Tons:
//   neutral → uso geral em fundo claro (categoria, contadores).
//   signal  → níveis/destaques quentes, legível no claro e no escuro.
//   dark    → SOMENTE em superfícies escuras (bg-ink/panel). Em card claro fica
//             ilegível — nesses casos use neutral/pro.
//   pro     → selo PRO universal (claro e escuro, contraste ~7:1). Não criar
//             variações ad-hoc de PRO espalhadas; usar sempre este.
//   success/danger → estados.
// Para vincular `data-[state=active]` ou links, compor com `cn()` por fora.
export function Badge({ className, tone = 'neutral', ...props }) {
  const tones = {
    // Uso geral em fundo claro — tint translúcido + texto escuro p/ contraste.
    neutral: 'bg-accent/10 text-accent-deep border border-accent/20',
    // Nível/categoria — laranja escuro legível no claro; em hero escuro o
    // translúcido mantém leitura sem o bloco marrom sólido anterior.
    signal: 'bg-signal/15 text-[#9A5B0B] border border-signal/30',
    // SOMENTE em superfícies escuras (bg-ink/panel). Em card claro fica
    // ilegível (branco/10 sobre branco) — nesses casos use neutral/pro.
    dark: 'bg-white/10 text-on-dark border border-white/15',
    // PRO — azul escuro sólido com texto branco (~7:1, passa AA normal).
    // Funciona no claro e no escuro. Substitui as 4 variações ad-hoc
    // espalhadas (tone=dark/signal, !bg-accent/20, bg-accent/15).
    pro: 'bg-accent-deep text-white border border-transparent',
    success: 'bg-good/15 text-[#1C7A4C] border border-good/30',
    danger: 'bg-red-500/10 text-red-600 border border-red-500/25',
  };
  return <span className={cn('inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold font-[var(--font-mono)] uppercase tracking-wide', tones[tone], className)} {...props} />;
}
