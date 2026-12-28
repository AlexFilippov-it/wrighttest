import { BrowserRouter, Navigate, Route, Routes, useParams } from 'react-router-dom';
import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { ConfigProvider, Spin } from 'antd';
import enUS from 'antd/locale/en_US';
import ruRU from 'antd/locale/ru_RU';
import { useTranslation } from 'react-i18next';
import { wrightTestTheme } from './design-system';
import { AuthProvider, useAuth } from './context/AuthContext';
import AppShell from './shell/AppShell';
import ProjectShell from './shell/ProjectShell';
import { loadInstanceLocale } from './localization/i18n';

const CiPage = lazy(() => import('./pages/CiPage'));
const ApiImportPage = lazy(() => import('./pages/ApiImportPage'));
const LoginPage = lazy(() => import('./pages/LoginPage'));
const DashboardPage = lazy(() => import('./pages/DashboardPage'));
const ProjectsPage = lazy(() => import('./pages/ProjectsPage'));
const ProjectPage = lazy(() => import('./pages/ProjectPage'));
const RunsPage = lazy(() => import('./pages/RunsPage'));
const ScheduleHistoryPage = lazy(() => import('./pages/ScheduleHistoryPage'));
const SuitesPage = lazy(() => import('./pages/SuitesPage'));
const TestEditorPage = lazy(() => import('./pages/TestEditorPage'));
const SharedBlocksPage = lazy(() => import('./pages/SharedBlocksPage'));
const RunResultPage = lazy(() => import('./pages/RunResultPage'));
const RunBatchResultPage = lazy(() => import('./pages/RunBatchResultPage'));
const NotFoundPage = lazy(() => import('./shell/NotFoundPage'));
const InstanceLanguagePage = lazy(() => import('./pages/InstanceLanguagePage'));
const AiProvidersPage = lazy(() => import('./pages/AiProvidersPage'));
const AiWorkspacePage = lazy(() => import('./pages/AiWorkspacePage'));
const SecurityPage = lazy(() => import('./pages/SecurityPage'));
const ConnectionsPage = lazy(() => import('./pages/ConnectionsPage'));
const ProjectVariablesPage = lazy(() => import('./pages/ProjectVariablesPage'));
const SuiteRunResultPage = lazy(() => import('./pages/SuiteRunResultPage'));

function ProtectedRoute({ children }: { children: ReactNode }) {
  const { token, ready } = useAuth();

  if (!ready) return null;
  if (!token) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

function LegacyNotificationsRedirect() {
  const { projectId } = useParams<{ projectId: string }>();
  return <Navigate to={`/projects/${projectId}/alerts`} replace />;
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <LocalizedRoutes />
      </BrowserRouter>
    </AuthProvider>
  );
}

function LocalizedRoutes() {
  const { i18n } = useTranslation();
  const antLocale = i18n.resolvedLanguage?.toLowerCase().startsWith('ru') ? ruRU : enUS;

  useEffect(() => {
    void loadInstanceLocale().catch(() => undefined);
  }, []);

  return (
    <ConfigProvider theme={wrightTestTheme} locale={antLocale}>
      <Suspense fallback={<Spin fullscreen /> }>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route element={<ProtectedRoute><AppShell /></ProtectedRoute>}>
          <Route index element={<Navigate to="/dashboard" replace />} />
          <Route path="dashboard" element={<DashboardPage />} />
          <Route path="ai-workspace" element={<AiWorkspacePage />} />
          <Route path="runs" element={<RunsPage />} />
          <Route path="projects" element={<ProjectsPage />} />
          <Route path="instance/language" element={<InstanceLanguagePage />} />
          <Route path="instance/ai-providers" element={<AiProvidersPage />} />

          <Route path="projects/:projectId" element={<ProjectShell />}>
            <Route index element={<Navigate to="checks" replace />} />
            <Route path="overview" element={<ProjectPage />} />
            <Route path="checks" element={<ProjectPage />} />
            <Route path="api-import" element={<ApiImportPage />} />
            <Route path="shared-blocks" element={<SharedBlocksPage />} />
            <Route path="suites" element={<SuitesPage />} />
            <Route path="suite-runs/:suiteRunId" element={<SuiteRunResultPage />} />
            <Route path="runs" element={<ProjectPage />} />
            <Route path="schedules" element={<ProjectPage />} />
            <Route path="environments" element={<ProjectPage />} />
            <Route path="variables" element={<ProjectVariablesPage />} />
            <Route path="authentication" element={<ProjectPage />} />
            <Route path="connections" element={<ConnectionsPage />} />
            <Route path="ci" element={<CiPage />} />
            <Route path="security" element={<SecurityPage />} />
            <Route path="alerts" element={<ProjectPage />} />
            <Route path="notifications" element={<LegacyNotificationsRedirect />} />
            <Route path="settings" element={<ProjectPage />} />
            <Route path="members" element={<ProjectPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>

          <Route path="schedules/:scheduleId/history" element={<ScheduleHistoryPage />} />
          <Route path="projects/:projectId/tests/new" element={<TestEditorPage />} />
          <Route path="tests/:testId/edit" element={<TestEditorPage />} />
          <Route path="runs/:runId" element={<RunResultPage />} />
          <Route path="run-batches/:batchId" element={<RunBatchResultPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
      </Suspense>
    </ConfigProvider>
  );
}
