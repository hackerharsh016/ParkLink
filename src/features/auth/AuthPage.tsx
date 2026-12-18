import { useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { MapPin } from 'lucide-react';
import { useAuth } from '@/app/AuthContext';
import { SetupRequiredBanner } from '@/app/Guards';
import { Button, Card, DemoBadge, StateBanner } from '@/components/ui';
import { sanitizeInternalNextPath } from '@/features/widget/deepLinks';

export function AuthPage() {
  const { configured, signIn, signUp } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const rawNext = searchParams.get('next');
  const hasExplicitNext = Boolean(rawNext);
  const nextPath = sanitizeInternalNextPath(rawNext);
  const widgetAction = searchParams.get('widgetAction');
  const postLoginUrl =
    widgetAction === 'park' || widgetAction === 'leave'
      ? `${nextPath}?widgetAction=${widgetAction}`
      : nextPath;
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (!configured) {
    return (
      <div className="max-w-lg mx-auto py-8 px-4 space-y-4">
        <SetupRequiredBanner />
      </div>
    );
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setSubmitting(true);
    try {
      if (mode === 'signin') {
        const loadedProfile = await signIn(email, password);
        const isAuthRole =
          loadedProfile?.role === 'operator' || loadedProfile?.role === 'admin';
        // Land operators/admins directly in the Authority Portal unless redirected from a widget/deep link
        if (isAuthRole && !hasExplicitNext && !widgetAction) {
          navigate('/authority', { replace: true });
        } else {
          navigate(postLoginUrl, { replace: true });
        }
      } else {
        await signUp(email, password, displayName);
        setNotice(
          'Account created with citizen role. Check your email if confirmation is enabled, or sign in now.'
        );
        setMode('signin');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-md mx-auto py-8 space-y-4">
      <div className="text-center space-y-1">
        <div className="inline-flex items-center gap-2 text-[#087F76] font-bold text-2xl">
          <MapPin className="h-6 w-6" aria-hidden="true" />
          ParkLink
        </div>
        <div className="flex justify-center">
          <DemoBadge />
        </div>
        <p className="text-sm text-[#526662]">
          Sign in to park, scan zone QRs, save your spot, or manage zones as an authority operator.
        </p>
      </div>

      <Card className="space-y-4">
        <div className="grid grid-cols-2 gap-1 p-1 bg-[#EFF3F2] rounded-[10px]">
          <button
            type="button"
            onClick={() => setMode('signin')}
            className={`py-2 rounded-[8px] text-sm font-semibold cursor-pointer ${
              mode === 'signin' ? 'bg-white text-[#142B2A] shadow-xs' : 'text-[#526662]'
            }`}
          >
            Sign in
          </button>
          <button
            type="button"
            onClick={() => setMode('signup')}
            className={`py-2 rounded-[8px] text-sm font-semibold cursor-pointer ${
              mode === 'signup' ? 'bg-white text-[#142B2A] shadow-xs' : 'text-[#526662]'
            }`}
          >
            Create account
          </button>
        </div>

        {error ? <StateBanner tone="error" message={error} /> : null}
        {notice ? <StateBanner tone="info" message={notice} /> : null}

        <form onSubmit={handleSubmit} className="space-y-3">
          {mode === 'signup' ? (
            <div>
              <label htmlFor="auth-name" className="block text-sm font-medium mb-1">
                Display name
              </label>
              <input
                id="auth-name"
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="e.g. Aarav"
                className="w-full min-h-[48px] px-3 rounded-[10px] border border-[#D5E1DE] bg-white text-sm"
              />
            </div>
          ) : null}

          <div>
            <label htmlFor="auth-email" className="block text-sm font-medium mb-1">
              Email address
            </label>
            <input
              id="auth-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="driver@example.com"
              className="w-full min-h-[48px] px-3 rounded-[10px] border border-[#D5E1DE] bg-white text-sm"
            />
          </div>

          <div>
            <label htmlFor="auth-password" className="block text-sm font-medium mb-1">
              Password
            </label>
            <input
              id="auth-password"
              type="password"
              required
              minLength={6}
              autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Minimum 6 characters"
              className="w-full min-h-[48px] px-3 rounded-[10px] border border-[#D5E1DE] bg-white text-sm"
            />
          </div>

          <Button type="submit" className="w-full" size="lg" loading={submitting}>
            {mode === 'signin' ? 'Sign in to ParkLink' : 'Create citizen account'}
          </Button>
        </form>

        <p className="text-xs text-[#526662] text-center">
          Roles are managed exclusively on the server. New accounts start as{' '}
          <strong>citizen</strong>.
        </p>
      </Card>
    </div>
  );
}
