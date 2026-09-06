import { lazy, Suspense } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './AuthContext.jsx';
import { Layout } from './components/Layout.jsx';
import { ProtectedRoute } from './components/ProtectedRoute.jsx';
import { HomePage, PainelPage } from './pages/HomePage.jsx';
import { CatalogPage } from './pages/CatalogPage.jsx';
import { CourseDetailPage } from './pages/CourseDetailPage.jsx';
import { LessonPage } from './pages/LessonPage.jsx';
import { GlossaryPage } from './pages/GlossaryPage.jsx';
import { CommunityPage } from './pages/CommunityPage.jsx';
import { PricingPage } from './pages/PricingPage.jsx';
import { LoginPage } from './pages/LoginPage.jsx';
import { RegisterPage } from './pages/RegisterPage.jsx';
import { EsqueciPage } from './pages/EsqueciPage.jsx';
import { RedefinirPage } from './pages/RedefinirPage.jsx';
import { ContaPage } from './pages/ContaPage.jsx';
import { NotFoundPage } from './pages/NotFoundPage.jsx';

// Rotas pesadas (puxam recharts/lightweight-charts) em chunks separados —
// o bundle inicial ficava em ~1MB com tudo estático. Marketing/catálogo
// continuam eager p/ primeira pintura rápida.
const SimuladorPage = lazy(() => import('./pages/SimuladorPage.jsx').then((m) => ({ default: m.SimuladorPage })));
const AdminListPage = lazy(() => import('./pages/AdminListPage.jsx').then((m) => ({ default: m.AdminListPage })));
const AdminCourseEditorPage = lazy(() => import('./pages/AdminCourseEditorPage.jsx').then((m) => ({ default: m.AdminCourseEditorPage })));

function RouteFallback() {
  return <div className="max-w-6xl mx-auto px-6 py-24 text-center text-muted text-sm">Carregando…</div>;
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route element={<Layout />}>
            <Route path="/" element={<HomePage />} />
            <Route path="/cursos" element={<CatalogPage />} />
            <Route path="/cursos/:courseId" element={<CourseDetailPage />} />
            <Route path="/cursos/:courseId/aulas/:lessonId" element={<LessonPage />} />
            <Route path="/glossario" element={<GlossaryPage />} />
            <Route path="/comunidade" element={<CommunityPage />} />
            <Route path="/precos" element={<PricingPage />} />
            <Route path="/entrar" element={<LoginPage />} />
            <Route path="/registrar" element={<RegisterPage />} />
            <Route path="/esqueci" element={<EsqueciPage />} />
            <Route path="/redefinir/:token" element={<RedefinirPage />} />

            <Route element={<ProtectedRoute />}>
              <Route path="/painel" element={<PainelPage />} />
              <Route path="/simulador" element={<SimuladorPage />} />
              <Route path="/conta" element={<ContaPage />} />
            </Route>

            <Route element={<ProtectedRoute role="admin" />}>
              <Route path="/admin" element={<AdminListPage />} />
              <Route path="/admin/cursos/:courseId" element={<AdminCourseEditorPage />} />
            </Route>

            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
        </Suspense>
      </BrowserRouter>
    </AuthProvider>
  );
}
