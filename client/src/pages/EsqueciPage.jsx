import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, Loader2, Mail, TriangleAlert } from 'lucide-react';
import { api } from '../api.js';
import { Button } from '../components/ui/button.jsx';
import { Logo } from '../components/Logo.jsx';
import { useSeo } from '../lib/useSeo.js';

export function EsqueciPage() {
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState('idle'); // idle | busy | done
  // 'email' = servidor tem provedor e disparou o e-mail; 'none' = não tem provedor
  // configurado, então nada foi enviado e a tela precisa dizer isso.
  const [delivery, setDelivery] = useState('email');
  const [supportEmail, setSupportEmail] = useState(null);
  useSeo({ title: 'Recuperar senha', path: '/esqueci', noindex: true });

  const submit = async (e) => {
    e.preventDefault();
    setStatus('busy');
    try {
      const res = await api.forgotPassword(email);
      if (res?.delivery) setDelivery(res.delivery);
      if (res?.supportEmail) setSupportEmail(res.supportEmail);
    } catch {
      // Resposta é sempre ok (anti-enumeração) — erro de rede também vira "done".
    } finally {
      setStatus('done');
    }
  };

  return (
    <div className="max-w-sm mx-auto px-6 py-20">
      <Link to="/entrar" className="flex items-center gap-1.5 text-xs font-semibold text-accent-deep mb-8">
        <ArrowLeft size={13} /> Voltar ao login
      </Link>
      <div className="flex items-center gap-2 mb-6"><Logo size={28} /><span className="font-[var(--font-display)] font-bold">iziCripto</span></div>
      <h1 className="text-2xl font-bold">Esqueci a senha</h1>
      {status === 'done' && delivery === 'none' ? (
        <div className="mt-4 rounded-xl bg-signal/10 border border-signal/30 p-4 flex items-start gap-2.5 text-sm">
          <TriangleAlert size={17} className="text-signal shrink-0 mt-0.5" />
          <div>
            O envio de e-mail ainda não está ativo nesta plataforma — nenhuma mensagem foi enviada.
            <div className="text-muted text-xs mt-1">
              {supportEmail ? (
                <>Fale com a gente em <a href={`mailto:${supportEmail}`} className="text-accent-deep font-semibold">{supportEmail}</a> que redefinimos sua senha manualmente.</>
              ) : (
                <>A recuperação de senha por e-mail ainda está sendo configurada. Se você não conseguir entrar, crie uma conta nova por enquanto.</>
              )}
            </div>
          </div>
        </div>
      ) : status === 'done' ? (
        <div className="mt-4 rounded-xl bg-good/10 border border-good/30 p-4 flex items-start gap-2.5 text-sm">
          <CheckCircle2 size={17} className="text-good shrink-0 mt-0.5" />
          <div>
            Se esse e-mail tiver conta, o link de redefinição (válido por 1 hora) foi enviado.
            <div className="text-muted text-xs mt-1">Não achou? Confira o spam.</div>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} className="mt-6 flex flex-col gap-4">
          <p className="text-sm text-muted">Digite o e-mail da conta que enviamos o link.</p>
          <label className="flex flex-col gap-1.5 text-xs font-semibold text-muted">
            E-mail
            <div className="relative">
              <Mail size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
              <input
                type="email" required value={email} onChange={(e) => setEmail(e.target.value)}
                placeholder="voce@email.com"
                className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-border-soft bg-card text-sm text-text-strong focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent"
              />
            </div>
          </label>
          <Button type="submit" size="lg" disabled={status === 'busy'}>
            {status === 'busy' ? <Loader2 size={16} className="animate-spin" /> : null}
            {status === 'busy' ? 'Enviando...' : 'Enviar link'}
          </Button>
        </form>
      )}
    </div>
  );
}
