import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext.tsx';
import { StudioProvider } from './context/StudioContext.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { AppShell } from './components/AppShell.tsx';
import { ToastContainer } from './components/ToastContainer.tsx';
import { TempProviderModal } from './components/TempProviderModal.tsx';
import { DashboardPage } from './pages/DashboardPage.tsx';
import { ExploreTrendingPage } from './pages/ExploreTrendingPage.tsx';
import { CreateReviewPage } from './pages/CreateReviewPage.tsx';
import { ReviewConfigPage } from './pages/ReviewConfigPage.tsx';
import { ScriptEditorPage } from './pages/ScriptEditorPage.tsx';
import { SceneBreakdownPage } from './pages/SceneBreakdownPage.tsx';
import { PromptStudioPage } from './pages/PromptStudioPage.tsx';
import { DownloadPromptsPage } from './pages/DownloadPromptsPage.tsx';
import { VideoUploadPage } from './pages/VideoUploadPage.tsx';
import { TimelineEditorPage } from './pages/TimelineEditorPage.tsx';
import { FinalExportPage } from './pages/FinalExportPage.tsx';
import { MyProjectsPage } from './pages/MyProjectsPage.tsx';
import { AIProvidersPage } from './pages/AIProvidersPage.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';
import { HostTemplatePage } from './pages/HostTemplatePage.tsx';
import { CombineVideoPage } from './pages/CombineVideoPage.tsx';

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <StudioProvider>
          <BrowserRouter>
            <AppShell>
              <Routes>
                <Route path="/" element={<DashboardPage />} />
                <Route path="/trending" element={<ExploreTrendingPage />} />
                <Route path="/create" element={<CreateReviewPage />} />
                <Route path="/projects" element={<MyProjectsPage />} />
                <Route path="/host-template" element={<HostTemplatePage />} />
                <Route path="/providers" element={<AIProvidersPage />} />
                <Route path="/settings" element={<SettingsPage />} />
                <Route path="/studio/config" element={<ReviewConfigPage />} />
                <Route path="/studio/script" element={<ScriptEditorPage />} />
                <Route path="/studio/scenes" element={<SceneBreakdownPage />} />
                <Route path="/studio/prompts" element={<PromptStudioPage />} />
                <Route path="/studio/download" element={<DownloadPromptsPage />} />
                <Route path="/studio/combine" element={<CombineVideoPage />} />
                <Route path="/studio/uploads" element={<VideoUploadPage />} />
                <Route path="/studio/timeline" element={<TimelineEditorPage />} />
                <Route path="/studio/export" element={<FinalExportPage />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </AppShell>
            <ToastContainer />
            <TempProviderModal listenForQuotaEvents />
          </BrowserRouter>
        </StudioProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}
