import { Link } from 'react-router-dom';
import { Bell, LogOut, MapPin, Shield } from 'lucide-react';
import { useAuth } from '@/app/AuthContext';
import { useIpede } from '@/app/IpedeContext';
import { useOffline } from '@/app/OfflineContext';
import { Badge, Button, Card, StateBanner } from '@/components/ui';
import { clearUserQueue } from '@/services/offlineQueue';

export function SettingsPage() {
  const { user, profile, signOut, selectedVehicleType, setSelectedVehicleType } = useAuth();
  const {
    consentGranted,
    setConsentGranted,
    locationPermission,
    notificationPermission,
    requestLocationPermission,
    requestNotificationPermission,
    machine,
    stopAssistance,
  } = useIpede();
  const { pendingItems, refreshQueue } = useOffline();

  const handleSignOut = async () => {
    if (pendingItems.length > 0 && user) {
      const ok = window.confirm(
        `You have ${pendingItems.length} unsynced offline command(s). Signing out will clear local pending actions to prevent cross-account replay. Continue?`
      );
      if (!ok) return;
      await clearUserQueue(user.id);
      await refreshQueue();
    }
    stopAssistance();
    await signOut();
  };

  return (
    <div className="max-w-lg mx-auto space-y-4">
      <h1 className="text-xl font-bold text-[#142B2A]">Settings & Privacy</h1>

      <Card className="space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <p className="font-semibold text-sm">{profile?.display_name || 'Guest Driver'}</p>
            <p className="text-xs text-[#526662]">
              {user ? `${user.email} • Role: ${profile?.role ?? 'citizen'}` : 'Not signed in'}
            </p>
          </div>
          {user ? (
            <Button variant="secondary" size="sm" onClick={() => void handleSignOut()}>
              <LogOut className="h-4 w-4" aria-hidden="true" /> Sign out
            </Button>
          ) : (
            <Link to="/auth">
              <Button size="sm">Sign in</Button>
            </Link>
          )}
        </div>

        <div className="pt-2 border-t border-[#EFF3F2]">
          <p className="text-xs font-semibold text-[#526662] mb-2">Default Vehicle Class</p>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant={selectedVehicleType === 'car' ? 'primary' : 'secondary'}
              onClick={() => setSelectedVehicleType('car')}
            >
              Car
            </Button>
            <Button
              size="sm"
              variant={selectedVehicleType === 'two_wheeler' ? 'primary' : 'secondary'}
              onClick={() => setSelectedVehicleType('two_wheeler')}
            >
              Two-Wheeler
            </Button>
          </div>
        </div>
      </Card>

      <Card className="space-y-3">
        <div className="flex items-center gap-2 font-semibold text-sm">
          <MapPin className="h-4 w-4 text-[#087F76]" aria-hidden="true" />
          IPEDE Parking Assistance Consent
        </div>
        <p className="text-xs text-[#526662]">
          When enabled and started by you, ParkLink performs discrete location checks targeting a
          5-second interval <strong>only while the app is open and active</strong>. No continuous
          background GPS tracking service is used, and raw location trails are never uploaded.
        </p>

        <label className="flex items-center justify-between gap-3 py-1 cursor-pointer">
          <span className="text-sm font-medium">Allow triggered foreground assistance</span>
          <input
            type="checkbox"
            checked={consentGranted}
            onChange={(e) => void setConsentGranted(e.target.checked)}
            className="h-5 w-5 accent-[#087F76]"
          />
        </label>

        <div className="flex items-center justify-between text-xs pt-2 border-t border-[#EFF3F2]">
          <span>
            Location permission: <Badge tone={locationPermission === 'granted' ? 'teal' : 'neutral'}>{locationPermission}</Badge>
          </span>
          <Button variant="secondary" size="sm" onClick={() => void requestLocationPermission()}>
            Request access
          </Button>
        </div>

        <p className="text-xs text-[#526662]">
          Current engine state: <strong>{machine.state}</strong> ({machine.samplingStatus}).
        </p>
      </Card>

      <Card className="space-y-3">
        <div className="flex items-center gap-2 font-semibold text-sm">
          <Bell className="h-4 w-4 text-[#087F76]" aria-hidden="true" />
          Local Notifications
        </div>
        <p className="text-xs text-[#526662]">
          Used on Android to show contextual Parked / Leaving actions. ParkLink does not read
          notifications from other apps and does not guarantee a permanent notification panel.
        </p>
        <div className="flex items-center justify-between text-xs">
          <span>
            Notification permission:{' '}
            <Badge tone={notificationPermission === 'granted' ? 'teal' : 'neutral'}>
              {notificationPermission}
            </Badge>
          </span>
          <Button variant="secondary" size="sm" onClick={() => void requestNotificationPermission()}>
            Enable alerts
          </Button>
        </div>
      </Card>

      <Card className="space-y-2">
        <div className="flex items-center gap-2 font-semibold text-sm">
          <Shield className="h-4 w-4 text-[#087F76]" aria-hidden="true" />
          Privacy & Data Retention
        </div>
        <p className="text-xs text-[#526662]">
          Rolling location samples stay on-device (max 40 fixes) and are cleared on pause, expiry,
          or session close. Only minimal event evidence and an optional private saved parking point
          are stored. Suggested session retention for field deployments is 30 days.
        </p>
        <StateBanner
          tone="info"
          message="No Bluetooth, negative crowdsourcing, visual crowdsourcing, mobile scanning, or background location permissions are used in ParkLink v1.1."
        />
      </Card>
    </div>
  );
}
