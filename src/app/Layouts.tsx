import { Link, Navigate, NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  Car,
  ClipboardList,
  Compass,
  Cpu,
  History,
  LayoutDashboard,
  LayoutGrid,
  MapPin,
  Megaphone,
  QrCode,
  BarChart3,
  Settings,
  ShieldCheck,
  WifiOff,
} from 'lucide-react';
import { useAuth } from './AuthContext';
import { useOffline } from './OfflineContext';
import { DemoBadge, StateBanner } from '@/components/ui';
import { STRINGS } from '@/domain/strings';
import { WidgetInstallTip } from '@/features/widget/WidgetInstallTip';

export function CitizenLayout() {
  const { isAuthority, loading, profileLoading, user } = useAuth();
  const { online, pendingItems, syncing, triggerSync } = useOffline();
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const explicitCitizenView =
    params.get('view') === 'citizen' || params.has('widgetAction');

  // If an operator/admin lands on the bare root `/`, take them straight to the Authority Portal
  // unless they explicitly chose "Switch to Citizen View" (`?view=citizen`) or arrived via a widget action.
  if (
    !loading &&
    !profileLoading &&
    isAuthority &&
    location.pathname === '/' &&
    !explicitCitizenView
  ) {
    return <Navigate to="/authority" replace />;
  }

  const navItems = [
    { to: '/', label: 'Explore', icon: Compass, end: true },
    { to: '/live', label: 'Live', icon: LayoutGrid, end: false },
    { to: '/session', label: 'Session', icon: Car, end: false },
    { to: '/scan', label: 'Scan QR', icon: QrCode, end: false },
    { to: '/settings', label: 'Settings', icon: Settings, end: false },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#F5F8F7] text-[#142B2A]">
      <header className="sticky top-0 z-30 bg-white border-b border-[#D5E1DE] pt-safe">
        <div className="max-w-5xl mx-auto px-4 h-14 flex items-center justify-between gap-2">
          <Link to="/" className="flex items-center gap-2 font-bold text-lg text-[#087F76]">
            <MapPin className="h-5 w-5" aria-hidden="true" />
            <span>{STRINGS.appName}</span>
            <DemoBadge />
          </Link>

          <div className="flex items-center gap-2">
            {isAuthority ? (
              <Link
                to="/authority"
                className="text-xs font-semibold px-3 py-1.5 rounded-full bg-[#E6F4F2] text-[#065F59] border border-[#B9DDD9] hover:bg-[#D5ECE9]"
              >
                Authority Portal
              </Link>
            ) : null}
            {!user ? (
              <Link
                to="/auth"
                className="text-xs font-semibold px-3 py-1.5 rounded-full bg-[#087F76] text-white hover:bg-[#06655E]"
              >
                Sign in
              </Link>
            ) : null}
          </div>
        </div>
      </header>

      <div className="max-w-5xl w-full mx-auto px-4 pt-3 space-y-2">
        <WidgetInstallTip />
        {!online ? (
          <StateBanner
            tone="offline"
            title="You are offline"
            message="Showing cached data. Any Parked or Leaving action will be queued safely with a UUID and synced when you reconnect."
          />
        ) : null}
        {pendingItems.length > 0 ? (
          <StateBanner
            tone="warning"
            title={`Pending sync (${pendingItems.length})`}
            message="These actions are saved on your device and not yet confirmed by the server."
            action={
              online ? (
                <button
                  onClick={() => void triggerSync()}
                  disabled={syncing}
                  className="text-xs font-semibold underline cursor-pointer"
                >
                  {syncing ? 'Syncing...' : 'Retry now'}
                </button>
              ) : null
            }
          />
        ) : null}
      </div>

      <main className="flex-1 max-w-5xl w-full mx-auto px-4 py-4 pb-24">
        <Outlet />
      </main>

      <nav
        aria-label="Citizen navigation"
        className="fixed bottom-0 inset-x-0 z-30 bg-white border-t border-[#D5E1DE] pb-safe"
      >
        <div className="max-w-5xl mx-auto grid grid-cols-5">
          {navItems.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `flex flex-col items-center justify-center py-2 min-h-[56px] text-xs font-medium transition-colors ${
                  isActive
                    ? 'text-[#087F76]'
                    : 'text-[#526662] hover:text-[#142B2A]'
                }`
              }
            >
              <Icon className="h-5 w-5 mb-0.5" aria-hidden="true" />
              <span>{label}</span>
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  );
}

