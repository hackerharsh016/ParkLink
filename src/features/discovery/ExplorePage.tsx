import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bike,
  Car,
  List,
  Map as MapIcon,
  Navigation,
  QrCode,
  Radio,
  RefreshCw,
  Search,
  SquareParking,
} from 'lucide-react';
import { useAuth } from '@/app/AuthContext';
import { SetupRequiredBanner } from '@/app/Guards';
import { useIpede } from '@/app/IpedeContext';
import { useOffline } from '@/app/OfflineContext';
import { ParkingMap } from '@/components/ParkingMap';
import {
  Badge,
  Button,
  Card,
  DemoBadge,
  EmptyState,
  FreshnessBadge,
  LoadingState,
  StateBanner,
} from '@/components/ui';
import { getRecommendationReason, rankEligibleZones } from '@/domain/fusion';
import { formatDistance, formatRelativeAge } from '@/domain/geo';
import { STRINGS } from '@/domain/strings';
import type { EligibleZone } from '@/domain/types';
import { locationAdapter } from '@/platform';
import {
  fetchActiveNotices,
  fetchActiveSession,
  fetchEligibleZones,
  startSearchSession,
  submitLeaveCommand,
  submitParkCommand,
} from '@/services/api';

export function ExplorePage() {
  const {
    configured,
    user,
    selectedVehicleType,
    setSelectedVehicleType,
    getOrCreateVehicle,
  } = useAuth();
  const {
    machine,
    startAssistance,
    stopAssistance,
    dismissCandidate,
    syncServerSession,
    updateEligibleZones,
    simulationEnabled,
    runSimulatedArrivalTrace,
  } = useIpede();
  const { refreshQueue } = useOffline();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const widgetParkRequested = searchParams.get('widgetAction') === 'park';
  const widgetFixAttemptedRef = useRef(false);

  const [query, setQuery] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [viewMode, setViewMode] = useState<'both' | 'map' | 'list'>('both');
  const [selectedZoneId, setSelectedZoneId] = useState<string | null>(null);
  const [searchSessionId, setSearchSessionId] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [widgetLoc, setWidgetLoc] = useState<{ lat: number; lng: number } | null>(null);
  const [actionMsg, setActionMsg] = useState<{ tone: 'info' | 'error' | 'warning'; text: string } | null>(null);

  const effectiveLat = machine.lastFix?.lat ?? widgetLoc?.lat ?? null;
  const effectiveLng = machine.lastFix?.lng ?? widgetLoc?.lng ?? null;

  // One-shot foreground geolocation when launched from home-screen widget "Mark Parked"
  // (never continuous background tracking; gracefully falls back to manual selection on denial)
  useEffect(() => {
    if (!widgetParkRequested || !configured || widgetFixAttemptedRef.current) return;
    widgetFixAttemptedRef.current = true;

    void (async () => {
      try {
        const perm = await locationAdapter.requestPermission();
        if (perm !== 'granted') {
          setActionMsg({
            tone: 'warning',
            text: 'Location permission denied. Select an eligible parking zone manually and tap Mark Parked to confirm.',
          });
          return;
        }
        const fix = await locationAdapter.getCurrentPosition({ timeoutMs: 8000, enableHighAccuracy: true });
        setWidgetLoc({ lat: fix.lat, lng: fix.lng });
        setActionMsg({
          tone: 'info',
          text: 'Opened from Home Screen Widget. Nearest eligible zone is highlighted — confirm Mark Parked below.',
        });
      } catch {
        setActionMsg({
          tone: 'warning',
          text: 'Unable to fetch current location. Select an eligible zone manually and confirm Mark Parked.',
        });
      }
    })();
  }, [widgetParkRequested, configured]);

  const zonesQuery = useQuery({
    queryKey: ['eligibleZones', selectedVehicleType, submittedQuery, effectiveLat, effectiveLng],
    enabled: configured,
    queryFn: () =>
      fetchEligibleZones({
        vehicleType: selectedVehicleType,
        query: submittedQuery,
        lat: effectiveLat,
        lng: effectiveLng,
      }),
    refetchInterval: 60_000, // Refresh freshness labels periodically even without new events
  });

  const activeSessionQuery = useQuery({
    queryKey: ['activeSession', user?.id],
    enabled: configured && Boolean(user),
    queryFn: fetchActiveSession,
  });

  const noticesQuery = useQuery({
    queryKey: ['notices'],
    enabled: configured,
    queryFn: fetchActiveNotices,
  });

  const rankedZones = useMemo<EligibleZone[]>(() => {
    return rankEligibleZones(zonesQuery.data ?? []);
  }, [zonesQuery.data]);

  useEffect(() => {
    updateEligibleZones(rankedZones);
  }, [rankedZones, updateEligibleZones]);

  useEffect(() => {
    if (activeSessionQuery.data !== undefined) {
      syncServerSession(activeSessionQuery.data);
    }
  }, [activeSessionQuery.data, syncServerSession]);

  const activeSession = activeSessionQuery.data ?? null;
  const selectedZone = rankedZones.find((z) => z.id === selectedZoneId) ?? rankedZones[0] ?? null;

  const handleSearchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittedQuery(query.trim());
    if (user && query.trim()) {
      const sid = await startSearchSession(user.id, query.trim(), selectedVehicleType);
      setSearchSessionId(sid);
    }
  };

  const handleMarkParked = async (
    zone: EligibleZone,
    source: 'manual' | 'ipede_confirmed' = 'manual',
    evidence?: { accuracyM?: number; dwellSeconds?: number; candidateZoneId?: string }
  ) => {
    if (!user) {
      navigate('/auth');
      return;
    }
    setActionBusy(true);
    setActionMsg(null);
    try {
      const vehicle = await getOrCreateVehicle(selectedVehicleType);
      const res = await submitParkCommand(user.id, {
        eventId: crypto.randomUUID(),
        zoneId: zone.id,
        vehicleId: vehicle.id,
        vehicleType: selectedVehicleType,
        source,
        observedAt: new Date().toISOString(),
        channel: source === 'ipede_confirmed' ? 'ipede_prompt' : 'app',
        evidence,
        savedPosition: machine.lastFix
          ? { lat: machine.lastFix.lat, lng: machine.lastFix.lng, accuracyM: machine.lastFix.accuracyM }
          : undefined,
        searchSessionId: searchSessionId ?? undefined,
      });
      await refreshQueue();
      if (res.queued) {
        setActionMsg({
          tone: 'warning',
          text: 'Pending sync: Mark Parked saved offline and will synchronize when reconnected.',
        });
      } else {
        setActionMsg({
          tone: 'info',
          text:
            res.result?.status === 'duplicate'
              ? 'Already marked Parked in this zone (duplicate ignored).'
              : `Confirmed Parked at ${zone.name}.`,
        });
        void queryClient.invalidateQueries({ queryKey: ['activeSession'] });
        void queryClient.invalidateQueries({ queryKey: ['eligibleZones'] });
        void queryClient.invalidateQueries({ queryKey: ['liveZoneStates'] });
        void queryClient.invalidateQueries({ queryKey: ['publicActiveCounts'] });
        void queryClient.invalidateQueries({ queryKey: ['sessionHistory'] });
        if (widgetParkRequested) {
          searchParams.delete('widgetAction');
          setSearchParams(searchParams, { replace: true });
        }
      }
    } catch (err) {
      setActionMsg({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to mark parked.',
      });
    } finally {
      setActionBusy(false);
    }
  };

  const handleLeaving = async (source: 'manual' | 'ipede_confirmed' = 'manual') => {
    if (!user || !activeSession) return;
    setActionBusy(true);
    setActionMsg(null);
    try {
      const res = await submitLeaveCommand(user.id, {
        eventId: crypto.randomUUID(),
        sessionId: activeSession.id,
        observedAt: new Date().toISOString(),
        source,
        channel: source === 'ipede_confirmed' ? 'ipede_prompt' : 'app',
      });
      await refreshQueue();
      if (res.queued) {
        setActionMsg({
          tone: 'warning',
          text: 'Pending sync: Leaving action queued offline.',
        });
      } else {
        setActionMsg({ tone: 'info', text: 'Confirmed Leaving. Thank you for updating ParkLink.' });
        void queryClient.invalidateQueries({ queryKey: ['activeSession'] });
        void queryClient.invalidateQueries({ queryKey: ['eligibleZones'] });
        void queryClient.invalidateQueries({ queryKey: ['liveZoneStates'] });
        void queryClient.invalidateQueries({ queryKey: ['publicActiveCounts'] });
        void queryClient.invalidateQueries({ queryKey: ['sessionHistory'] });
        if (widgetParkRequested) {
          searchParams.delete('widgetAction');
          setSearchParams(searchParams, { replace: true });
        }
      }
    } catch (err) {
      setActionMsg({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to record departure.',
      });
    } finally {
      setActionBusy(false);
    }
  };

  if (!configured) {
    return (
      <div className="space-y-4">
        <SetupRequiredBanner />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <StateBanner tone="warning" message={STRINGS.demoBanner} />

      {/* Notices fetched from backend */}
      {(noticesQuery.data ?? []).slice(0, 2).map((n) => (
        <StateBanner
          key={n.id}
          tone={n.notice_type === 'closure' ? 'error' : 'info'}
          title={n.title}
          message={n.body}
        />
      ))}

      {/* Quick Action Panel — ALWAYS large & one-tap */}
      <Card className="border-[#087F76]/40 bg-white space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-[#526662]">
              {activeSession ? 'Active Parking Session' : 'Quick Parking Action'}
            </p>
            <h1 className="text-lg font-bold text-[#142B2A]">
              {activeSession
                ? `Parked at ${activeSession.zone_name ?? activeSession.zone_code ?? 'Zone'}`
                : selectedZone
                ? `Ready to park at ${selectedZone.name}?`
                : 'Find an eligible side-lane zone'}
            </h1>
          </div>

          <Link to="/scan">
            <Button variant="secondary" size="sm">
              <QrCode className="h-4 w-4" aria-hidden="true" />
              Scan QR
            </Button>
          </Link>
        </div>

        {actionMsg ? <StateBanner tone={actionMsg.tone} message={actionMsg.text} /> : null}

        {activeSession ? (
          <div className="flex flex-col sm:flex-row gap-2">
            <Button
              variant="danger"
              size="lg"
              className="flex-1"
              loading={actionBusy}
              onClick={() => void handleLeaving('manual')}
            >
              {STRINGS.actions.leaving}
            </Button>
            <Link to="/session" className="sm:w-auto w-full">
              <Button variant="secondary" size="lg" className="w-full">
                View Session
              </Button>
            </Link>
          </div>
        ) : (
          <div className="flex flex-col sm:flex-row gap-2">
            <Button
              variant="primary"
              size="lg"
              className="flex-1"
              disabled={!selectedZone}
              loading={actionBusy}
              onClick={() => selectedZone && void handleMarkParked(selectedZone, 'manual')}
            >
              <SquareParking className="h-5 w-5" aria-hidden="true" />
              {selectedZone
                ? `${STRINGS.actions.markParked} — ${selectedZone.code}`
                : STRINGS.actions.markParked}
            </Button>
            {machine.samplingStatus === 'active' ? (
              <Button
                variant="secondary"
                size="lg"
                onClick={() => stopAssistance('Stopped by user.')}
              >
                Stop Assistance
              </Button>
            ) : (
              <Button
                variant="secondary"
                size="lg"
                onClick={() => void startAssistance(rankedZones)}
              >
                <Radio className="h-4 w-4" aria-hidden="true" />
                Start Assistance
              </Button>
            )}
          </div>
        )}

        {/* IPEDE live status strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#526662] pt-1 border-t border-[#EFF3F2]">
          <div className="flex items-center gap-2 flex-wrap">
            <Badge tone={machine.samplingStatus === 'active' ? 'teal' : 'neutral'}>
              IPEDE: {machine.state} ({machine.samplingStatus})
            </Badge>
            {machine.lastFix ? (
              <span>
                Sample ±{Math.round(machine.lastFix.accuracyM)}m •{' '}
                {new Date(machine.lastFix.capturedAt).toLocaleTimeString()}
              </span>
            ) : (
              <span>No GPS required for manual search or QR parking</span>
            )}
          </div>
          {simulationEnabled && !activeSession ? (
            <button
              type="button"
              onClick={() => runSimulatedArrivalTrace(rankedZones)}
              className="text-xs font-semibold text-[#946200] underline cursor-pointer"
            >
              Run SIMULATED trace (demo)
            </button>
          ) : null}
        </div>
        {machine.lastError ? (
          <p className="text-xs text-[#946200]">{machine.lastError}</p>
        ) : null}
      </Card>

      {/* IPEDE Candidate Confirmation Prompt */}
      {machine.candidate ? (
        <Card className="border-[#087F76] bg-[#E6F4F2] space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="font-bold text-sm text-[#065F59]">
              {machine.candidate.kind === 'arrival'
                ? `Possible parking detected: ${machine.candidate.zoneName}`
                : `Possible departure detected: ${machine.candidate.zoneName}`}
            </p>
            {machine.candidate.isSimulated ? <Badge tone="amber">SIMULATED TRACE</Badge> : null}
          </div>
          <p className="text-xs text-[#142B2A]">{machine.candidate.evidenceSummary}</p>
          <p className="text-xs text-[#526662]">
            Explicit confirmation required — IPEDE never mutates occupancy automatically.
          </p>
          <div className="flex gap-2 pt-1">
            {machine.candidate.kind === 'arrival' ? (
              <Button
                size="md"
                loading={actionBusy}
                onClick={() => {
                  const target = rankedZones.find((z) => z.id === machine.candidate?.zoneId);
                  if (target && machine.candidate) {
                    void handleMarkParked(target, 'ipede_confirmed', {
                      accuracyM: machine.candidate.accuracyM,
                      dwellSeconds: machine.candidate.dwellSeconds,
                      candidateZoneId: machine.candidate.zoneId,
                    });
                  }
                  dismissCandidate();
                }}
              >
                Confirm Parked
              </Button>
            ) : (
              <Button
                variant="danger"
                size="md"
                loading={actionBusy}
                onClick={() => {
                  void handleLeaving('ipede_confirmed');
                  dismissCandidate();
                }}
              >
                Confirm Leaving
              </Button>
            )}
            <Button variant="secondary" size="md" onClick={dismissCandidate}>
              Dismiss
            </Button>
          </div>
        </Card>
      ) : null}

      {/* Search & Vehicle Filters */}
      <div className="flex flex-col md:flex-row gap-2">
        <form onSubmit={handleSearchSubmit} className="flex-1 flex gap-2">
          <div className="relative flex-1">
            <Search
              className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#526662]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search Sitabuldi, Dharampeth, Sadar, or lane..."
              aria-label="Search parking area or zone"
              className="w-full min-h-[48px] pl-10 pr-3 rounded-[12px] border border-[#D5E1DE] bg-white text-sm"
            />
          </div>
          <Button type="submit" variant="primary">
            Search
          </Button>
        </form>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setSelectedVehicleType('car')}
            className={`min-h-[48px] px-3 rounded-[12px] border text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
              selectedVehicleType === 'car'
                ? 'bg-[#087F76] text-white border-[#087F76]'
                : 'bg-white text-[#142B2A] border-[#D5E1DE]'
            }`}
          >
            <Car className="h-4 w-4" aria-hidden="true" /> Car
          </button>
          <button
            type="button"
            onClick={() => setSelectedVehicleType('two_wheeler')}
            className={`min-h-[48px] px-3 rounded-[12px] border text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
              selectedVehicleType === 'two_wheeler'
                ? 'bg-[#087F76] text-white border-[#087F76]'
                : 'bg-white text-[#142B2A] border-[#D5E1DE]'
            }`}
          >
            <Bike className="h-4 w-4" aria-hidden="true" /> 2-Wheeler
          </button>
        </div>
      </div>

      {/* Quick Area Chips + View Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {['', ...STRINGS.areas].map((area) => (
            <button
              key={area || 'all'}
              type="button"
              onClick={() => {
                setQuery(area);
                setSubmittedQuery(area);
              }}
              className={`px-3 py-1.5 rounded-full text-xs font-medium border cursor-pointer ${
                submittedQuery === area
                  ? 'bg-[#142B2A] text-white border-[#142B2A]'
                  : 'bg-white text-[#526662] border-[#D5E1DE] hover:bg-[#EFF3F2]'
              }`}
            >
              {area || 'All areas'}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1">
          <Button variant="ghost" size="sm" onClick={() => void zonesQuery.refetch()}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Refresh
          </Button>
          <button
            type="button"
            aria-label="Map view"
            onClick={() => setViewMode(viewMode === 'map' ? 'both' : 'map')}
            className={`p-2 rounded-lg border cursor-pointer ${
              viewMode !== 'list' ? 'bg-[#E6F4F2] border-[#087F76] text-[#065F59]' : 'bg-white border-[#D5E1DE]'
            }`}
          >
            <MapIcon className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="List view"
            onClick={() => setViewMode(viewMode === 'list' ? 'both' : 'list')}
            className={`p-2 rounded-lg border cursor-pointer ${
              viewMode !== 'map' ? 'bg-[#E6F4F2] border-[#087F76] text-[#065F59]' : 'bg-white border-[#D5E1DE]'
            }`}
          >
            <List className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Map */}
      {viewMode !== 'list' ? (
        <ParkingMap
          zones={rankedZones.map((z) => ({
            id: z.id,
            code: z.code,
            name: z.name,
            geojson: z.geojson,
            centroidLat: z.centroidLat,
            centroidLng: z.centroidLng,
            freshness: z.freshness,
            legalStatus: z.legalStatus,
            availableLabel:
              z.estimatedAvailable === null
                ? 'Unknown'
                : `${z.estimatedAvailable}/${z.capacity} est. free`,
          }))}
          selectedZoneId={selectedZone?.id ?? null}
          onSelectZone={(id) => setSelectedZoneId(id)}
          userPosition={
            machine.lastFix ? { lat: machine.lastFix.lat, lng: machine.lastFix.lng } : null
          }
          heightClass="h-64 md:h-80"
        />
      ) : null}

      {/* Zone List */}
      {zonesQuery.isLoading ? (
        <LoadingState label="Finding eligible parking zones..." />
      ) : zonesQuery.isError ? (
        <StateBanner
          tone="error"
          title="Could not load parking zones"
          message={
            zonesQuery.error instanceof Error
              ? zonesQuery.error.message
              : 'Network or database error.'
          }
          action={
            <Button variant="secondary" size="sm" onClick={() => void zonesQuery.refetch()}>
              Retry
            </Button>
          }
        />
      ) : rankedZones.length === 0 ? (
        <EmptyState
          title="No eligible zones match your search"
          message="Closed, prohibited, unsafe, candidate and unverified zones are automatically excluded. Try clearing the search filter."
          action={
            <Button
              variant="secondary"
              onClick={() => {
                setQuery('');
                setSubmittedQuery('');
              }}
            >
              Show all areas
            </Button>
          }
        />
      ) : viewMode !== 'map' ? (
        <div className="grid gap-3 md:grid-cols-2">
          {rankedZones.map((zone) => {
            const isSelected = selectedZone?.id === zone.id;
            return (
              <Card
                key={zone.id}
                className={`space-y-2.5 transition-colors ${
                  isSelected ? 'border-[#087F76] ring-1 ring-[#087F76]/30' : ''
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-mono text-xs font-semibold text-[#526662]">
                        {zone.code}
                      </span>
                      {zone.isDemo ? <DemoBadge /> : null}
                    </div>
                    <h2 className="font-bold text-base text-[#142B2A]">{zone.name}</h2>
                    <p className="text-xs text-[#526662]">{zone.area}</p>
                  </div>

                  <div className="text-right shrink-0">
                    {zone.estimatedAvailable === null ? (
                      <p className="text-lg font-bold text-[#526662]">Unknown</p>
                    ) : (
                      <p
                        className={`text-lg font-bold ${
                          zone.estimatedAvailable > 0 ? 'text-[#087F76]' : 'text-[#B42318]'
                        }`}
                      >
                        ~{zone.estimatedAvailable}{' '}
                        <span className="text-xs font-normal text-[#526662]">
                          / {zone.capacity} est.
                        </span>
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <FreshnessBadge freshness={zone.freshness} conflict={zone.conflictFlag} />
                  <Badge tone="outline">
                    Baseline: {formatRelativeAge(zone.baselineObservedAt)}
                  </Badge>
                  {zone.distanceM !== null ? (
                    <Badge tone="outline">
                      <Navigation className="h-3 w-3" aria-hidden="true" />
                      {formatDistance(zone.distanceM)} (straight-line)
                    </Badge>
                  ) : null}
                </div>

                <p className="text-xs text-[#526662]">{getRecommendationReason(zone)}</p>

                <div className="flex gap-2 pt-1">
                  <Button
                    variant={isSelected ? 'primary' : 'secondary'}
                    size="sm"
                    className="flex-1"
                    onClick={() => setSelectedZoneId(zone.id)}
                  >
                    {isSelected ? 'Selected' : 'Select zone'}
                  </Button>
                  <Link to={`/zone/${zone.id}`}>
                    <Button variant="ghost" size="sm">
                      Details
                    </Button>
                  </Link>
                </div>
              </Card>
            );
          })}
        </div>
      ) : null}

      <p className="text-xs text-[#526662] text-center pt-2">{STRINGS.disclaimer}</p>
    </div>
  );
}
