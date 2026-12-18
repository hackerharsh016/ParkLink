import { AlertTriangle, Bike, Car, HelpCircle } from 'lucide-react';
import type { FreshnessStatus, VehicleType } from '@/domain/types';

export interface BayGridVisualProps {
  zoneName: string;
  zoneCode: string;
  vehicleType: VehicleType;
  capacity: number;
  occupied: number | null;
  available: number | null;
  /** Number of confirmed live app sessions to show when no whole-zone baseline exists yet. */
  appParkedCount?: number;
  freshness: FreshnessStatus;
  conflictFlag?: boolean;
  isDemo?: boolean;
  maxRenderedBays?: number;
}

/**
 * Visual zone parking area showing aggregate status as colored bay blocks:
 *   - GREEN block = Occupied (parked vehicle — or confirmed app session when baseline missing)
 *   - RED block   = Available (free space from verified/estimated baseline)
 *   - GRAY block  = Unknown (no verified whole-zone baseline for remaining bays)
 *
 * When a baseline is stale (>15 min), green/red blocks STILL update live from confirmed
 * app arrivals/departures, accompanied by an explicit amber "Stale estimate" warning.
 * Clearly labeled as aggregate count visualization (not individual bay sensors).
 */
export function BayGridVisual({
  zoneName,
  zoneCode,
  vehicleType,
  capacity,
  occupied,
  available,
  appParkedCount = 0,
  freshness,
  conflictFlag = false,
  isDemo = false,
  maxRenderedBays = 60,
}: BayGridVisualProps) {
  const safeCapacity = Math.max(0, Math.floor(capacity));
  const hasBaselineEstimate = occupied !== null && available !== null;
  const isStaleEstimate = hasBaselineEstimate && (freshness === 'stale' || conflictFlag);
  const safeAppParked = Math.min(Math.max(0, Math.floor(appParkedCount)), safeCapacity);

  const safeOccupied = hasBaselineEstimate
    ? Math.min(Math.max(0, Math.floor(occupied)), safeCapacity)
    : safeAppParked;
  const safeAvailable = hasBaselineEstimate ? Math.max(0, safeCapacity - safeOccupied) : 0;
  const safeUnknown = hasBaselineEstimate ? 0 : Math.max(0, safeCapacity - safeOccupied);

  const truncated = safeCapacity > maxRenderedBays;
  const renderCount = Math.min(safeCapacity, maxRenderedBays);

  // Preserve occupied / available / unknown proportions when capping very large zones
  const renderedOccupied =
    safeCapacity > 0
      ? truncated
        ? Math.round((safeOccupied / safeCapacity) * renderCount)
        : safeOccupied
      : 0;
  const renderedAvailable = hasBaselineEstimate
    ? Math.max(0, renderCount - renderedOccupied)
    : 0;
  const renderedUnknown = hasBaselineEstimate
    ? 0
    : Math.max(0, renderCount - renderedOccupied);

  const occupancyPct =
    hasBaselineEstimate && safeCapacity > 0
      ? Math.round((safeOccupied / safeCapacity) * 100)
      : null;

  const VehicleIcon = vehicleType === 'two_wheeler' ? Bike : Car;

  return (
    <div className="space-y-3" aria-label={`Visual parking status for ${zoneName}`}>
      {/* Stale / Conflict / No-baseline honesty callout */}
      {conflictFlag ? (
        <div className="rounded-[10px] border border-[#F4C4C0] bg-[#FDECEC] px-3 py-2 text-xs text-[#7A1710] flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            <strong>Conflict detected:</strong> showing clamped live estimate while raw count is
            under authority review.
          </span>
        </div>
      ) : isStaleEstimate ? (
        <div className="rounded-[10px] border border-[#F0D395] bg-[#FEF6E4] px-3 py-2 text-xs text-[#5C3D00] flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            <strong>Stale estimate (&gt;15 min baseline):</strong> green/red blocks still reflect
            live confirmed app arrivals and departures — refresh with a new whole-zone snapshot.
          </span>
        </div>
      ) : !hasBaselineEstimate && safeAppParked > 0 ? (
        <div className="rounded-[10px] border border-[#F0D395] bg-[#FEF6E4] px-3 py-2 text-xs text-[#5C3D00] flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            <strong>No whole-zone baseline yet:</strong> green blocks show {safeAppParked}{' '}
            confirmed app session(s); gray blocks remain unknown because non-app vehicles are
            invisible.
          </span>
        </div>
      ) : null}

      {/* Legend & percentage bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5 font-medium text-[#142B2A]">
            <span
              className="h-3.5 w-3.5 rounded-[4px] bg-[#16A34A] border border-[#15803D]"
              aria-hidden="true"
            />
            {hasBaselineEstimate
              ? `Parked (${safeOccupied})`
              : `App Parked (${safeOccupied})`}
          </span>
          {hasBaselineEstimate ? (
            <span className="inline-flex items-center gap-1.5 font-medium text-[#142B2A]">
              <span
                className="h-3.5 w-3.5 rounded-[4px] bg-[#DC2626] border border-[#B91C1C]"
                aria-hidden="true"
              />
              Available ({safeAvailable})
            </span>
          ) : null}
          {safeUnknown > 0 ? (
            <span className="inline-flex items-center gap-1.5 font-medium text-[#526662]">
              <span
                className="h-3.5 w-3.5 rounded-[4px] bg-[#CBD5D2] border border-[#94A39F]"
                aria-hidden="true"
              />
              Unknown ({safeUnknown})
            </span>
          ) : null}
        </div>
        {occupancyPct !== null ? (
          <span
            className={`font-bold tabular-nums ${
              isStaleEstimate ? 'text-[#946200]' : 'text-[#142B2A]'
            }`}
          >
            {occupancyPct}% occupied{isStaleEstimate ? ' (stale est.)' : ''}
          </span>
        ) : (
          <span className="font-semibold text-[#946200]">No verified baseline</span>
        )}
      </div>

      {/* Occupancy ratio bar */}
      <div
        className="w-full h-3 rounded-full overflow-hidden bg-[#CBD5D2] flex"
        role="progressbar"
        aria-valuenow={occupancyPct ?? 0}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={
          occupancyPct !== null ? `${occupancyPct}% occupied` : 'Baseline occupancy unknown'
        }
      >
        {safeCapacity > 0 && renderedOccupied > 0 ? (
          <div
            className="h-full bg-[#16A34A] transition-all duration-300"
            style={{ width: `${(safeOccupied / safeCapacity) * 100}%` }}
          />
        ) : null}
        {hasBaselineEstimate && safeCapacity > 0 && safeAvailable > 0 ? (
          <div
            className="h-full bg-[#DC2626] transition-all duration-300"
            style={{ width: `${(safeAvailable / safeCapacity) * 100}%` }}
          />
        ) : null}
      </div>

      {/* Zone Parking Area Visual Grid */}
      <div className="rounded-[14px] border-2 border-[#334A46] bg-[#EFF3F2] p-3 sm:p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2 text-[11px] font-semibold uppercase tracking-wide text-[#334A46]">
          <span>
            Zone Area: {zoneCode} • {vehicleType === 'two_wheeler' ? 'Two-Wheelers' : 'Cars'}
          </span>
          <span>
            {isDemo
              ? 'Demo Fixture'
              : isStaleEstimate
              ? 'Stale Estimate'
              : hasBaselineEstimate
              ? 'Live Aggregate View'
              : 'Partial App View'}
          </span>
        </div>

        {safeCapacity === 0 ? (
          <p className="text-sm text-[#526662] text-center py-6">
            No authorized capacity configured for this vehicle class in {zoneCode}.
          </p>
        ) : (
          <div
            className={`grid gap-2 ${
              vehicleType === 'two_wheeler'
                ? 'grid-cols-5 sm:grid-cols-8 md:grid-cols-10'
                : 'grid-cols-3 sm:grid-cols-4 md:grid-cols-6'
            }`}
          >
            {Array.from({ length: renderedOccupied }).map((_, idx) => (
              <div
                key={`occ-${idx}`}
                data-testid="bay-block-occupied"
                className="h-14 sm:h-16 rounded-[8px] bg-[#16A34A] border-2 border-[#15803D] text-white flex flex-col items-center justify-center gap-0.5 shadow-xs select-none transition-colors duration-300"
                aria-label={`Slot ${idx + 1}: parked`}
              >
                <VehicleIcon className="h-5 w-5" aria-hidden="true" />
                <span className="text-[10px] font-bold leading-none">
                  {hasBaselineEstimate ? `Parked #${idx + 1}` : `App #${idx + 1}`}
                </span>
              </div>
            ))}
            {Array.from({ length: renderedAvailable }).map((_, idx) => {
              const slotNum = renderedOccupied + idx + 1;
              return (
                <div
                  key={`free-${idx}`}
                  data-testid="bay-block-available"
                  className="h-14 sm:h-16 rounded-[8px] bg-[#DC2626] border-2 border-[#B91C1C] text-white flex flex-col items-center justify-center gap-0.5 shadow-xs select-none transition-colors duration-300"
                  aria-label={`Slot ${slotNum}: available`}
                >
                  <span className="text-[11px] font-bold uppercase tracking-wide">Free</span>
                  <span className="text-[10px] opacity-90 leading-none">#{slotNum}</span>
                </div>
              );
            })}
            {Array.from({ length: renderedUnknown }).map((_, idx) => {
              const slotNum = renderedOccupied + idx + 1;
              return (
                <div
                  key={`u-${idx}`}
                  data-testid="bay-block-unknown"
                  className="h-14 sm:h-16 rounded-[8px] bg-[#E2E8E6] border border-dashed border-[#7B8E89] text-[#526662] flex flex-col items-center justify-center gap-0.5 select-none transition-colors duration-300"
                  aria-label={`Bay ${slotNum}: unknown`}
                >
                  <HelpCircle className="h-4 w-4" aria-hidden="true" />
                  <span className="text-[10px] font-semibold">#{slotNum}</span>
                </div>
              );
            })}
          </div>
        )}

        {/* Lane marking divider for visual clarity */}
        <div className="border-t-2 border-dashed border-[#8EA19C] pt-1.5 flex items-center justify-between text-[10px] text-[#526662]">
          <span>ENTRY / EXIT LANE</span>
          <span>
            {truncated
              ? `Showing ${renderCount} proportional blocks of ${safeCapacity} total capacity`
              : `${safeCapacity} total authorized slot(s)`}
          </span>
        </div>
      </div>

      <p className="text-[11px] text-[#526662]">
        Visual blocks reflect the aggregate count (verified whole-zone baseline + confirmed app
        events), <strong>not</strong> physical individual-bay sensors. Positions are illustrative.
      </p>
    </div>
  );
}
