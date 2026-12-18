import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { Button, Card, LoadingState, StateBanner } from '@/components/ui';
import { buildCsv, downloadCsv } from '@/domain/csv';
import { STRINGS } from '@/domain/strings';
import type { VehicleType } from '@/domain/types';
import { fetchAllZonesAuthority, fetchAuthorityAnalytics } from '@/services/api';

export function AuthorityAnalyticsPage() {
  const [area, setArea] = useState('');
  const [vehicleType, setVehicleType] = useState<string>('');
  const [days, setDays] = useState(7);

  const fromIso = new Date(Date.now() - days * 86_400_000).toISOString();

  const analyticsQuery = useQuery({
    queryKey: ['authorityAnalytics', area, vehicleType, days],
    queryFn: () =>
      fetchAuthorityAnalytics({
        area: area || null,
        vehicleType: (vehicleType as VehicleType) || null,
        fromIso,
      }),
  });

  const zonesQuery = useQuery({
    queryKey: ['authorityZones'],
    queryFn: fetchAllZonesAuthority,
  });

  const handleExportCsv = () => {
    const zones = (zonesQuery.data ?? []).filter((z) => !area || z.area === area);
    const headers = [
      'Zone Code',
      'Zone Name',
      'Area',
      'Legal Status',
      'Safety Status',
      'Closed',
      'Demo Flag',
      'Vehicle Class',
      'Capacity',
      'Baseline Count',
      'Estimated Occupied',
      'Freshness',
      'Conflict Flag',
      'Version',
    ];
    const rows = zones.flatMap((z) =>
      z.states
        .filter((s) => !vehicleType || s.vehicleType === vehicleType)
        .map((s) => [
          z.code,
          z.name,
          z.area,
          z.legalStatus,
          z.safetyStatus,
          z.isClosed ? 'yes' : 'no',
          z.isDemo ? 'demo' : 'field',
          s.vehicleType,
          s.authorizedCapacity ?? '',
          s.baselineCount ?? 'Unknown',
          s.estimatedCount ?? 'Unknown',
          s.freshness,
          s.conflictFlag ? 'yes' : 'no',
          s.version,
        ])
    );
    const csv = buildCsv(headers, rows);
    downloadCsv(`parklink-analytics-${area || 'all'}.csv`, csv);
  };

  if (analyticsQuery.isLoading) return <LoadingState label="Computing analytics from database..." />;
  if (analyticsQuery.isError) {
    return (
      <StateBanner
        tone="error"
        message={analyticsQuery.error instanceof Error ? analyticsQuery.error.message : 'Analytics error'}
      />
    );
  }

  const a = analyticsQuery.data!;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[#142B2A]">Analytics & Reporting</h1>
          <p className="text-sm text-[#526662]">
            Denominators exclude unknown, stale, and conflicted estimates. No congestion reduction is
            claimed without a measured field baseline.
          </p>
        </div>
        <Button size="sm" onClick={handleExportCsv}>
          <Download className="h-4 w-4" aria-hidden="true" /> Export CSV
        </Button>
      </div>

      <Card className="flex flex-wrap gap-3 items-end">
        <div>
          <label className="block text-xs font-semibold mb-1">Area</label>
          <select
            value={area}
            onChange={(e) => setArea(e.target.value)}
            className="min-h-[40px] px-3 rounded-[8px] border border-[#D5E1DE] bg-white text-sm"
          >
            <option value="">All areas</option>
            {STRINGS.areas.map((ar) => (
              <option key={ar} value={ar}>
                {ar}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold mb-1">Vehicle Class</label>
          <select
            value={vehicleType}
            onChange={(e) => setVehicleType(e.target.value)}
            className="min-h-[40px] px-3 rounded-[8px] border border-[#D5E1DE] bg-white text-sm"
          >
            <option value="">All classes</option>
            <option value="car">car</option>
            <option value="two_wheeler">two_wheeler</option>
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold mb-1">Window</label>
          <select
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            className="min-h-[40px] px-3 rounded-[8px] border border-[#D5E1DE] bg-white text-sm"
          >
            <option value={1}>Last 24 hours</option>
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
          </select>
        </div>
      </Card>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        <Card className="space-y-2">
          <h2 className="font-bold text-sm text-[#526662]">Freshness Coverage (n={a.freshness.denominator})</h2>
          <div className="space-y-1.5 text-sm">
            <div className="flex justify-between"><span>Fresh (≤5 min)</span><strong>{a.freshness.fresh}</strong></div>
            <div className="flex justify-between"><span>Estimated (5–15 min)</span><strong>{a.freshness.estimated}</strong></div>
            <div className="flex justify-between"><span>Stale (&gt;15 min)</span><strong>{a.freshness.stale}</strong></div>
            <div className="flex justify-between"><span>Unknown (no baseline)</span><strong>{a.freshness.unknown}</strong></div>
          </div>
        </Card>

        <Card className="space-y-2">
          <h2 className="font-bold text-sm text-[#526662]">Events in Window ({days}d)</h2>
          <div className="space-y-1.5 text-sm">
            <div className="flex justify-between"><span>Accepted arrivals</span><strong>{a.events.arrivals}</strong></div>
            <div className="flex justify-between"><span>Accepted departures</span><strong>{a.events.departures}</strong></div>
            <div className="flex justify-between"><span>Snapshots</span><strong>{a.events.snapshots}</strong></div>
            <div className="flex justify-between"><span>Corrections</span><strong>{a.events.corrections}</strong></div>
            <div className="flex justify-between"><span>Late reconciled</span><strong>{a.events.lateReconciled}</strong></div>
          </div>
        </Card>

        <Card className="space-y-2">
          <h2 className="font-bold text-sm text-[#526662]">Search-to-Park Duration</h2>
          <p className="text-3xl font-bold text-[#087F76] tabular-nums">
            {a.searchToPark.avgSeconds !== null ? `${a.searchToPark.avgSeconds}s` : '—'}
          </p>
          <p className="text-xs text-[#526662]">
            Average from <strong>n={a.searchToPark.sampleCount}</strong> confirmed linked search
            session(s). Median:{' '}
            {a.searchToPark.medianSeconds !== null ? `${a.searchToPark.medianSeconds}s` : '—'}.
          </p>
        </Card>
      </div>
    </div>
  );
}
