import { useEffect, useLayoutEffect, useState, type ReactNode } from 'react';
import { createBrowserRouter, createRoutesFromElements, Link, Navigate, Outlet, Route, RouterProvider, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { useEmailAuth } from './lib/useEmailAuth';
import { getPageTitle } from './lib/pageTitle';
import { trackPageView } from './lib/telemetry';
import { lazyPage } from './lib/lazyPage';
import { AppLayout, PageFrame } from './pages/AppLayout';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage';
import { LoginPage } from './pages/LoginPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { PublicSmartLinkPage } from './pages/PublicSmartLinkPage';
import { RegisterPage } from './pages/RegisterPage';
import { ResetPasswordPage } from './pages/ResetPasswordPage';
import { webExtension } from './webExtension';
import { buildReportTabSearch, reportTabs, resolveReportTabFromSearchParams } from './lib/reportTabs';

const AudiencePage = lazyPage(() => import('./pages/AudiencePage').then((module) => module.AudiencePage));
const ConversationsPage = lazyPage(() => import('./pages/ConversationsPage').then((module) => module.ConversationsPage));
const InsightsPage = lazyPage(() => import('./pages/InsightsPage').then((module) => module.InsightsPage));
const IntegrationsPage = lazyPage(() => import('./pages/IntegrationsPage').then((module) => module.IntegrationsPage));
const PersonProfilePage = lazyPage(() => import('./pages/PersonProfilePage').then((module) => module.PersonProfilePage));
const ReportsPage = lazyPage(() => import('./pages/ReportsPage').then((module) => module.ReportsPage));
const SmartLinkPagesPage = lazyPage(() => import('./pages/SmartLinkPagesPage').then((module) => module.SmartLinkPagesPage));
const SettingsPage = lazyPage(() => import('./pages/SettingsPage').then((module) => module.SettingsPage));

const reportTabRoutes = reportTabs.map((tab) => tab.id);

function ReportsDefaultRedirect() {
  const location = useLocation();
  const searchParams = new URLSearchParams(location.search);
  const reportTab = resolveReportTabFromSearchParams(searchParams);
  const search = buildReportTabSearch(searchParams);

  return <Navigate to={{ hash: location.hash, pathname: `/app/reports/${reportTab}`, search }} replace />;
}

function SignedIn({ children }: { children: ReactNode }) {
  const { token, loading, loadingMessage } = useAuth();
  const location = useLocation();

  if (loading) {
    return <div className="loading-screen">{loadingMessage}</div>;
  }

  if (!token) {
    return <Navigate to="/login" replace state={{ from: `${location.pathname}${location.search}${location.hash}` }} />;
  }

  return children;
}

function RootRedirect() {
  const { token, loading, loadingMessage } = useAuth();

  if (loading) {
    return <div className="loading-screen">{loadingMessage}</div>;
  }

  return <Navigate to={token ? '/app/insights' : '/login'} replace />;
}

function RouteEffects() {
  const location = useLocation();

  useLayoutEffect(() => {
    window.scrollTo({ left: 0, top: 0 });
  }, [location.pathname]);

  useEffect(() => {
    document.title = getPageTitle(location.pathname);
    trackPageView(location.pathname);
  }, [location.pathname]);

  return null;
}

function EmailAuthRoute({ children, registration = false }: { children: ReactNode; registration?: boolean }) {
  const available = useEmailAuth();
  if (available === null) return <div className="loading-screen" role="status">Checking account options…</div>;
  if (available) return children;

  return (
    <main className="auth-shell">
      <section className="auth-card">
        <h1>{registration ? 'Registration unavailable' : 'Password reset unavailable'}</h1>
        <p>Contact your AdPulse operator for {registration ? 'account access' : 'help resetting your password'}.</p>
        <p>Operators can manage local accounts with the account CLI. To enable email account actions, configure Mailgun and rebuild with VITE_ADPULSE_EMAIL_AUTH_ENABLED=true.</p>
        <Link to="/login">Back to sign in</Link>
      </section>
    </main>
  );
}

function RouteRoot() {
  return <><RouteEffects /><Outlet /></>;
}

function AuthenticatedRoutes() {
  return <AuthProvider><Outlet /></AuthProvider>;
}

/** Decided once, before the integrations page can use up the code of a sign-in that belongs to a page of an edition. */
function IntegrationsRoute() {
  const { search } = useLocation();
  const target = webExtension().resolveIntegrationCallback?.(new URLSearchParams(search));
  return target ? <Navigate replace to={target} /> : <IntegrationsPage />;
}

function createAppRouter() {
  return createBrowserRouter(createRoutesFromElements(
    <Route element={<RouteRoot />}>
      <Route element={<PublicSmartLinkPage />} path="/p" />
      <Route element={<PublicSmartLinkPage />} path="/p/:pageSlug" />
      <Route element={<PublicSmartLinkPage />} path="/p/*" />
      <Route element={<PublicSmartLinkPage />} path="/s" />
      <Route element={<PublicSmartLinkPage />} path="/s/:pageSlug" />
      <Route element={<PublicSmartLinkPage />} path="/s/*" />
      <Route element={<AuthenticatedRoutes />}>
        <Route element={<RootRedirect />} path="/" />
        <Route element={<LoginPage />} path="/login" />
        <Route element={<EmailAuthRoute registration><RegisterPage /></EmailAuthRoute>} path="/register" />
        <Route element={<EmailAuthRoute><ForgotPasswordPage /></EmailAuthRoute>} path="/forgot-password" />
        <Route element={<EmailAuthRoute><ResetPasswordPage /></EmailAuthRoute>} path="/auth/reset-password/:uidb64/:token" />
        <Route element={<EmailAuthRoute><ResetPasswordPage /></EmailAuthRoute>} path="/reset-password/:uidb64/:token" />
        {(webExtension().memberRoutes ?? []).map(({ element, path }) => (
          <Route element={<SignedIn><PageFrame>{element}</PageFrame></SignedIn>} key={path} path={`/${path}`} />
        ))}
        <Route element={<SignedIn><AppLayout /></SignedIn>} path="/app">
          <Route element={<Navigate to="insights" replace />} index />
          <Route element={<AudiencePage />} path="audience" />
          <Route element={<ConversationsPage />} path="conversations" />
          <Route element={<InsightsPage />} path="insights" />
          <Route element={<IntegrationsRoute />} path="integrations" />
          <Route element={<Navigate to="/app/insights" replace />} path="overview" />
          <Route element={<PersonProfilePage />} path="people/:personId" />
          <Route element={<SmartLinkPagesPage />} path="pages" />
          <Route element={<ReportsDefaultRedirect />} path="reports" />
          {reportTabRoutes.map((reportTab) => (
            <Route element={<ReportsPage />} key={reportTab} path={`reports/${reportTab}`} />
          ))}
          <Route element={<SettingsPage />} path="settings" />
          {webExtension().appRoutes.map(({ element, path }) => <Route element={element} key={path} path={path} />)}
          <Route element={<NotFoundPage />} path="*" />
        </Route>
        <Route element={<NotFoundPage />} path="*" />
      </Route>
    </Route>,
  ));
}

export default function App() {
  const [router, setRouter] = useState<ReturnType<typeof createAppRouter>>();
  useEffect(() => {
    const nextRouter = createAppRouter();
    setRouter(nextRouter);
    return () => nextRouter.dispose();
  }, []);
  return router ? <RouterProvider router={router} /> : null;
}