export function AuthorityLayout() {
  const { profile, signOut } = useAuth();
  const { online } = useOffline();

  const links = [
    { to: '/authority', label: 'Overview', icon: LayoutDashboard, end: true },
    { to: '/authority/live', label: 'Live Parking', icon: LayoutGrid, end: false },
    { to: '/authority/zones', label: 'Parking Zones', icon: MapPin, end: false },
    { to: '/authority/observations', label: 'Observations', icon: ClipboardList, end: false },
    { to: '/authority/analytics', label: 'Analytics', icon: BarChart3, end: false },
    { to: '/authority/notices', label: 'Notices', icon: Megaphone, end: false },
    { to: '/authority/audit', label: 'Audit History', icon: History, end: false },
    { to: '/authority/iot', label: 'IoT Demo (Mock)', icon: Cpu, end: false },
  ];

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-[#F5F8F7] text-[#142B2A]">
      <aside className="lg:w-64 bg-white border-b lg:border-b-0 lg:border-r border-[#D5E1DE] flex flex-col">
        <div className="p-4 border-b border-[#D5E1DE] flex items-center justify-between lg:block">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-[#087F76]" aria-hidden="true" />
            <span className="font-bold text-base text-[#142B2A]">ParkLink Authority</span>
          </div>
          <p className="text-xs text-[#526662] mt-0.5 hidden lg:block">
            Role: <strong className="capitalize">{profile?.role ?? 'operator'}</strong>
          </p>
        </div>

        <nav
          aria-label="Authority sidebar"
          className="flex lg:flex-col overflow-x-auto lg:overflow-visible p-2 gap-1"
        >
          {links.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `flex items-center gap-2.5 px-3 py-2.5 rounded-[10px] text-sm font-medium whitespace-nowrap transition-colors min-h-[44px] ${
                  isActive
                    ? 'bg-[#E6F4F2] text-[#065F59]'
                    : 'text-[#526662] hover:bg-[#F5F8F7] hover:text-[#142B2A]'
                }`
              }
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="mt-auto p-3 border-t border-[#D5E1DE] hidden lg:flex flex-col gap-2">
          <Link
            to="/?view=citizen"
            className="text-xs font-semibold text-[#087F76] hover:underline"
          >
            ← Switch to Citizen View
          </Link>
          <button
            onClick={() => void signOut()}
            className="text-left text-xs text-[#526662] hover:text-[#B42318] cursor-pointer"
          >
            Sign out
          </button>
        </div>
      </aside>

      <div className="flex-1 flex flex-col min-w-0">
        <header className="bg-white border-b border-[#D5E1DE] px-4 md:px-6 py-3 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2 flex-wrap">
            <DemoBadge />
            <span className="text-xs text-[#526662]">
              Sitabuldi • Dharampeth • Sadar (Demonstration Baseline)
            </span>
          </div>
          <div className="flex items-center gap-3">
            {!online ? (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#B42318]">
                <WifiOff className="h-3.5 w-3.5" aria-hidden="true" /> Offline
              </span>
            ) : null}
            <Link
              to="/?view=citizen"
              className="lg:hidden text-xs font-semibold text-[#087F76] hover:underline whitespace-nowrap"
            >
              Citizen View
            </Link>
            <button
              type="button"
              onClick={() => void signOut()}
              className="lg:hidden text-xs font-medium text-[#526662] hover:text-[#B42318] cursor-pointer whitespace-nowrap"
            >
              Sign out
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 md:p-6 max-w-7xl w-full mx-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
