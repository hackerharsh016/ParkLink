import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, FreshnessBadge, LoadingState, StateBanner } from '@/components/ui';
import { formatIstTimestamp } from '@/domain/geo';
import type { SnapshotCoverage, VehicleType } from '@/domain/types';
import {
  fetchAllZonesAuthority,
  fetchObservationsAuthority,
  fetchSessionsAuthority,
  recordAuthoritySnapshot,
} from '@/services/api';

export function AuthorityObservationsPage() {
  const queryClient = useQueryClient();
  const zonesQuery = useQuery({ queryKey: ['authorityZones'], queryFn: fetchAllZonesAuthority });
  const obsQuery = useQuery({ queryKey: ['authorityObservations'], queryFn: () => fetchObservationsAuthority(80) });
  const sessionsQuery = useQuery({ queryKey: ['authoritySessions'], queryFn: () => fetchSessionsAuthority(50) });

  const [zoneId, setZoneId] = useState('');
  const [vehicleType, setVehicleType] = useState<VehicleType>('car');
  const [count, setCount] = useState(0);
  const [coverage, setCoverage] = useState<SnapshotCoverage>('full_zone');
  const [reason, setReason] = useState('Verified whole-zone observation');
  const [isCorrection, setIsCorrection] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'info' | 'warning' | 'error'; text: string } | null>(null);

  const zones = zonesQuery.data ?? [];
  const activeZone = zones.find((z) => z.id === zoneId) ?? zones[0];

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeZone) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await recordAuthoritySnapshot({
        zoneId: activeZone.id,
        vehicleType,
        count,
        coverage,
        observedAt: new Date().toISOString(),
        reason,
        isCorrection,
      });
      setMsg({
        tone: res.conflictFlag ? 'warning' : 'info',
        text: `Snapshot recorded (version ${res.zoneStateVersion}). Estimated occupied: ${
          res.estimatedCount ?? 'Unknown'
        }.`,
      });
      void queryClient.invalidateQueries({ queryKey: ['authorityZones'] });
      void queryClient.invalidateQueries({ queryKey: ['authorityObservations'] });
      void queryClient.invalidateQueries({ queryKey: ['authorityAnalytics'] });
      void queryClient.invalidateQueries({ queryKey: ['eligibleZones'] });
    } catch (err) {
      setMsg({ tone: 'error', text: err instanceof Error ? err.message : 'Failed to save snapshot.' });
    } finally {
      setBusy(false);
    }
  };

  if (zonesQuery.isLoading || obsQuery.isLoading) {
    return <LoadingState label="Loading observations & sessions..." />;
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-[#142B2A]">Observations & Occupancy Snapshots</h1>
        <p className="text-sm text-[#526662]">
          Enter verified whole-zone baseline counts or audited corrections. Partial counts never
          overwrite a whole-zone baseline.
        </p>
      </div>

      {msg ? <StateBanner tone={msg.tone} message={msg.text} /> : null}

      <div className="grid gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-2 space-y-3">
          <h2 className="font-bold text-base">Record Whole-Zone Snapshot</h2>
          <form onSubmit={handleSubmit} className="space-y-3 text-sm">
            <div>
              <label className="block text-xs font-semibold mb-1">Zone</label>
              <select
                value={activeZone?.id ?? ''}
                onChange={(e) => setZoneId(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-[8px] border border-[#D5E1DE] bg-white"
              >
                {zones.map((z) => (
                  <option key={z.id} value={z.id}>
                    {z.code} — {z.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-semibold mb-1">Vehicle Class</label>
                <select
                  value={vehicleType}
                  onChange={(e) => setVehicleType(e.target.value as VehicleType)}
                  className="w-full min-h-[42px] px-3 rounded-[8px] border border-[#D5E1DE] bg-white"
                >
                  <option value="car">car</option>
                  <option value="two_wheeler">two_wheeler</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Observed Count</label>
                <input
                  type="number"
                  min={0}
                  max={
                    vehicleType === 'car'
                      ? activeZone?.carCapacity ?? 500
                      : activeZone?.twoWheelerCapacity ?? 500
                  }
                  value={count}
                  onChange={(e) => setCount(Number(e.target.value))}
                  className="w-full min-h-[42px] px-3 rounded-[8px] border border-[#D5E1DE]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Coverage</label>
              <select
                value={coverage}
                onChange={(e) => setCoverage(e.target.value as SnapshotCoverage)}
                className="w-full min-h-[42px] px-3 rounded-[8px] border border-[#D5E1DE] bg-white"
              >
                <option value="full_zone">full_zone (updates baseline)</option>
                <option value="partial">partial (audit log only)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Reason / Evidence Note</label>
              <input
                required
                minLength={5}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-[8px] border border-[#D5E1DE]"
              />
            </div>

            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={isCorrection}
                onChange={(e) => setIsCorrection(e.target.checked)}
                className="h-4 w-4 accent-[#087F76]"
              />
              <span>Mark as audited conflict correction</span>
            </label>

            <Button type="submit" className="w-full" loading={busy}>
              Save Snapshot
            </Button>
          </form>
        </Card>

        <Card className="lg:col-span-3 space-y-3 overflow-x-auto">
          <h2 className="font-bold text-base">Current Fusion State</h2>
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-[#D5E1DE] text-[#526662]">
                <th className="py-2 pr-2">Zone</th>
                <th className="py-2 pr-2">Class</th>
                <th className="py-2 pr-2">Baseline</th>
                <th className="py-2 pr-2">Δ (+/−)</th>
                <th className="py-2 pr-2">Estimate</th>
                <th className="py-2">Freshness</th>
              </tr>
            </thead>
            <tbody>
              {zones.flatMap((z) =>
                z.states.map((s) => (
                  <tr key={`${z.id}-${s.vehicleType}`} className="border-b border-[#EFF3F2]">
                    <td className="py-2 pr-2 font-mono font-semibold">{z.code}</td>
                    <td className="py-2 pr-2">{s.vehicleType}</td>
                    <td className="py-2 pr-2">{s.baselineCount ?? '—'}</td>
                    <td className="py-2 pr-2">
                      +{s.arrivalsAfterBaseline} / −{s.departuresAfterBaseline}
                    </td>
                    <td className="py-2 pr-2 font-bold">
                      {s.estimatedCount === null
                        ? 'Unknown'
                        : `${s.estimatedCount} / ${s.authorizedCapacity ?? '?'}`}
                    </td>
                    <td className="py-2">
                      <FreshnessBadge freshness={s.freshness} conflict={s.conflictFlag} />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </Card>
      </div>

      {/* Recent Observations Log */}
      <Card className="space-y-3 overflow-x-auto">
        <h2 className="font-bold text-base">Immutable Observation Log ({(obsQuery.data ?? []).length})</h2>
        <table className="w-full text-xs text-left">
          <thead>
            <tr className="border-b border-[#D5E1DE] text-[#526662]">
              <th className="py-2 pr-2">Observed (IST)</th>
              <th className="py-2 pr-2">Type</th>
              <th className="py-2 pr-2">Source</th>
              <th className="py-2 pr-2">Class</th>
              <th className="py-2 pr-2">Status</th>
              <th className="py-2">Note</th>
            </tr>
          </thead>
          <tbody>
            {(obsQuery.data ?? []).map((o) => (
              <tr key={o.id} className="border-b border-[#EFF3F2]">
                <td className="py-2 pr-2 whitespace-nowrap">{formatIstTimestamp(o.observed_at)}</td>
                <td className="py-2 pr-2 font-semibold">{o.type}</td>
                <td className="py-2 pr-2">{o.source}</td>
                <td className="py-2 pr-2">{o.vehicle_type}</td>
                <td className="py-2 pr-2">
                  <Badge
                    tone={
                      o.status === 'accepted'
                        ? 'teal'
                        : o.status === 'late_reconciled'
                        ? 'amber'
                        : 'neutral'
                    }
                  >
                    {o.status}
                  </Badge>
                </td>
                <td className="py-2 max-w-xs truncate">{o.note || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      {/* Active & Recent Sessions */}
      <Card className="space-y-3 overflow-x-auto">
        <h2 className="font-bold text-base">Parking Sessions ({(sessionsQuery.data ?? []).length})</h2>
        <table className="w-full text-xs text-left">
          <thead>
            <tr className="border-b border-[#D5E1DE] text-[#526662]">
              <th className="py-2 pr-2">Zone</th>
              <th className="py-2 pr-2">Class</th>
              <th className="py-2 pr-2">Source</th>
              <th className="py-2 pr-2">Started (IST)</th>
              <th className="py-2 pr-2">Ended (IST)</th>
              <th className="py-2">Status</th>
            </tr>
          </thead>
          <tbody>
            {(sessionsQuery.data ?? []).map((s) => (
              <tr key={s.id} className="border-b border-[#EFF3F2]">
                <td className="py-2 pr-2 font-mono">{s.zone_code ?? s.zone_id.slice(0, 8)}</td>
                <td className="py-2 pr-2">{s.vehicle_type}</td>
                <td className="py-2 pr-2">{s.source}</td>
                <td className="py-2 pr-2 whitespace-nowrap">{formatIstTimestamp(s.started_at)}</td>
                <td className="py-2 pr-2 whitespace-nowrap">{formatIstTimestamp(s.ended_at)}</td>
                <td className="py-2">
                  <Badge tone={s.status === 'active' ? 'teal' : 'neutral'}>{s.status}</Badge>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
