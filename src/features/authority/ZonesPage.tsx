import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import QRCode from 'qrcode';
import { Lock, Plus, QrCode, Unlock } from 'lucide-react';
import { ParkingMap } from '@/components/ParkingMap';
import {
  Badge,
  Button,
  Card,
  DemoBadge,
  LegalStatusBadge,
  LoadingState,
  SafetyStatusBadge,
  StateBanner,
} from '@/components/ui';
import { STRINGS } from '@/domain/strings';
import type {
  AuthorityZone,
  LegalStatus,
  ParkingOrientation,
  SafetyStatus,
  ZoneGeoJson,
} from '@/domain/types';
import {
  fetchAllZonesAuthority,
  generateZoneQrToken,
  listZoneQrTokens,
  revokeZoneQrToken,
  saveAuthorityZone,
  toggleZoneClosure,
} from '@/services/api';

export function AuthorityZonesPage() {
  const queryClient = useQueryClient();
  const zonesQuery = useQuery({
    queryKey: ['authorityZones'],
    queryFn: fetchAllZonesAuthority,
  });

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drawMode, setDrawMode] = useState<'none' | 'polygon' | 'curb_segment'>('none');
  const [draftVertices, setDraftVertices] = useState<Array<[number, number]>>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'info' | 'warning' | 'error'; text: string } | null>(null);

  // Form state
  const [editingZoneId, setEditingZoneId] = useState<string | null>(null);
  const [expectedRevision, setExpectedRevision] = useState<number | null>(null);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [area, setArea] = useState<string>('Dharampeth');
  const [addressHint, setAddressHint] = useState('');
  const [orientation, setOrientation] = useState<ParkingOrientation>('parallel');
  const [legalStatus, setLegalStatus] = useState<LegalStatus>('candidate');
  const [safetyStatus, setSafetyStatus] = useState<SafetyStatus>('unassessed');
  const [approvalRef, setApprovalRef] = useState('');
  const [accessRestrictions, setAccessRestrictions] = useState('');
  const [segmentBufferM, setSegmentBufferM] = useState(4);
  const [carCapacity, setCarCapacity] = useState(10);
  const [twoWheelerCapacity, setTwoWheelerCapacity] = useState(20);
  const [isPublished, setIsPublished] = useState(false);
  const [isDemo, setIsDemo] = useState(true);
  const [reason, setReason] = useState('Zone created / updated via authority portal');

  // QR state
  const [generatedQr, setGeneratedQr] = useState<{
    token: string;
    dataUrl: string;
    zoneCode: string;
    zoneName: string;
  } | null>(null);

  const tokensQuery = useQuery({
    queryKey: ['zoneQrTokens', selectedId],
    enabled: Boolean(selectedId),
    queryFn: () => listZoneQrTokens(selectedId!),
  });

  const loadZoneIntoForm = (z: AuthorityZone) => {
    setSelectedId(z.id);
    setEditingZoneId(z.id);
    setExpectedRevision(z.revision);
    setCode(z.code);
    setName(z.name);
    setArea(z.area);
    setAddressHint(z.addressHint);
    setOrientation(z.orientation);
    setLegalStatus(z.legalStatus);
    setSafetyStatus(z.safetyStatus);
    setApprovalRef(z.approvalRef ?? '');
    setAccessRestrictions(z.accessRestrictions);
    setSegmentBufferM(Number(z.segmentBufferM) || 4);
    setCarCapacity(z.carCapacity);
    setTwoWheelerCapacity(z.twoWheelerCapacity);
    setIsPublished(z.isPublished);
    setIsDemo(z.isDemo);
    setDrawMode('none');
    if (z.geojson.type === 'Polygon') {
      const ring = z.geojson.coordinates[0] ?? [];
      setDraftVertices(
        ring.slice(0, -1).map(([lng, lat]) => [lng, lat] as [number, number])
      );
    } else {
      setDraftVertices(
        z.geojson.coordinates.map(([lng, lat]) => [lng, lat] as [number, number])
      );
    }
    setGeneratedQr(null);
  };

  const startNewZone = (mode: 'polygon' | 'curb_segment') => {
    setSelectedId(null);
    setEditingZoneId(null);
    setExpectedRevision(null);
    setCode('');
    setName('');
    setAddressHint('');
    setLegalStatus('candidate');
    setSafetyStatus('unassessed');
    setApprovalRef('');
    setAccessRestrictions('');
    setIsPublished(false);
    setIsDemo(true);
    setDraftVertices([]);
    setDrawMode(mode);
    setGeneratedQr(null);
    setMsg({
      tone: 'info',
      text: `Click on the map to place ${
        mode === 'polygon' ? 'at least 3 vertices' : 'at least 2 points'
      } for the new zone.`,
    });
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setMsg(null);
    const geometryType = drawMode === 'curb_segment' ? 'curb_segment' : 'polygon';
    let geojson: ZoneGeoJson;

    if (geometryType === 'polygon') {
      if (draftVertices.length < 3) {
        setMsg({ tone: 'error', text: 'Place at least 3 vertices on the map for a polygon zone.' });
        return;
      }
      const closed = [...draftVertices, draftVertices[0]];
      geojson = { type: 'Polygon', coordinates: [closed] };
    } else {
      if (draftVertices.length < 2) {
        setMsg({ tone: 'error', text: 'Place at least 2 points on the map for a curb segment.' });
        return;
      }
      geojson = { type: 'LineString', coordinates: draftVertices };
    }

    setBusy(true);
    try {
      const saved = await saveAuthorityZone({
        zoneId: editingZoneId,
        expectedRevision,
        code,
        name,
        area,
        addressHint,
        geometryType,
        geojson,
        segmentBufferM,
        orientation,
        legalStatus,
        safetyStatus,
        approvalRef,
        accessRestrictions,
        operatingHours: { timezone: 'Asia/Kolkata', always_open: true },
        isPublished,
        isDemo,
        carCapacity,
        twoWheelerCapacity,
        reason,
      });
      setExpectedRevision(saved.revision);
      setEditingZoneId(saved.id);
      setSelectedId(saved.id);
      setDrawMode('none');
      setMsg({ tone: 'info', text: `Saved ${saved.code} (revision ${saved.revision}).` });
      void queryClient.invalidateQueries({ queryKey: ['authorityZones'] });
      void queryClient.invalidateQueries({ queryKey: ['eligibleZones'] });
    } catch (err) {
      setMsg({ tone: 'error', text: err instanceof Error ? err.message : 'Could not save zone.' });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleClosure = async (zone: AuthorityZone) => {
    const promptMsg = zone.isClosed
      ? `Reopen ${zone.code}? Enter reason:`
      : `Temporarily close ${zone.code}? Citizens will immediately stop receiving recommendations. Enter reason:`;
    const r = window.prompt(promptMsg, zone.isClosed ? 'Maintenance completed' : 'Temporary road closure');
    if (!r || r.trim().length < 3) return;
    setBusy(true);
    try {
      await toggleZoneClosure(zone.id, !zone.isClosed, r.trim());
      setMsg({ tone: 'info', text: `${zone.code} ${zone.isClosed ? 'reopened' : 'closed'} and audited.` });
      void queryClient.invalidateQueries({ queryKey: ['authorityZones'] });
      void queryClient.invalidateQueries({ queryKey: ['eligibleZones'] });
      void queryClient.invalidateQueries({ queryKey: ['notices'] });
    } catch (err) {
      setMsg({ tone: 'error', text: err instanceof Error ? err.message : 'Closure update failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateQr = async (zoneId: string) => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await generateZoneQrToken(zoneId);
      // Encode opaque token only (NOT an external URL)
      const dataUrl = await QRCode.toDataURL(res.token, { width: 280, margin: 2 });
      setGeneratedQr({
        token: res.token,
        dataUrl,
        zoneCode: res.zoneCode,
        zoneName: res.zoneName,
      });
      void queryClient.invalidateQueries({ queryKey: ['zoneQrTokens', zoneId] });
      setMsg({
        tone: 'warning',
        text: 'Save or print this QR now — the server stores only its SHA-256 hash and cannot display the plaintext again.',
      });
    } catch (err) {
      setMsg({ tone: 'error', text: err instanceof Error ? err.message : 'Failed to generate QR.' });
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeQr = async (tokenId: string) => {
    if (!window.confirm('Revoke this QR token? Printed codes using it will immediately be rejected.')) return;
    setBusy(true);
    try {
      await revokeZoneQrToken(tokenId, 'Revoked via authority portal');
      void queryClient.invalidateQueries({ queryKey: ['zoneQrTokens', selectedId] });
    } catch (err) {
      setMsg({ tone: 'error', text: err instanceof Error ? err.message : 'Failed to revoke token.' });
    } finally {
      setBusy(false);
    }
  };

  if (zonesQuery.isLoading) return <LoadingState label="Loading parking zones..." />;

  const zones = zonesQuery.data ?? [];
  const selectedZone = zones.find((z) => z.id === selectedId) ?? null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold text-[#142B2A]">GIS Parking-Zone Management</h1>
          <p className="text-sm text-[#526662]">
            Legal status and physical safety are independent. Candidate, prohibited, unsafe, and
            closed zones are never recommended to citizens.
          </p>
        </div>
        <div className="flex gap-2">
          <Button size="sm" onClick={() => startNewZone('polygon')}>
            <Plus className="h-4 w-4" aria-hidden="true" /> New Polygon
          </Button>
          <Button variant="secondary" size="sm" onClick={() => startNewZone('curb_segment')}>
            <Plus className="h-4 w-4" aria-hidden="true" /> New Curb Segment
          </Button>
        </div>
      </div>

      {msg ? <StateBanner tone={msg.tone} message={msg.text} /> : null}

      <ParkingMap
        zones={zones.map((z) => ({
          id: z.id,
          code: z.code,
          name: z.name,
          geojson: z.geojson,
          centroidLat: z.centroidLat,
          centroidLng: z.centroidLng,
          legalStatus: z.legalStatus,
          isClosed: z.isClosed,
        }))}
        selectedZoneId={selectedId}
        onSelectZone={(id) => {
          const z = zones.find((item) => item.id === id);
          if (z) loadZoneIntoForm(z);
        }}
        heightClass="h-80"
        drawMode={drawMode}
        draftVertices={draftVertices}
        onAddDraftVertex={(pt) => setDraftVertices((prev) => [...prev, pt])}
      />

      <div className="grid gap-4 lg:grid-cols-5">
        {/* Zones list */}
        <Card className="lg:col-span-2 space-y-2 max-h-[600px] overflow-y-auto">
          <h2 className="font-bold text-sm">All Zones ({zones.length})</h2>
          {zones.map((z) => (
            <button
              key={z.id}
              type="button"
              onClick={() => loadZoneIntoForm(z)}
              className={`w-full text-left p-3 rounded-[10px] border transition-colors cursor-pointer space-y-1 ${
                selectedId === z.id
                  ? 'border-[#087F76] bg-[#E6F4F2]'
                  : 'border-[#D5E1DE] bg-white hover:bg-[#F5F8F7]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs font-bold">{z.code}</span>
                {z.isDemo ? <DemoBadge /> : null}
              </div>
              <p className="font-semibold text-sm">{z.name}</p>
              <div className="flex flex-wrap gap-1">
                <LegalStatusBadge status={z.legalStatus} />
                <SafetyStatusBadge status={z.safetyStatus} />
                {z.isClosed ? <Badge tone="red">closed</Badge> : null}
                {!z.isPublished ? <Badge tone="neutral">unpublished</Badge> : null}
              </div>
            </button>
          ))}
        </Card>

        {/* Zone Editor + QR Management */}
        <div className="lg:col-span-3 space-y-4">
          <Card className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-base">
                {editingZoneId ? `Edit Zone (rev ${expectedRevision})` : 'Create New Zone'}
              </h2>
              {selectedZone ? (
                <Button
                  size="sm"
                  variant={selectedZone.isClosed ? 'primary' : 'danger'}
                  onClick={() => void handleToggleClosure(selectedZone)}
                >
                  {selectedZone.isClosed ? (
                    <>
                      <Unlock className="h-3.5 w-3.5" aria-hidden="true" /> Reopen Zone
                    </>
                  ) : (
                    <>
                      <Lock className="h-3.5 w-3.5" aria-hidden="true" /> Close Zone
                    </>
                  )}
                </Button>
              ) : null}
            </div>

            <form onSubmit={handleSave} className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <div>
                <label className="block text-xs font-semibold mb-1">Zone Code</label>
                <input
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  placeholder="DH-DEMO-03"
                  className="w-full min-h-[42px] px-3 rounded-[8px] border border-[#D5E1DE] font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Area</label>
                <select
                  value={area}
                  onChange={(e) => setArea(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-[8px] border border-[#D5E1DE] bg-white"
                >
                  {STRINGS.areas.map((a) => (
                    <option key={a} value={a}>
                      {a}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold mb-1">Zone Name</label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Side Lane Parking Zone"
                  className="w-full min-h-[42px] px-3 rounded-[8px] border border-[#D5E1DE]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">Legal Status</label>
                <select
                  value={legalStatus}
                  onChange={(e) => setLegalStatus(e.target.value as LegalStatus)}
                  className="w-full min-h-[42px] px-3 rounded-[8px] border border-[#D5E1DE] bg-white"
                >
                  <option value="candidate">candidate (internal review)</option>
                  <option value="approved">approved</option>
                  <option value="prohibited">prohibited</option>
                  <option value="unverified">unverified</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">Physical Safety</label>
                <select
                  value={safetyStatus}
                  onChange={(e) => setSafetyStatus(e.target.value as SafetyStatus)}
                  className="w-full min-h-[42px] px-3 rounded-[8px] border border-[#D5E1DE] bg-white"
                >
                  <option value="unassessed">unassessed</option>
                  <option value="safe">safe</option>
                  <option value="caution">caution</option>
                  <option value="unsafe">unsafe</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">Car Capacity</label>
                <input
                  type="number"
                  min={0}
                  max={5000}
                  value={carCapacity}
                  onChange={(e) => setCarCapacity(Number(e.target.value))}
                  className="w-full min-h-[42px] px-3 rounded-[8px] border border-[#D5E1DE]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">Two-Wheeler Capacity</label>
                <input
                  type="number"
                  min={0}
                  max={5000}
                  value={twoWheelerCapacity}
                  onChange={(e) => setTwoWheelerCapacity(Number(e.target.value))}
                  className="w-full min-h-[42px] px-3 rounded-[8px] border border-[#D5E1DE]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">Orientation</label>
                <select
                  value={orientation}
                  onChange={(e) => setOrientation(e.target.value as ParkingOrientation)}
                  className="w-full min-h-[42px] px-3 rounded-[8px] border border-[#D5E1DE] bg-white"
                >
                  <option value="parallel">parallel</option>
                  <option value="perpendicular">perpendicular</option>
                  <option value="angled">angled</option>
                  <option value="lot">lot</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">Approval Reference</label>
                <input
                  value={approvalRef}
                  onChange={(e) => setApprovalRef(e.target.value)}
                  placeholder="DEMO-REF-..."
                  className="w-full min-h-[42px] px-3 rounded-[8px] border border-[#D5E1DE]"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold mb-1">Access Restrictions</label>
                <input
                  value={accessRestrictions}
                  onChange={(e) => setAccessRestrictions(e.target.value)}
                  placeholder="e.g. No heavy vehicles"
                  className="w-full min-h-[42px] px-3 rounded-[8px] border border-[#D5E1DE]"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold mb-1">Audit Reason</label>
                <input
                  required
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-[8px] border border-[#D5E1DE]"
                />
              </div>

              <div className="sm:col-span-2 flex flex-wrap items-center gap-4">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isPublished}
                    onChange={(e) => setIsPublished(e.target.checked)}
                    className="h-4 w-4 accent-[#087F76]"
                  />
                  <span>Publish to citizen discovery</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isDemo}
                    onChange={(e) => setIsDemo(e.target.checked)}
                    className="h-4 w-4 accent-[#946200]"
                  />
                  <span>Label as Demo data</span>
                </label>
                <button
                  type="button"
                  onClick={() => setDraftVertices([])}
                  className="text-xs underline text-[#526662] cursor-pointer"
                >
                  Clear vertices ({draftVertices.length})
                </button>
              </div>

              <div className="sm:col-span-2 flex gap-2">
                <Button type="submit" loading={busy} className="flex-1">
                  Save Zone
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() =>
                    setDrawMode(drawMode === 'none' ? 'polygon' : 'none')
                  }
                >
                  {drawMode === 'none' ? 'Edit geometry' : 'Done drawing'}
                </Button>
              </div>
            </form>
          </Card>

          {selectedZone ? (
            <Card className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-bold text-base inline-flex items-center gap-2">
                  <QrCode className="h-4 w-4 text-[#087F76]" aria-hidden="true" />
                  QR Identity Tokens — {selectedZone.code}
                </h2>
                <Button size="sm" loading={busy} onClick={() => void handleGenerateQr(selectedZone.id)}>
                  Generate / Rotate QR
                </Button>
              </div>

              {generatedQr ? (
                <div className="border border-[#087F76] rounded-[12px] p-4 bg-[#E6F4F2] flex flex-col sm:flex-row items-center gap-4">
                  <img
                    src={generatedQr.dataUrl}
                    alt={`Printable QR code for ${generatedQr.zoneCode}`}
                    className="w-40 h-40 bg-white p-2 rounded-lg border"
                  />
                  <div className="space-y-1 text-sm">
                    <p className="font-bold">{generatedQr.zoneName}</p>
                    <p className="font-mono text-base font-bold">{generatedQr.token}</p>
                    <p className="text-xs text-[#526662]">
                      Opaque token hashed in PostgreSQL. Identifies the zone only — not a vacancy.
                    </p>
                    <a
                      href={generatedQr.dataUrl}
                      download={`${generatedQr.zoneCode}-qr.png`}
                      className="inline-block text-xs font-semibold text-[#065F59] underline pt-1"
                    >
                      Download printable PNG
                    </a>
                  </div>
                </div>
              ) : null}

              <div className="space-y-1.5">
                {(tokensQuery.data ?? []).length === 0 ? (
                  <p className="text-xs text-[#526662]">No QR tokens generated for this zone yet.</p>
                ) : (
                  (tokensQuery.data ?? []).map((t) => (
                    <div
                      key={t.id}
                      className="flex items-center justify-between text-xs py-2 border-b border-[#EFF3F2] last:border-0"
                    >
                      <span>
                        v{t.version} • ends with <code className="font-mono font-bold">{t.hint}</code>{' '}
                        {t.isDemo ? <DemoBadge /> : null}
                      </span>
                      {t.revokedAt ? (
                        <Badge tone="red">Revoked</Badge>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleRevokeQr(t.id)}
                          className="text-[#B42318] font-semibold underline cursor-pointer"
                        >
                          Revoke
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}
