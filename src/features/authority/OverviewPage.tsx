import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Clock, Layers, MapPin } from 'lucide-react';
import { Badge, Button, Card, DemoBadge, LoadingState, StateBanner } from '@/components/ui';
import { STRINGS } from '@/domain/strings';
import { fetchAllZonesAuthority, fetchAuthorityAnalytics } from '@/services/api';

export function AuthorityOverviewPage() {
  const [area, setArea] = useState<string>('');

  const analyticsQuery = useQuery({
    queryKey: ['authorityAnalytics', area],
    queryFn: () => fetchAuthorityAnalytics({ area: area || null }),
  });

  const zonesQuery = useQuery({
    queryKey: ['authorityZones'],
    queryFn: fetchAllZonesAuthority,
  });

  if (analyticsQuery.isLoading || zonesQuery.isLoading) {
    return <LoadingState label="Loading backend dashboard statistics..." />;
  }

  if (analyticsQuery.isError) {
    return (
      <StateBanner
        tone="error"
        title="Could not load analytics"
        message={
          analyticsQuery.error instanceof Error
            ? analyticsQuery.error.message
            : 'Database query failed.'
        }
      />
    );
  }

  const a = analyticsQuery.data!;
  const zones = (zonesQuery.data ?? []).filter((z) => !area || z.area === area);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[#142B2A]">Authority Overview</h1>
          <p className="text-sm text-[#526662]">
            All counts derived directly from the ParkLink PostgreSQL backend.
          </p>
        </div>

        <select
          aria-label="Filter by area"
          value={area}
          onChange={(e) => setArea(e.target.value)}
          className="min-h-[44px] px-3 rounded-[10px] border border-[#D5E1DE] bg-white text-sm font-medium"
        >
          <option value="">All areas</option>
          {STRINGS.areas.map((ar) => (
            <option key={ar} value={ar}>
              {ar}
            </option>
          ))}
        </select>
      </div>

      <StateBanner tone="warning" message={STRINGS.demoBanner} />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card className="space-y-1">
          <div className="flex items-center gap-1.5 text-xs text-[#526662]">
            <Layers className="h-4 w-4 text-[#087F76]" aria-hidden="true" />
            Total Zones
          </div>
          <p className="text-2xl font-bold tabular-nums">{a.zones.total}</p>
          <p className="text-xs text-[#526662]">
            {a.zones.approved} approved • {a.zones.candidate} candidate • {a.zones.closed} closed
          </p>
        </Card>

        <Card className="space-y-1">
          <div className="flex items-center gap-1.5 text-xs text-[#526662]">
            <CheckCircle2 className="h-4 w-4 text-[#087F76]" aria-hidden="true" />
            Fresh Coverage
          </div>
          <p className="text-2xl font-bold tabular-nums">
            {a.freshness.fresh}{' '}
            <span className="text-sm font-normal text-[#526662]">
              / {a.freshness.denominator}
            </span>
          </p>
          <p className="text-xs text-[#526662]">
            {a.freshness.estimated} est. • {a.freshness.stale} stale • {a.freshness.unknown} unknown
          </p>
        </Card>

        <Card className="space-y-1">
          <div className="flex items-center gap-1.5 text-xs text-[#526662]">
            <Clock className="h-4 w-4 text-[#087F76]" aria-hidden="true" />
            Active Sessions
          </div>
          <p className="text-2xl font-bold tabular-nums">{a.sessions.active}</p>
          <p className="text-xs text-[#526662]">
            {a.sessions.closed} closed in last 7 days
          </p>
        </Card>

        <Card className="space-y-1">
          <div className="flex items-center gap-1.5 text-xs text-[#526662]">
            <AlertTriangle className="h-4 w-4 text-[#946200]" aria-hidden="true" />
            Occupancy Conflicts
          </div>
          <p className="text-2xl font-bold tabular-nums text-[#B42318]">{a.conflicts}</p>
          <p className="text-xs text-[#526662]">
            {a.occupancy.excludedUnknownOrStale} unknown/stale excluded
          </p>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-bold text-base">Known Occupancy Summary</h2>
            <DemoBadge />
          </div>
          <p className="text-sm text-[#526662]">
            Estimated occupancy includes only approved zone/class pairs with a valid non-stale,
            non-conflicted whole-zone baseline.
          </p>
          <div className="flex items-baseline gap-2">
            <span className="text-3xl font-bold text-[#087F76] tabular-nums">
              {a.occupancy.knownZoneClasses > 0 ? a.occupancy.estimatedOccupiedSum : 'Unknown'}
            </span>
            {a.occupancy.knownZoneClasses > 0 ? (
              <span className="text-sm text-[#526662]">
                / {a.occupancy.authorizedCapacitySum} authorized spaces (n={a.occupancy.knownZoneClasses} zone-classes)
              </span>
            ) : null}
          </div>
          <div className="flex gap-2">
            <Link to="/authority/observations">
              <Button size="sm">Enter Snapshot</Button>
            </Link>
            <Link to="/authority/analytics">
              <Button variant="secondary" size="sm">
                Full Analytics
              </Button>
            </Link>
          </div>
        </Card>

        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-bold text-base">Zones by Area Status</h2>
            <Link to="/authority/zones" className="text-xs font-semibold text-[#087F76] hover:underline">
              Manage zones →
            </Link>
          </div>
          <div className="space-y-2 max-h-56 overflow-y-auto">
            {zones.map((z) => (
              <div
                key={z.id}
                className="flex items-center justify-between gap-2 text-sm py-1.5 border-b border-[#EFF3F2] last:border-0"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <MapPin className="h-3.5 w-3.5 text-[#526662] shrink-0" aria-hidden="true" />
                  <span className="font-mono text-xs text-[#526662]">{z.code}</span>
                  <span className="truncate font-medium">{z.name}</span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {z.isClosed ? (
                    <Badge tone="red">closed</Badge>
                  ) : (
                    <Badge tone={z.legalStatus === 'approved' ? 'teal' : z.legalStatus === 'candidate' ? 'amber' : 'red'}>
                      {z.legalStatus}
                    </Badge>
                  )}
                </div>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}
