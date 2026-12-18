import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Bike, Car, Clock, RefreshCw, SquareParking, Users } from 'lucide-react';
import { useAuth } from '@/app/AuthContext';
import { SetupRequiredBanner } from '@/app/Guards';
import {
  Badge,
  Button,
  Card,
  DemoBadge,
  EmptyState,
  FreshnessBadge,
  LegalStatusBadge,
  LoadingState,
  SafetyStatusBadge,
  StateBanner,
} from '@/components/ui';
import { computeFreshness } from '@/domain/fusion';
import { formatIstTimestamp, formatRelativeAge } from '@/domain/geo';
import { STRINGS } from '@/domain/strings';
import type {
  AuthorityZone,
  EligibleZone,
  FreshnessStatus,
  ParkingSession,
  VehicleType,
} from '@/domain/types';
import {
  fetchActiveSession,
  fetchAllZonesAuthority,
  fetchEligibleZones,
  fetchPublicActiveSessionCounts,
  fetchPublicZoneStates,
  fetchSessionsAuthority,
  type PublicZoneStateRow,
} from '@/services/api';
import { BayGridVisual } from './BayGridVisual';

function formatDuration(startIso: string, endIso: string | null, nowMs: number): string {
  const start = Date.parse(startIso);
  const end = endIso ? Date.parse(endIso) : nowMs;
  if (Number.isNaN(start) || Number.isNaN(end)) return '—';
  const sec = Math.max(0, Math.floor((end - start) / 1000));
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  if (hrs > 0) return `${hrs}h ${mins}m`;
  if (mins > 0) return `${mins}m ${sec % 60}s`;
  return `${sec}s`;
}

interface NormalizedZone {
  id: string;
  code: string;
  name: string;
  area: string;
  legalStatus: AuthorityZone['legalStatus'];
  safetyStatus: AuthorityZone['safetyStatus'];
  isClosed: boolean;
  isDemo: boolean;
  capacity: number;
  occupied: number | null;
  available: number | null;
  baselineCount: number | null;
  baselineObservedAt: string | null;
  arrivalsAfter: number;
  departuresAfter: number;
  freshness: FreshnessStatus;
  conflictFlag: boolean;
  conflictReason: string | null;
  stateVersion: number;
  updatedAt: string | null;
}

