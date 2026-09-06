import { createContext, useContext, useEffect, useState } from 'react';
import { api, tokenStorage } from './api.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!tokenStorage.get()) { setLoading(false); return; }
    // Só derruba a sessão quando o servidor de fato rejeita o token (401/404) — uma
    // falha de rede passageira (aba abrindo rápido, backend acordando no free tier,
    // um blip qualquer) não pode apagar o login do usuário silenciosamente.
    api.me().then(setUser).catch((err) => {
      if (err.status === 401 || err.status === 404) tokenStorage.clear();
    }).finally(() => setLoading(false));
  }, []);

  const login = async (email, password) => {
    const { token, user } = await api.login({ email, password });
    tokenStorage.set(token);
    setUser(user);
    return user;
  };

  const register = async (email, password, name, profile) => {
    const { token, user } = await api.register({ email, password, name, profile });
    tokenStorage.set(token);
    setUser(user);
    return user;
  };

  const logout = () => {
    tokenStorage.clear();
    setUser(null);
  };

  const refresh = () => api.me().then(setUser).catch(() => {});

  // Pós-pagamento: troca o JWT pelo recém-emitido (plano atualizado) e recarrega
  // o usuário — sem isso o token antigo segue dizendo plan:free e o Pro não abre.
  const refreshSession = async () => {
    const { token } = await api.refreshToken();
    tokenStorage.set(token);
    const user = await api.me();
    setUser(user);
    return user;
  };

  return (
    <AuthContext.Provider value={{ user, loading, login, register, logout, refresh, refreshSession }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
