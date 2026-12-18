import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BayGridVisual } from '../BayGridVisual';

describe('BayGridVisual (Live Parking green/red bay blocks)', () => {
  it('renders exact count of green occupied blocks and red available blocks for 8/12', () => {
    render(
      <BayGridVisual
        zoneName="West High Court Lane B (Demo)"
        zoneCode="DH-DEMO-01"
        vehicleType="car"
        capacity={12}
        occupied={8}
        available={4}
        freshness="fresh"
        isDemo
      />
    );

    expect(screen.getAllByTestId('bay-block-occupied')).toHaveLength(8);
    expect(screen.getAllByTestId('bay-block-available')).toHaveLength(4);
    expect(screen.queryAllByTestId('bay-block-unknown')).toHaveLength(0);
    expect(screen.getByText('67% occupied')).toBeInTheDocument();
    expect(screen.getByText(/physical individual-bay sensors/i)).toBeInTheDocument();
  });

  it('keeps green/red blocks updating live on stale baselines with explicit stale warning', () => {
    render(
      <BayGridVisual
        zoneName="West High Court Lane B (Demo)"
        zoneCode="DH-DEMO-01"
        vehicleType="car"
        capacity={12}
        occupied={9}
        available={3}
        freshness="stale"
      />
    );

    expect(screen.getAllByTestId('bay-block-occupied')).toHaveLength(9);
    expect(screen.getAllByTestId('bay-block-available')).toHaveLength(3);
    expect(screen.getAllByText(/Stale estimate/i).length).toBeGreaterThanOrEqual(1);
  });

  it('shows green App #n blocks + gray unknown blocks when no baseline exists yet', () => {
    render(
      <BayGridVisual
        zoneName="Traffic Park East Pocket (Demo)"
        zoneCode="DH-DEMO-02"
        vehicleType="car"
        capacity={10}
        occupied={null}
        available={null}
        appParkedCount={2}
        freshness="unknown"
      />
    );

    expect(screen.getAllByTestId('bay-block-occupied')).toHaveLength(2);
    expect(screen.getAllByTestId('bay-block-unknown')).toHaveLength(8);
    expect(screen.queryAllByTestId('bay-block-available')).toHaveLength(0);
    expect(screen.getByText(/No whole-zone baseline yet/i)).toBeInTheDocument();
  });

  it('shows conflict warning alongside clamped live counts', () => {
    render(
      <BayGridVisual
        zoneName="Conflict Zone"
        zoneCode="CF-01"
        vehicleType="car"
        capacity={6}
        occupied={6}
        available={0}
        freshness="fresh"
        conflictFlag
      />
    );

    expect(screen.getAllByTestId('bay-block-occupied')).toHaveLength(6);
    expect(screen.getByText(/Conflict detected/i)).toBeInTheDocument();
  });

  it('handles zero capacity cleanly and caps huge capacities proportionally', () => {
    const { rerender } = render(
      <BayGridVisual
        zoneName="No Car Zone"
        zoneCode="NC-01"
        vehicleType="car"
        capacity={0}
        occupied={0}
        available={0}
        freshness="fresh"
      />
    );
    expect(screen.getByText(/No authorized capacity configured/i)).toBeInTheDocument();

    rerender(
      <BayGridVisual
        zoneName="Large 2W Lot"
        zoneCode="LW-01"
        vehicleType="two_wheeler"
        capacity={120}
        occupied={60}
        available={60}
        freshness="estimated"
        maxRenderedBays={60}
      />
    );
    expect(screen.getAllByTestId('bay-block-occupied')).toHaveLength(30);
    expect(screen.getAllByTestId('bay-block-available')).toHaveLength(30);
    expect(
      screen.getByText(/Showing 60 proportional blocks of 120 total capacity/i)
    ).toBeInTheDocument();
  });
});
