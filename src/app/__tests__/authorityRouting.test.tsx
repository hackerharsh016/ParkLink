import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RequireAuthority } from '../Guards';
import { CitizenLayout } from '../Layouts';

const mocks = vi.hoisted(() => ({
  auth: {
    configured: true,
    loading: false,
    profileLoading: false,
    user: { id: 'u1' } as { id: string } | null,
    isAuthority: false,
    profile: { role: 'citizen' as 'citizen' | 'operator' | 'admin' },
    signOut: vi.fn(),
  },
}));

vi.mock('../AuthContext', () => ({
  useAuth: () => mocks.auth,
}));

vi.mock('../OfflineContext', () => ({
  useOffline: () => ({
    online: true,
    pendingItems: [],
    syncing: false,
    triggerSync: vi.fn(),
  }),
}));

describe('Authority vs Citizen Portal routing', () => {
  beforeEach(() => {
    mocks.auth = {
      configured: true,
      loading: false,
      profileLoading: false,
      user: { id: 'u1' },
      isAuthority: false,
      profile: { role: 'citizen' },
      signOut: vi.fn(),
    };
  });

  it('redirects operator/admin from bare / directly to /authority', () => {
    mocks.auth.isAuthority = true;
    mocks.auth.profile = { role: 'operator' };

    render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route element={<CitizenLayout />}>
            <Route path="/" element={<div>Citizen Home UI</div>} />
          </Route>
          <Route path="/authority" element={<div>Authority Portal UI</div>} />
        </Routes>
      </MemoryRouter>
    );

    expect(screen.getByText('Authority Portal UI')).toBeInTheDocument();
    expect(screen.queryByText('Citizen Home UI')).not.toBeInTheDocument();
  });

  it('keeps operator/admin in Citizen App when ?view=citizen is explicitly chosen', () => {
    mocks.auth.isAuthority = true;
    mocks.auth.profile = { role: 'admin' };

    render(
      <MemoryRouter initialEntries={['/?view=citizen']}>
        <Routes>
          <Route element={<CitizenLayout />}>
            <Route path="/" element={<div>Citizen Home UI</div>} />
          </Route>
          <Route path="/authority" element={<div>Authority Portal UI</div>} />
        </Routes>
      </MemoryRouter>
    );

    expect(screen.getByText('Citizen Home UI')).toBeInTheDocument();
  });

  it('keeps operator/admin in Citizen App for widget deep link /?widgetAction=park', () => {
    mocks.auth.isAuthority = true;
    mocks.auth.profile = { role: 'operator' };

    render(
      <MemoryRouter initialEntries={['/?widgetAction=park']}>
        <Routes>
          <Route element={<CitizenLayout />}>
            <Route path="/" element={<div>Citizen Home UI</div>} />
          </Route>
          <Route path="/authority" element={<div>Authority Portal UI</div>} />
        </Routes>
      </MemoryRouter>
    );

    expect(screen.getByText('Citizen Home UI')).toBeInTheDocument();
  });

  it('waits on profileLoading in RequireAuthority instead of flashing Access Restricted', () => {
    mocks.auth.profileLoading = true;
    mocks.auth.isAuthority = false;

    render(
      <MemoryRouter initialEntries={['/authority']}>
        <Routes>
          <Route element={<RequireAuthority />}>
            <Route path="/authority" element={<div>Authority Portal UI</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    );

    expect(screen.getByText(/Checking authority permissions/i)).toBeInTheDocument();
    expect(screen.queryByText(/Access Restricted/i)).not.toBeInTheDocument();
  });

  it('keeps citizen users on /', () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route element={<CitizenLayout />}>
            <Route path="/" element={<div>Citizen Home UI</div>} />
          </Route>
          <Route path="/authority" element={<div>Authority Portal UI</div>} />
        </Routes>
      </MemoryRouter>
    );

    expect(screen.getByText('Citizen Home UI')).toBeInTheDocument();
  });
});
