import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WidgetInstallTip } from '../WidgetInstallTip';

const mocks = vi.hoisted(() => ({
  supported: true,
  store: new Map<string, string>(),
}));

vi.mock('@/platform', () => ({
  widgetAdapter: {
    isSupported: () => mocks.supported,
  },
  persistenceAdapter: {
    getItem: async (k: string) => mocks.store.get(k) ?? null,
    setItem: async (k: string, v: string) => {
      mocks.store.set(k, v);
    },
    removeItem: async (k: string) => {
      mocks.store.delete(k);
    },
  },
}));

describe('WidgetInstallTip', () => {
  beforeEach(() => {
    mocks.supported = true;
    mocks.store.clear();
  });

  it('shows once on first Android open and persists dismissal', async () => {
    const user = userEvent.setup();
    render(<WidgetInstallTip />);

    expect(
      await screen.findByText(/Tip: Add the ParkLink Home-Screen Widget/i)
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Dismiss widget tip/i }));
    await waitFor(() => {
      expect(
        screen.queryByText(/Tip: Add the ParkLink Home-Screen Widget/i)
      ).not.toBeInTheDocument();
    });
    expect(mocks.store.get('parklink_widget_tip_dismissed_v1')).toBe('true');
  });

  it('stays hidden once dismissed or on non-Android web', async () => {
    mocks.store.set('parklink_widget_tip_dismissed_v1', 'true');
    const { rerender } = render(<WidgetInstallTip />);
    await waitFor(() => {
      expect(screen.queryByText(/Home-Screen Widget/i)).not.toBeInTheDocument();
    });

    mocks.store.clear();
    mocks.supported = false;
    rerender(<WidgetInstallTip />);
    expect(screen.queryByText(/Home-Screen Widget/i)).not.toBeInTheDocument();
  });
});
