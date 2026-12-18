import { Navigate, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from './AuthContext';
import { Button, Card, LoadingState } from '@/components/ui';

export function SetupRequiredBanner() {
  return (
    <Card className="border-[#F0D395] bg-[#FEF6E4] text-[#5C3D00] space-y-2">
      <h2 className="font-bold text-base">Backend Connection Required</h2>
      <p className="text-sm">
        ParkLink does not silently substitute fake backend data. Configure{' '}
        <code className="bg-white/70 px-1.5 py-0.5 rounded text-xs">VITE_SUPABASE_URL</code> and{' '}
        <code className="bg-white/70 px-1.5 py-0.5 rounded text-xs">
          VITE_SUPABASE_PUBLISHABLE_KEY
        </code>{' '}
        in your local <code className="bg-white/70 px-1.5 py-0.5 rounded text-xs">.env</code> file
        (see <code className="bg-white/70 px-1.5 py-0.5 rounded text-xs">.env.example</code>), apply
        migrations from <code className="bg-white/70 px-1.5 py-0.5 rounded text-xs">supabase/migrations/</code>,
        and restart the dev server.
      </p>
      <p className="text-xs">
        Note: You can still inspect the clearly labeled frontend-only IoT mock demo at{' '}
        <a href="/authority/iot-preview" className="underline font-semibold">
          /authority/iot-preview
        </a>
        .
      </p>
    </Card>
  );
}

export function RequireAuthority() {
  const { configured, loading, profileLoading, user, isAuthority } = useAuth();
  const navigate = useNavigate();

  if (!configured) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-[#F5F8F7]">
        <div className="max-w-lg w-full">
          <SetupRequiredBanner />
        </div>
      </div>
    );
  }

  if (loading || (user && profileLoading)) {
    return <LoadingState label="Checking authority permissions..." />;
  }
  if (!user) return <Navigate to="/auth" replace />;

  if (!isAuthority) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-[#F5F8F7]">
        <Card className="max-w-md w-full text-center space-y-3">
          <h1 className="text-lg font-bold text-[#B42318]">Access Restricted</h1>
          <p className="text-sm text-[#526662]">
            The Authority Portal requires an <strong>operator</strong> or <strong>admin</strong> role
            assigned by the backend. Citizens cannot access authority tools or self-assign roles.
          </p>
          <Button onClick={() => navigate('/', { replace: true })}>Return to Citizen View</Button>
        </Card>
      </div>
    );
  }

  return <Outlet />;
}
