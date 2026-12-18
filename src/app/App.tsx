import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { AuthProvider } from './AuthContext';
import { RequireAuthority } from './Guards';
import { IpedeProvider } from './IpedeContext';
import { AuthorityLayout, CitizenLayout } from './Layouts';
import { OfflineProvider } from './OfflineContext';
import { AuthPage } from '@/features/auth/AuthPage';
import { ExplorePage } from '@/features/discovery/ExplorePage';
import { ZoneDetailPage } from '@/features/discovery/ZoneDetailPage';
import { SessionPage } from '@/features/parking/SessionPage';
import { ScanQrPage } from '@/features/qr/ScanQrPage';
import { SettingsPage } from '@/features/settings/SettingsPage';
import { NotificationBridge } from '@/features/notifications/NotificationBridge';
import { WidgetBridge } from '@/features/widget/WidgetBridge';
import { AuthorityOverviewPage } from '@/features/authority/OverviewPage';
import { AuthorityZonesPage } from '@/features/authority/ZonesPage';
import { AuthorityObservationsPage } from '@/features/authority/ObservationsPage';
import { AuthorityAnalyticsPage } from '@/features/authority/AnalyticsPage';
import { AuthorityNoticesPage } from '@/features/authority/NoticesPage';
import { AuthorityAuditPage } from '@/features/authority/AuditPage';
import { IotDemoPage } from '@/features/iot-demo/IotDemoPage';
import { LiveParkingPage } from '@/features/live-parking/LiveParkingPage';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: 1,
      refetchOnWindowFocus: true,
    },
  },
});

export function App() {
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <OfflineProvider>
            <IpedeProvider>
              <BrowserRouter>
                <NotificationBridge />
                <WidgetBridge />
                <Routes>
                  {/* Citizen Application */}
                  <Route element={<CitizenLayout />}>
                    <Route path="/" element={<ExplorePage />} />
                    <Route path="/search" element={<ExplorePage />} />
                    <Route path="/live" element={<LiveParkingPage mode="citizen" />} />
                    <Route path="/zone/:id" element={<ZoneDetailPage />} />
                    <Route path="/session" element={<SessionPage />} />
                    <Route path="/history" element={<SessionPage />} />
                    <Route path="/scan" element={<ScanQrPage />} />
                    <Route path="/settings" element={<SettingsPage />} />
                    <Route path="/auth" element={<AuthPage />} />
                    {/* Read-only preview of frontend-only mock IoT UI even before Supabase setup */}
                    <Route path="/authority/iot-preview" element={<IotDemoPage />} />
                  </Route>

                  {/* Role-Gated Authority Portal */}
                  <Route element={<RequireAuthority />}>
                    <Route path="/authority" element={<AuthorityLayout />}>
                      <Route index element={<AuthorityOverviewPage />} />
                      <Route path="live" element={<LiveParkingPage mode="authority" />} />
                      <Route path="zones" element={<AuthorityZonesPage />} />
                      <Route path="observations" element={<AuthorityObservationsPage />} />
                      <Route path="analytics" element={<AuthorityAnalyticsPage />} />
                      <Route path="notices" element={<AuthorityNoticesPage />} />
                      <Route path="audit" element={<AuthorityAuditPage />} />
                      <Route path="iot" element={<IotDemoPage />} />
                    </Route>
                  </Route>

                  <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
              </BrowserRouter>
            </IpedeProvider>
          </OfflineProvider>
        </AuthProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}
