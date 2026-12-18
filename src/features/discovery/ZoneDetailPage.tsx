import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ExternalLink, SquareParking } from 'lucide-react';
import { useAuth } from '@/app/AuthContext';
import { useIpede } from '@/app/IpedeContext';
import { useOffline } from '@/app/OfflineContext';
import {
  Badge,
  Button,
  Card,
  DemoBadge,
  FreshnessBadge,
  LegalStatusBadge,
  LoadingState,
  SafetyStatusBadge,
  StateBanner,
} from '@/components/ui';
import { buildNavigationUrl, formatDistance, formatIstTimestamp, formatRelativeAge } from '@/domain/geo';
import { STRINGS } from '@/domain/strings';
import { fetchEligibleZones, submitParkCommand } from '@/services/api';

export function ZoneDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user, selectedVehicleType, getOrCreateVehicle } = useAuth();
  const { machine } = useIpede();
  const { refreshQueue } = useOffline();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'info' | 'warning' | 'error'; text: string } | null>(null);

  const zonesQuery = useQuery({
    queryKey: ['eligibleZones', selectedVehicleType, '', machine.lastFix?.lat, machine.lastFix?.lng],
    queryFn: () =>
      fetchEligibleZones({
        vehicleType: selectedVehicleType,
        lat: machine.lastFix?.lat ?? null,
        lng: machine.lastFix?.lng ?? null,
      }),
  });

  const zone = (zonesQuery.data ?? []).find((z) => z.id === id);

  const handlePark = async () => {
    if (!zone) return;
    if (!user) {
      navigate('/auth');
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const vehicle = await getOrCreateVehicle(selectedVehicleType);
      const res = await submitParkCommand(user.id, {
        eventId: crypto.randomUUID(),
        zoneId: zone.id,
        vehicleId: vehicle.id,
        vehicleType: selectedVehicleType,
        source: 'manual',
        observedAt: new Date().toISOString(),
        channel: 'app',
        savedPosition: machine.lastFix
          ? { lat: machine.lastFix.lat, lng: machine.lastFix.lng, accuracyM: machine.lastFix.accuracyM }
          : undefined,
      });
      await refreshQueue();
      if (res.queued) {
        setMessage({ tone: 'warning', text: 'Queued offline — Pending sync until reconnected.' });
      } else {
        void queryClient.invalidateQueries({ queryKey: ['activeSession'] });
        void queryClient.invalidateQueries({ queryKey: ['eligibleZones'] });
        void queryClient.invalidateQueries({ queryKey: ['liveZoneStates'] });
        void queryClient.invalidateQueries({ queryKey: ['publicActiveCounts'] });
        navigate('/session');
      }
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof Error ? err.message : 'Unable to park.' });
    } finally {
      setBusy(false);
    }
  };

  if (zonesQuery.isLoading) return <LoadingState label="Loading zone details..." />;

  if (!zone) {
    return (
      <div className="space-y-4">
        <Link to="/" className="inline-flex items-center gap-1 text-sm font-medium text-[#087F76]">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back to Explore
        </Link>
        <StateBanner
          tone="warning"
          title="Zone unavailable for this vehicle class"
          message="This zone may be closed, outside operating hours, restricted for your selected vehicle category, or not approved."
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <Link to="/" className="inline-flex items-center gap-1 text-sm font-medium text-[#087F76]">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back to Explore
      </Link>

      <Card className="space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-1.5 flex-wrap mb-1">
              <span className="font-mono text-xs font-semibold text-[#526662]">{zone.code}</span>
              {zone.isDemo ? <DemoBadge /> : null}
            </div>
            <h1 className="text-xl font-bold text-[#142B2A]">{zone.name}</h1>
            <p className="text-sm text-[#526662]">{zone.addressHint || zone.area}</p>
          </div>
          <div className="text-right">
            {zone.estimatedAvailable === null ? (
              <p className="text-2xl font-bold text-[#526662]">Unknown</p>
            ) : (
              <p className="text-2xl font-bold text-[#087F76]">~{zone.estimatedAvailable}</p>
            )}
            <p className="text-xs text-[#526662]">of {zone.capacity} capacity</p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <LegalStatusBadge status={zone.legalStatus} />
          <SafetyStatusBadge status={zone.safetyStatus} />
          <FreshnessBadge freshness={zone.freshness} conflict={zone.conflictFlag} />
          <Badge tone="outline">Orientation: {zone.orientation}</Badge>
          {zone.distanceM !== null ? (
            <Badge tone="outline">{formatDistance(zone.distanceM)} straight-line</Badge>
          ) : null}
        </div>

        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm border-t border-[#EFF3F2] pt-3">
          <div>
            <dt className="text-xs text-[#526662]">Operating Hours ({zone.operatingHours.timezone})</dt>
            <dd className="font-medium">
              {zone.operatingHours.always_open
                ? 'Open 24 hours'
                : `${zone.operatingHours.open} – ${zone.operatingHours.close}`}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[#526662]">Verified Baseline Age</dt>
            <dd className="font-medium">
              {formatRelativeAge(zone.baselineObservedAt)} ({formatIstTimestamp(zone.baselineObservedAt)})
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[#526662]">Restrictions</dt>
            <dd className="font-medium">{zone.accessRestrictions || 'Standard parking rules apply'}</dd>
          </div>
          <div>
            <dt className="text-xs text-[#526662]">Approval Reference</dt>
            <dd className="font-mono text-xs">{zone.approvalRef ?? '—'}</dd>
          </div>
        </dl>

        {message ? <StateBanner tone={message.tone} message={message.text} /> : null}

        <div className="flex flex-col sm:flex-row gap-2 pt-2">
          <Button size="lg" className="flex-1" loading={busy} onClick={() => void handlePark()}>
            <SquareParking className="h-5 w-5" aria-hidden="true" />
            {STRINGS.actions.markParked}
          </Button>
          <Link to={`/live?zone=${zone.id}`} className="sm:w-auto w-full">
            <Button variant="secondary" size="lg" className="w-full">
              Live Bay View
            </Button>
          </Link>
          <a
            href={buildNavigationUrl(zone.centroidLat, zone.centroidLng, zone.name)}
            target="_blank"
            rel="noopener noreferrer"
            className="sm:w-auto w-full"
          >
            <Button variant="secondary" size="lg" className="w-full">
              Navigate <ExternalLink className="h-4 w-4" aria-hidden="true" />
            </Button>
          </a>
        </div>

        <p className="text-xs text-[#526662]">{STRINGS.disclaimer}</p>
      </Card>
    </div>
  );
}
