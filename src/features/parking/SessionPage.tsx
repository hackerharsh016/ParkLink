import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Clock, MapPin, ShieldAlert } from 'lucide-react';
import { useAuth } from '@/app/AuthContext';
import { SetupRequiredBanner } from '@/app/Guards';
import { useIpede } from '@/app/IpedeContext';
import { useOffline } from '@/app/OfflineContext';
import { Badge, Button, Card, EmptyState, LoadingState, StateBanner } from '@/components/ui';
import { formatIstTimestamp } from '@/domain/geo';
import { STRINGS } from '@/domain/strings';
import {
  fetchActiveSession,
  fetchSessionHistory,
  requestSessionCorrection,
  submitLeaveCommand,
} from '@/services/api';

function formatElapsed(startedIso: string, nowMs: number): string {
  const start = Date.parse(startedIso);
  if (Number.isNaN(start)) return '0m';
  const totalSec = Math.max(0, Math.floor((nowMs - start) / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) return `${hrs}h ${mins}m ${secs}s`;
  return `${mins}m ${secs}s`;
}

export function SessionPage() {
  const { configured, user } = useAuth();
  const { machine, stopAssistance, syncServerSession } = useIpede();
  const { refreshQueue } = useOffline();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const widgetLeaveRequested = searchParams.get('widgetAction') === 'leave';

  const [nowMs, setNowMs] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'info' | 'warning' | 'error'; text: string } | null>(null);
  const [correctionText, setCorrectionText] = useState('');
  const [showCorrection, setShowCorrection] = useState(false);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const activeQuery = useQuery({
    queryKey: ['activeSession', user?.id],
    enabled: configured && Boolean(user),
    queryFn: fetchActiveSession,
  });

  const historyQuery = useQuery({
    queryKey: ['sessionHistory', user?.id],
    enabled: configured && Boolean(user),
    queryFn: fetchSessionHistory,
  });

  useEffect(() => {
    if (activeQuery.data !== undefined) {
      syncServerSession(activeQuery.data);
    }
  }, [activeQuery.data, syncServerSession]);

  // Revalidate canonical active session when launched from widget "Leaving"
  useEffect(() => {
    if (!widgetLeaveRequested || !configured || !user) return;
    void activeQuery.refetch();
    setMsg({
      tone: 'info',
      text: 'Opened from Home Screen Widget. Verify your active session and tap Leaving to confirm departure.',
    });
  }, [widgetLeaveRequested, configured, user]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!configured) return <SetupRequiredBanner />;

  if (!user) {
    return (
      <EmptyState
        title="Sign in to view your parking session"
        message="Your active session, saved parking position, and history are private to your account."
        action={
          <Link to="/auth">
            <Button>Sign in</Button>
          </Link>
        }
      />
    );
  }

  const active = activeQuery.data;

  const handleLeave = async () => {
    if (!active) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await submitLeaveCommand(user.id, {
        eventId: crypto.randomUUID(),
        sessionId: active.id,
        observedAt: new Date().toISOString(),
        source: 'manual',
        channel: 'app',
      });
      await refreshQueue();
      if (res.queued) {
        setMsg({ tone: 'warning', text: 'Pending sync: Leaving action queued offline.' });
      } else {
        setMsg({ tone: 'info', text: 'Session closed. Departure recorded once.' });
        void queryClient.invalidateQueries({ queryKey: ['activeSession'] });
        void queryClient.invalidateQueries({ queryKey: ['sessionHistory'] });
        void queryClient.invalidateQueries({ queryKey: ['eligibleZones'] });
        void queryClient.invalidateQueries({ queryKey: ['liveZoneStates'] });
        void queryClient.invalidateQueries({ queryKey: ['publicActiveCounts'] });
        if (widgetLeaveRequested) {
          searchParams.delete('widgetAction');
          setSearchParams(searchParams, { replace: true });
        }
      }
    } catch (err) {
      setMsg({ tone: 'error', text: err instanceof Error ? err.message : 'Unable to leave.' });
    } finally {
      setBusy(false);
    }
  };

  const handleCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!active || correctionText.trim().length < 5) return;
    setBusy(true);
    try {
      await requestSessionCorrection(user.id, active.id, correctionText);
      setCorrectionText('');
      setShowCorrection(false);
      setMsg({ tone: 'info', text: 'Correction request sent to authority operator.' });
    } catch (err) {
      setMsg({ tone: 'error', text: err instanceof Error ? err.message : 'Request failed.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold text-[#142B2A]">Parking Session & History</h1>

      {msg ? <StateBanner tone={msg.tone} message={msg.text} /> : null}

      {activeQuery.isLoading ? (
        <LoadingState label="Loading session..." />
      ) : active ? (
        <Card className="border-[#087F76] space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <Badge tone="teal">Active Session</Badge>
              <h2 className="text-xl font-bold mt-1">
                {active.zone_name ?? active.zone_code ?? 'Authorized Zone'}
              </h2>
              <p className="text-sm text-[#526662]">
                {active.zone_area} • Source: {active.source} • {active.vehicle_type}
              </p>
            </div>
            <div className="text-right">
              <div className="inline-flex items-center gap-1 text-2xl font-bold text-[#087F76] tabular-nums">
                <Clock className="h-5 w-5" aria-hidden="true" />
                {formatElapsed(active.started_at, nowMs)}
              </div>
              <p className="text-xs text-[#526662]">
                Since {formatIstTimestamp(active.started_at)}
              </p>
            </div>
          </div>

          {active.saved_lat !== null && active.saved_lng !== null ? (
            <div className="flex items-center gap-2 text-xs bg-[#F5F8F7] border border-[#D5E1DE] rounded-[10px] p-2.5">
              <MapPin className="h-4 w-4 text-[#087F76] shrink-0" aria-hidden="true" />
              <span>
                Private saved spot: {active.saved_lat.toFixed(5)}, {active.saved_lng.toFixed(5)}
                {active.saved_accuracy_m ? ` (±${Math.round(active.saved_accuracy_m)}m)` : ''}
              </span>
            </div>
          ) : (
            <p className="text-xs text-[#526662]">
              No GPS spot saved (parking recorded manually without location permission).
            </p>
          )}

          <div className="flex flex-col sm:flex-row gap-2">
            <Button variant="danger" size="lg" className="flex-1" loading={busy} onClick={() => void handleLeave()}>
              {STRINGS.actions.leaving}
            </Button>
            {machine.samplingStatus === 'active' ? (
              <Button variant="secondary" size="lg" onClick={() => stopAssistance('Stopped by user.')}>
                Stop Assistance
              </Button>
            ) : null}
          </div>

          <p className="text-xs text-[#526662]">
            Stopping location assistance does not close this active parking session. You can mark
            Leaving even if the zone is later closed.
          </p>

          <div className="pt-2 border-t border-[#EFF3F2]">
            <button
              type="button"
              onClick={() => setShowCorrection(!showCorrection)}
              className="text-xs font-semibold text-[#526662] inline-flex items-center gap-1 hover:text-[#142B2A] cursor-pointer"
            >
              <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
              Report wrong zone or time (correction request)
            </button>

            {showCorrection ? (
              <form onSubmit={handleCorrection} className="mt-2 space-y-2">
                <textarea
                  value={correctionText}
                  onChange={(e) => setCorrectionText(e.target.value)}
                  placeholder="Describe the correction needed (min 5 characters)"
                  rows={2}
                  required
                  minLength={5}
                  className="w-full p-2.5 rounded-[10px] border border-[#D5E1DE] text-sm"
                />
                <Button type="submit" size="sm" loading={busy}>
                  Submit request
                </Button>
              </form>
            ) : null}
          </div>
        </Card>
      ) : (
        <EmptyState
          title="No active parking session"
          message="Find an eligible parking zone on Explore or scan a printed zone QR code to mark Parked."
          action={
            <div className="flex gap-2">
              <Link to="/">
                <Button>Explore zones</Button>
              </Link>
              <Link to="/scan">
                <Button variant="secondary">Scan QR</Button>
              </Link>
            </div>
          }
        />
      )}

      {/* History */}
      <section className="space-y-2">
        <h2 className="text-base font-bold text-[#142B2A]">Recent History</h2>
        {historyQuery.isLoading ? (
          <LoadingState label="Loading history..." />
        ) : (historyQuery.data ?? []).length === 0 ? (
          <p className="text-sm text-[#526662]">No past parking sessions yet.</p>
        ) : (
          <div className="space-y-2">
            {(historyQuery.data ?? []).map((s) => (
              <Card key={s.id} className="flex items-center justify-between gap-2 py-3">
                <div>
                  <p className="font-semibold text-sm">{s.zone_name ?? s.zone_code ?? 'Zone'}</p>
                  <p className="text-xs text-[#526662]">
                    {formatIstTimestamp(s.started_at)}
                    {s.ended_at ? ` → ${formatIstTimestamp(s.ended_at)}` : ' (active)'} •{' '}
                    {s.source} • {s.vehicle_type}
                  </p>
                </div>
                <Badge tone={s.status === 'active' ? 'teal' : 'neutral'}>{s.status}</Badge>
              </Card>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