export function LiveParkingPage({ mode }: { mode: 'authority' | 'citizen' }) {
  const { configured, user, selectedVehicleType, setSelectedVehicleType } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialZoneParam = searchParams.get('zone');
  const [selectedZoneId, setSelectedZoneId] = useState<string | null>(initialZoneParam);
  const [vehicleClass, setVehicleClass] = useState<VehicleType>(selectedVehicleType);
  const [nowMs, setNowMs] = useState(Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 10_000);
    return () => window.clearInterval(id);
  }, []);

  const authZonesQuery = useQuery({
    queryKey: ['authorityZones'],
    enabled: configured && mode === 'authority',
    queryFn: fetchAllZonesAuthority,
    refetchInterval: 10_000,
  });

  const authSessionsQuery = useQuery({
    queryKey: ['authoritySessions'],
    enabled: configured && mode === 'authority',
    queryFn: () => fetchSessionsAuthority(100),
    refetchInterval: 10_000,
  });

  const citizenZonesQuery = useQuery({
    queryKey: ['eligibleZones', vehicleClass, '', null, null],
    enabled: configured && mode === 'citizen',
    queryFn: () => fetchEligibleZones({ vehicleType: vehicleClass }),
    refetchInterval: 10_000,
  });

  // Direct aggregate zone_state read (allowed by RLS for approved published zones; zero PII).
  // Ensures green/red bay blocks keep updating in real time even when a baseline becomes stale (>15 min).
  const liveStatesQuery = useQuery({
    queryKey: ['liveZoneStates', vehicleClass],
    enabled: configured,
    queryFn: () => fetchPublicZoneStates(vehicleClass),
    refetchInterval: 10_000,
  });

  // Privacy-safe aggregate count of active confirmed app sessions (zero PII).
  // Mirrors Authority's green "App #n" blocks for citizens when a zone has no baseline yet.
  const publicActiveCountsQuery = useQuery({
    queryKey: ['publicActiveCounts', vehicleClass],
    enabled: configured && mode === 'citizen',
    queryFn: () => fetchPublicActiveSessionCounts(vehicleClass),
    refetchInterval: 10_000,
  });

  // Citizen's own active session (guarantees instant local green block even before migration 0007 is applied)
  const myActiveSessionQuery = useQuery({
    queryKey: ['activeSession', user?.id],
    enabled: configured && mode === 'citizen' && Boolean(user),
    queryFn: fetchActiveSession,
    refetchInterval: 10_000,
  });

  const activeCountByZoneId = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of publicActiveCountsQuery.data ?? []) {
      map.set(row.zoneId, row.activeCount);
    }
    return map;
  }, [publicActiveCountsQuery.data]);

  const stateByZoneId = useMemo(() => {
    const map = new Map<string, PublicZoneStateRow>();
    for (const row of liveStatesQuery.data ?? []) {
      map.set(row.zone_id, row);
    }
    return map;
  }, [liveStatesQuery.data]);

  const zones = useMemo<NormalizedZone[]>(() => {
    if (mode === 'authority') {
      return (authZonesQuery.data ?? []).map((z: AuthorityZone) => {
        const st = z.states.find((s) => s.vehicleType === vehicleClass);
        const liveRow = stateByZoneId.get(z.id);
        const cap = vehicleClass === 'car' ? z.carCapacity : z.twoWheelerCapacity;

        // Prefer freshest state version between RPC and direct zone_state query
        const useLiveRow =
          liveRow && (!st || Number(liveRow.version) >= Number(st.version));
        const rawEstimated = useLiveRow ? liveRow.estimated_count : st?.estimatedCount ?? null;
        const baselineCount = useLiveRow ? liveRow.baseline_count : st?.baselineCount ?? null;
        const baselineObservedAt = useLiveRow
          ? liveRow.baseline_observed_at
          : st?.baselineObservedAt ?? null;
        const arrivalsAfter = useLiveRow
          ? liveRow.arrivals_after_baseline
          : st?.arrivalsAfterBaseline ?? 0;
        const departuresAfter = useLiveRow
          ? liveRow.departures_after_baseline
          : st?.departuresAfterBaseline ?? 0;
        const conflictFlag = Boolean(useLiveRow ? liveRow.conflict_flag : st?.conflictFlag);
        const conflictReason = useLiveRow
          ? liveRow.conflict_reason
          : st?.conflictReason ?? null;
        const stateVersion = Number(useLiveRow ? liveRow.version : st?.version ?? 1);
        const updatedAt = useLiveRow ? liveRow.updated_at : z.updatedAt ?? null;

        const freshness = computeFreshness(baselineObservedAt, nowMs);
        const hasEstimate = rawEstimated !== null && cap > 0;
        const occupied = hasEstimate ? Math.min(Math.max(0, rawEstimated), cap) : null;
        const available = hasEstimate ? Math.max(0, cap - occupied!) : null;

        return {
          id: z.id,
          code: z.code,
          name: z.name,
          area: z.area,
          legalStatus: z.legalStatus,
          safetyStatus: z.safetyStatus,
          isClosed: z.isClosed,
          isDemo: z.isDemo,
          capacity: cap,
          occupied,
          available,
          baselineCount,
          baselineObservedAt,
          arrivalsAfter,
          departuresAfter,
          freshness,
          conflictFlag,
          conflictReason,
          stateVersion,
          updatedAt,
        };
      });
    }

    return (citizenZonesQuery.data ?? []).map((z: EligibleZone) => {
      const liveRow = stateByZoneId.get(z.id);
      const rawEstimated =
        liveRow && liveRow.estimated_count !== null
          ? liveRow.estimated_count
          : z.estimatedOccupied;
      const baselineCount = liveRow?.baseline_count ?? null;
      const baselineObservedAt = liveRow?.baseline_observed_at ?? z.baselineObservedAt;
      const arrivalsAfter = liveRow?.arrivals_after_baseline ?? 0;
      const departuresAfter = liveRow?.departures_after_baseline ?? 0;
      const conflictFlag = Boolean(liveRow ? liveRow.conflict_flag : z.conflictFlag);
      const freshness = computeFreshness(baselineObservedAt, nowMs);

      const hasEstimate = rawEstimated !== null && z.capacity > 0;
      const occupied = hasEstimate ? Math.min(Math.max(0, rawEstimated), z.capacity) : null;
      const available = hasEstimate ? Math.max(0, z.capacity - occupied!) : null;

      return {
        id: z.id,
        code: z.code,
        name: z.name,
        area: z.area,
        legalStatus: z.legalStatus,
        safetyStatus: z.safetyStatus,
        isClosed: false,
        isDemo: z.isDemo,
        capacity: z.capacity,
        occupied,
        available,
        baselineCount,
        baselineObservedAt,
        arrivalsAfter,
        departuresAfter,
        freshness,
        conflictFlag,
        conflictReason: null,
        stateVersion: Number(liveRow?.version ?? z.stateVersion),
        updatedAt: liveRow?.updated_at ?? null,
      };
    });
  }, [mode, authZonesQuery.data, citizenZonesQuery.data, stateByZoneId, vehicleClass, nowMs]);

  const activeZone = zones.find((z) => z.id === selectedZoneId) ?? zones[0] ?? null;

  const zoneSessions = useMemo<ParkingSession[]>(() => {
    if (mode !== 'authority' || !activeZone) return [];
    return (authSessionsQuery.data ?? []).filter(
      (s) => s.zone_id === activeZone.id && s.vehicle_type === vehicleClass
    );
  }, [mode, activeZone, authSessionsQuery.data, vehicleClass]);

  const activeSessions = zoneSessions.filter((s) => s.status === 'active');
  const recentDepartures = zoneSessions
    .filter((s) => s.status === 'closed' && s.ended_at)
    .sort((a, b) => Date.parse(b.ended_at ?? '') - Date.parse(a.ended_at ?? ''))
    .slice(0, 10);

  const lastLeavingTime = recentDepartures[0]?.ended_at ?? null;

  const citizenAppParkedCount = useMemo(() => {
    if (mode !== 'citizen' || !activeZone) return 0;
    const rpcCount = activeCountByZoneId.get(activeZone.id) ?? 0;
    const mySess = myActiveSessionQuery.data;
    const ownMatch =
      mySess &&
      mySess.status === 'active' &&
      mySess.zone_id === activeZone.id &&
      mySess.vehicle_type === vehicleClass
        ? 1
        : 0;
    return Math.max(rpcCount, ownMatch);
  }, [mode, activeZone, activeCountByZoneId, myActiveSessionQuery.data, vehicleClass]);

  const effectiveAppParkedCount =
    mode === 'authority' ? activeSessions.length : citizenAppParkedCount;

  const handleSelectZone = (id: string) => {
    setSelectedZoneId(id);
    const next = new URLSearchParams(searchParams);
    next.set('zone', id);
    setSearchParams(next, { replace: true });
  };

  const handleVehicleChange = (v: VehicleType) => {
    setVehicleClass(v);
    setSelectedVehicleType(v);
  };

  const handleRefresh = () => {
    void liveStatesQuery.refetch();
    if (mode === 'authority') {
      void authZonesQuery.refetch();
      void authSessionsQuery.refetch();
    } else {
      void citizenZonesQuery.refetch();
      void publicActiveCountsQuery.refetch();
      if (user) void myActiveSessionQuery.refetch();
    }
  };

  if (!configured) return <SetupRequiredBanner />;

  const isLoading = mode === 'authority' ? authZonesQuery.isLoading : citizenZonesQuery.isLoading;
  const isError = mode === 'authority' ? authZonesQuery.isError : citizenZonesQuery.isError;
  const errorObj = mode === 'authority' ? authZonesQuery.error : citizenZonesQuery.error;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[#142B2A]">Live Parking Status</h1>
          <p className="text-sm text-[#526662]">
            Visual zone occupancy showing parked vehicles in{' '}
            <strong className="text-[#15803D]">green</strong> and available spaces in{' '}
            <strong className="text-[#B91C1C]">red</strong>.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => handleVehicleChange('car')}
            className={`min-h-[42px] px-3 rounded-[10px] border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
              vehicleClass === 'car'
                ? 'bg-[#087F76] text-white border-[#087F76]'
                : 'bg-white text-[#142B2A] border-[#D5E1DE]'
            }`}
          >
            <Car className="h-4 w-4" aria-hidden="true" /> Car
          </button>
          <button
            type="button"
            onClick={() => handleVehicleChange('two_wheeler')}
            className={`min-h-[42px] px-3 rounded-[10px] border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
              vehicleClass === 'two_wheeler'
                ? 'bg-[#087F76] text-white border-[#087F76]'
                : 'bg-white text-[#142B2A] border-[#D5E1DE]'
            }`}
          >
            <Bike className="h-4 w-4" aria-hidden="true" /> 2-Wheeler
          </button>
          <Button variant="secondary" size="sm" onClick={handleRefresh}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Refresh
          </Button>
        </div>
      </div>

      <StateBanner tone="warning" message={STRINGS.demoBanner} />

      {isLoading ? (
        <LoadingState label="Loading live parking status..." />
      ) : isError ? (
        <StateBanner
          tone="error"
          title="Could not load live parking data"
          message={errorObj instanceof Error ? errorObj.message : 'Network or database error.'}
          action={
            <Button variant="secondary" size="sm" onClick={handleRefresh}>
              Retry
            </Button>
          }
        />
      ) : zones.length === 0 ? (
        <EmptyState
          title="No parking zones available"
          message="No zones are configured for the selected vehicle class yet."
        />
      ) : (
        <>
          {/* Zone Selector */}
          <Card className="space-y-2">
            <label
              htmlFor="live-zone-select"
              className="block text-xs font-semibold uppercase tracking-wide text-[#526662]"
            >
              Select Parking Zone
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <select
                id="live-zone-select"
                value={activeZone?.id ?? ''}
                onChange={(e) => handleSelectZone(e.target.value)}
                className="flex-1 min-h-[46px] px-3 rounded-[10px] border border-[#D5E1DE] bg-white text-sm font-medium"
              >
                {zones.map((z) => (
                  <option key={z.id} value={z.id}>
                    {z.code} — {z.name} ({z.area})
                    {z.isClosed ? ' [CLOSED]' : ''}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-wrap gap-1.5 pt-1">
              {zones.map((z) => {
                const selected = z.id === activeZone?.id;
                return (
                  <button
                    key={z.id}
                    type="button"
                    onClick={() => handleSelectZone(z.id)}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold border cursor-pointer ${
                      selected
                        ? 'bg-[#142B2A] text-white border-[#142B2A]'
                        : 'bg-white text-[#526662] border-[#D5E1DE] hover:bg-[#EFF3F2]'
                    }`}
                  >
                    {z.code}
                    {z.available !== null ? ` • ${z.available} free` : ' • ?'}
                  </button>
                );
              })}
            </div>
          </Card>

          {activeZone ? (
            <>
              {/* Summary Header & Badges */}
              <Card className="space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5 flex-wrap mb-1">
                      <span className="font-mono text-xs font-bold text-[#526662]">
                        {activeZone.code}
                      </span>
                      {activeZone.isDemo ? <DemoBadge /> : null}
                      {activeZone.isClosed ? <Badge tone="red">closed</Badge> : null}
                      <Badge tone="outline">v{activeZone.stateVersion}</Badge>
                    </div>
                    <h2 className="text-xl font-bold text-[#142B2A]">{activeZone.name}</h2>
                    <p className="text-xs text-[#526662]">
                      {activeZone.area}
                      {activeZone.updatedAt
                        ? ` • Updated ${formatIstTimestamp(activeZone.updatedAt)}`
                        : ''}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    <LegalStatusBadge status={activeZone.legalStatus} />
                    <SafetyStatusBadge status={activeZone.safetyStatus} />
                    <FreshnessBadge
                      freshness={activeZone.freshness}
                      conflict={activeZone.conflictFlag}
                    />
                  </div>
                </div>

                {activeZone.conflictFlag && activeZone.conflictReason ? (
                  <StateBanner
                    tone="error"
                    title="Occupancy Conflict Detected"
                    message={activeZone.conflictReason}
                  />
                ) : null}

                {/* KPI Stats Grid */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="rounded-[10px] border border-[#D5E1DE] bg-[#F5F8F7] p-3">
                    <p className="text-xs text-[#526662]">Total Capacity</p>
                    <p className="text-2xl font-bold text-[#142B2A] tabular-nums">
                      {activeZone.capacity}
                    </p>
                    <p className="text-[11px] text-[#526662]">{vehicleClass} bays</p>
                  </div>

                  <div className="rounded-[10px] border border-[#86EFAC] bg-[#F0FDF4] p-3">
                    <p className="text-xs text-[#166534] font-medium">Occupied (Parked)</p>
                    <p className="text-2xl font-bold text-[#15803D] tabular-nums">
                      {activeZone.occupied ??
                        (effectiveAppParkedCount > 0
                          ? `${effectiveAppParkedCount} app`
                          : 'Unknown')}
                    </p>
                    <p className="text-[11px] text-[#166534]">
                      {activeZone.baselineCount !== null
                        ? `Base ${activeZone.baselineCount} (+${activeZone.arrivalsAfter} / −${activeZone.departuresAfter})`
                        : 'Green blocks below'}
                    </p>
                  </div>

                  <div className="rounded-[10px] border border-[#FCA5A5] bg-[#FEF2F2] p-3">
                    <p className="text-xs text-[#991B1B] font-medium">Available (Free)</p>
                    <p className="text-2xl font-bold text-[#B91C1C] tabular-nums">
                      {activeZone.available ?? 'Unknown'}
                    </p>
                    <p className="text-[11px] text-[#991B1B]">
                      {activeZone.freshness === 'stale'
                        ? 'Stale baseline estimate'
                        : 'Red blocks below'}
                    </p>
                  </div>

                  <div className="rounded-[10px] border border-[#D5E1DE] bg-[#F5F8F7] p-3">
                    <p className="text-xs text-[#526662]">
                      {mode === 'authority' ? 'Last Leaving Time' : 'Baseline Age'}
                    </p>
                    <p className="text-base font-bold text-[#142B2A]">
                      {mode === 'authority'
                        ? lastLeavingTime
                          ? formatIstTimestamp(lastLeavingTime)
                          : 'No recent exit'
                        : formatRelativeAge(activeZone.baselineObservedAt, nowMs)}
                    </p>
                    <p className="text-[11px] text-[#526662]">
                      {mode === 'authority'
                        ? `Baseline: ${formatRelativeAge(activeZone.baselineObservedAt, nowMs)}`
                        : formatIstTimestamp(activeZone.baselineObservedAt)}
                    </p>
                  </div>
                </div>

                {/* Visual Zone Area Grid */}
                <BayGridVisual
                  zoneName={activeZone.name}
                  zoneCode={activeZone.code}
                  vehicleType={vehicleClass}
                  capacity={activeZone.capacity}
                  occupied={activeZone.occupied}
                  available={activeZone.available}
                  appParkedCount={effectiveAppParkedCount}
                  freshness={activeZone.freshness}
                  conflictFlag={activeZone.conflictFlag}
                  isDemo={activeZone.isDemo}
                />

                {mode === 'citizen' ? (
                  <div className="flex flex-col sm:flex-row gap-2 pt-1">
                    <Link to={`/zone/${activeZone.id}`} className="flex-1">
                      <Button className="w-full" size="lg">
                        <SquareParking className="h-5 w-5" aria-hidden="true" />
                        Open Zone to Mark Parked
                      </Button>
                    </Link>
                    <Link to="/?view=citizen">
                      <Button variant="secondary" size="lg" className="w-full sm:w-auto">
                        Back to Map
                      </Button>
                    </Link>
                  </div>
                ) : null}
              </Card>

              {/* Authority-only session timing tables (never exposes other users' sessions to citizens!) */}
              {mode === 'authority' ? (
                <div className="grid gap-4 lg:grid-cols-2">
                  <Card className="space-y-3 overflow-x-auto">
                    <div className="flex items-center justify-between">
                      <h3 className="font-bold text-sm inline-flex items-center gap-1.5">
                        <Users className="h-4 w-4 text-[#15803D]" aria-hidden="true" />
                        Active App Sessions ({activeSessions.length})
                      </h3>
                      <span className="text-[11px] text-[#526662]">
                        Non-app vehicles tracked via snapshots
                      </span>
                    </div>
                    {activeSessions.length === 0 ? (
                      <p className="text-xs text-[#526662] py-4">
                        No active confirmed app sessions in {activeZone.code}.
                      </p>
                    ) : (
                      <table className="w-full text-xs text-left">
                        <thead>
                          <tr className="border-b border-[#D5E1DE] text-[#526662]">
                            <th className="py-2 pr-2">Parked At (IST)</th>
                            <th className="py-2 pr-2">Duration</th>
                            <th className="py-2">Source</th>
                          </tr>
                        </thead>
                        <tbody>
                          {activeSessions.map((s) => (
                            <tr key={s.id} className="border-b border-[#EFF3F2]">
                              <td className="py-2 pr-2 whitespace-nowrap">
                                {formatIstTimestamp(s.started_at)}
                              </td>
                              <td className="py-2 pr-2 font-semibold text-[#15803D] tabular-nums">
                                {formatDuration(s.started_at, null, nowMs)}
                              </td>
                              <td className="py-2">{s.source}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </Card>

                  <Card className="space-y-3 overflow-x-auto">
                    <h3 className="font-bold text-sm inline-flex items-center gap-1.5">
                      <Clock className="h-4 w-4 text-[#B91C1C]" aria-hidden="true" />
                      Recent Departures / Leaving Times ({recentDepartures.length})
                    </h3>
                    {recentDepartures.length === 0 ? (
                      <p className="text-xs text-[#526662] py-4">
                        No completed departures recorded for {activeZone.code} yet.
                      </p>
                    ) : (
                      <table className="w-full text-xs text-left">
                        <thead>
                          <tr className="border-b border-[#D5E1DE] text-[#526662]">
                            <th className="py-2 pr-2">Parked (IST)</th>
                            <th className="py-2 pr-2">Leaving Time (IST)</th>
                            <th className="py-2">Stay</th>
                          </tr>
                        </thead>
                        <tbody>
                          {recentDepartures.map((s) => (
                            <tr key={s.id} className="border-b border-[#EFF3F2]">
                              <td className="py-2 pr-2 whitespace-nowrap">
                                {formatIstTimestamp(s.started_at)}
                              </td>
                              <td className="py-2 pr-2 whitespace-nowrap font-semibold text-[#B91C1C]">
                                {formatIstTimestamp(s.ended_at)}
                              </td>
                              <td className="py-2 tabular-nums">
                                {formatDuration(s.started_at, s.ended_at, nowMs)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </Card>
                </div>
              ) : null}
            </>
          ) : null}
        </>
      )}
    </div>
  );
}
