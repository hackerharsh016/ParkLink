import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Html5Qrcode } from 'html5-qrcode';
import { Camera, Keyboard, SquareParking } from 'lucide-react';
import { useAuth } from '@/app/AuthContext';
import { SetupRequiredBanner } from '@/app/Guards';
import { useIpede } from '@/app/IpedeContext';
import { useOffline } from '@/app/OfflineContext';
import { Button, Card, DemoBadge, StateBanner } from '@/components/ui';
import { haversineMeters } from '@/domain/geo';
import { QrTokenInputSchema } from '@/domain/schemas';
import type { QrResolutionResult } from '@/domain/types';
import { resolveQrToken, submitParkCommand } from '@/services/api';

const READER_ID = 'parklink-qr-reader';

export function ScanQrPage() {
  const { configured, user, selectedVehicleType, getOrCreateVehicle } = useAuth();
  const { machine } = useIpede();
  const { refreshQueue } = useOffline();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const [manualCode, setManualCode] = useState('');
  const [scannerActive, setScannerActive] = useState(false);
  const [scannerError, setScannerError] = useState<string | null>(null);
  const [resolved, setResolved] = useState<QrResolutionResult | null>(null);
  const [resolvedToken, setResolvedToken] = useState<string>('');
  const [gpsMismatchConfirmed, setGpsMismatchConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'info' | 'warning' | 'error'; text: string } | null>(null);

  const scannerRef = useRef<Html5Qrcode | null>(null);

  const stopScanner = async () => {
    const s = scannerRef.current;
    scannerRef.current = null;
    if (s) {
      try {
        if (s.isScanning) await s.stop();
        s.clear();
      } catch {
        // Ignore cleanup errors
      }
    }
    setScannerActive(false);
  };

  useEffect(() => {
    return () => {
      void stopScanner();
    };
  }, []);

  if (!configured) return <SetupRequiredBanner />;

  const handleResolve = async (rawText: string) => {
    setFeedback(null);
    setResolved(null);
    setGpsMismatchConfirmed(false);

    // Security invariant: NEVER auto-navigate to arbitrary scanned URLs
    const trimmed = rawText.trim().toUpperCase();
    const parsed = QrTokenInputSchema.safeParse(trimmed);
    if (!parsed.success) {
      setFeedback({
        tone: 'error',
        text: 'Invalid QR code. Only ParkLink zone tokens (starting with PKL-) are accepted — external URLs are never opened.',
      });
      return;
    }

    if (!user) {
      setFeedback({ tone: 'warning', text: 'Sign in first to resolve and confirm a zone QR code.' });
      return;
    }

    setBusy(true);
    try {
      const res = await resolveQrToken(parsed.data);
      setResolved(res);
      setResolvedToken(parsed.data);
      if (!res.valid) {
        setFeedback({ tone: 'error', text: res.message ?? 'QR code rejected by server.' });
      }
    } catch (err) {
      setFeedback({ tone: 'error', text: err instanceof Error ? err.message : 'Unable to resolve QR token.' });
    } finally {
      setBusy(false);
    }
  };

  const startCameraScan = async () => {
    setScannerError(null);
    setFeedback(null);
    try {
      const qr = new Html5Qrcode(READER_ID);
      scannerRef.current = qr;
      setScannerActive(true);
      await qr.start(
        { facingMode: 'environment' },
        { fps: 8, qrbox: { width: 220, height: 220 } },
        (decodedText) => {
          void stopScanner();
          void handleResolve(decodedText);
        },
        () => {
          // Ignore per-frame decode misses
        }
      );
    } catch (err) {
      setScannerActive(false);
      setScannerError(
        err instanceof Error
          ? `Camera unavailable: ${err.message}. Use manual token entry below.`
          : 'Camera permission denied or unavailable. Use manual token entry below.'
      );
    }
  };

  const gpsDistanceM =
    resolved?.valid && resolved.zone && machine.lastFix
      ? haversineMeters(
          machine.lastFix.lat,
          machine.lastFix.lng,
          resolved.zone.centroidLat,
          resolved.zone.centroidLng
        )
      : null;

  const hasGpsMismatch = gpsDistanceM !== null && gpsDistanceM > 200;

  const handleConfirmPark = async () => {
    if (!user || !resolved?.valid || !resolved.zone) return;
    if (hasGpsMismatch && !gpsMismatchConfirmed) {
      setFeedback({
        tone: 'warning',
        text: 'Confirm you are physically stationary at this zone before submitting.',
      });
      return;
    }

    setBusy(true);
    setFeedback(null);
    try {
      const vehicle = await getOrCreateVehicle(selectedVehicleType);
      const res = await submitParkCommand(user.id, {
        eventId: crypto.randomUUID(),
        zoneId: resolved.zone.id,
        vehicleId: vehicle.id,
        vehicleType: selectedVehicleType,
        source: 'qr',
        observedAt: new Date().toISOString(),
        channel: scannerActive ? 'qr_scan' : 'qr_manual',
        qrToken: resolvedToken,
        evidence: {
          gpsMismatchConfirmed: hasGpsMismatch ? gpsMismatchConfirmed : undefined,
          accuracyM: machine.lastFix?.accuracyM,
        },
        savedPosition: machine.lastFix
          ? { lat: machine.lastFix.lat, lng: machine.lastFix.lng, accuracyM: machine.lastFix.accuracyM }
          : undefined,
      });
      await refreshQueue();
      if (res.queued) {
        setFeedback({ tone: 'warning', text: 'Pending sync: QR parking command queued offline.' });
      } else {
        void queryClient.invalidateQueries({ queryKey: ['activeSession'] });
        void queryClient.invalidateQueries({ queryKey: ['eligibleZones'] });
        void queryClient.invalidateQueries({ queryKey: ['liveZoneStates'] });
        void queryClient.invalidateQueries({ queryKey: ['publicActiveCounts'] });
        void queryClient.invalidateQueries({ queryKey: ['sessionHistory'] });
        navigate('/session');
      }
    } catch (err) {
      setFeedback({ tone: 'error', text: err instanceof Error ? err.message : 'Unable to confirm QR parking.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-lg mx-auto space-y-4">
      <div>
        <h1 className="text-xl font-bold text-[#142B2A]">Scan Zone QR Code</h1>
        <p className="text-sm text-[#526662]">
          A QR code identifies an authorized parking zone — never a guaranteed vacancy. You will
          always confirm before a parking session starts.
        </p>
      </div>

      {feedback ? <StateBanner tone={feedback.tone} message={feedback.text} /> : null}
      {scannerError ? <StateBanner tone="warning" message={scannerError} /> : null}

      <Card className="space-y-3">
        <div
          id={READER_ID}
          className={`w-full rounded-[10px] overflow-hidden bg-[#142B2A] ${
            scannerActive ? 'min-h-[260px]' : 'hidden'
          }`}
        />

        {scannerActive ? (
          <Button variant="secondary" className="w-full" onClick={() => void stopScanner()}>
            Stop Camera
          </Button>
        ) : (
          <Button className="w-full" size="lg" onClick={() => void startCameraScan()}>
            <Camera className="h-5 w-5" aria-hidden="true" />
            Open Camera Scanner
          </Button>
        )}
      </Card>

      <Card className="space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Keyboard className="h-4 w-4 text-[#087F76]" aria-hidden="true" />
          Manual Code Fallback
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleResolve(manualCode);
          }}
          className="flex gap-2"
        >
          <input
            type="text"
            value={manualCode}
            onChange={(e) => setManualCode(e.target.value)}
            placeholder="PKL-DEMO-DH01"
            aria-label="Manual QR zone code"
            className="flex-1 min-h-[48px] px-3 rounded-[10px] border border-[#D5E1DE] font-mono text-sm uppercase"
          />
          <Button type="submit" variant="secondary" loading={busy}>
            Check
          </Button>
        </form>
        <p className="text-xs text-[#526662]">
          Demo zone code (when seeded): <code className="font-mono">PKL-DEMO-DH01</code>
        </p>
      </Card>

      {resolved?.valid && resolved.zone ? (
        <Card className="border-[#087F76] space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-xs font-semibold text-[#526662]">
                  {resolved.zone.code}
                </span>
                {resolved.isDemo ? <DemoBadge /> : null}
              </div>
              <h2 className="text-lg font-bold">{resolved.zone.name}</h2>
              <p className="text-sm text-[#526662]">{resolved.zone.area}</p>
            </div>
          </div>

          {!resolved.eligible ? (
            <StateBanner
              tone="error"
              title="Zone not eligible for parking"
              message={resolved.ineligibleReason ?? 'This zone cannot accept new sessions right now.'}
            />
          ) : (
            <>
              {hasGpsMismatch ? (
                <div className="bg-[#FEF6E4] border border-[#F0D395] rounded-[10px] p-3 space-y-2 text-xs text-[#5C3D00]">
                  <p className="font-semibold">
                    GPS mismatch warning (~{Math.round(gpsDistanceM ?? 0)} m from zone center)
                  </p>
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={gpsMismatchConfirmed}
                      onChange={(e) => setGpsMismatchConfirmed(e.target.checked)}
                      className="mt-0.5 h-4 w-4"
                    />
                    <span>I confirm I am physically parked and stationary at this zone.</span>
                  </label>
                </div>
              ) : null}

              <Button
                size="lg"
                className="w-full"
                loading={busy}
                onClick={() => void handleConfirmPark()}
              >
                <SquareParking className="h-5 w-5" aria-hidden="true" />
                Confirm Mark Parked ({selectedVehicleType})
              </Button>
            </>
          )}
        </Card>
      ) : null}
    </div>
  );
}
