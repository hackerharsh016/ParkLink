import { useState, type FormEvent } from 'react';
import { Camera, Cpu, Plus, Radio, WifiOff } from 'lucide-react';
import { Badge, Button, Card, StateBanner } from '@/components/ui';
import { IotDemoDeviceSchema } from '@/domain/schemas';
import { STRINGS } from '@/domain/strings';

// STRICTLY FRONTEND-ONLY MODULE (SRS UI-01, UI-02).
// ZERO network calls, ZERO credential capture/persistence, ZERO backend tables, ZERO telemetry.

interface MockDevice {
  id: string;
  name: string;
  deviceType: 'camera_lpr' | 'overhead_sensor' | 'lane_counter';
  protocol: 'RTSP' | 'ONVIF' | 'MQTT';
  endpointPreview: string;
  zoneLabel: string;
  demoStatus: 'mock_standby' | 'not_connected';
}

const INITIAL_FIXTURE_DEVICES: MockDevice[] = [
  {
    id: 'mock-01',
    name: 'Corner Overhead Concept A',
    deviceType: 'overhead_sensor',
    protocol: 'MQTT',
    endpointPreview: 'mqtt://example-invalid.local/zone-demo',
    zoneLabel: 'DH-DEMO-01 (Dharampeth)',
    demoStatus: 'not_connected',
  },
  {
    id: 'mock-02',
    name: 'Side-Lane Entry Camera Concept',
    deviceType: 'camera_lpr',
    protocol: 'RTSP',
    endpointPreview: 'rtsp://example-invalid.local/stream-mock',
    zoneLabel: 'SB-DEMO-01 (Sitabuldi)',
    demoStatus: 'mock_standby',
  },
  {
    id: 'mock-03',
    name: 'Bay Counter Concept B',
    deviceType: 'lane_counter',
    protocol: 'ONVIF',
    endpointPreview: 'http://example-invalid.local/onvif-mock',
    zoneLabel: 'SD-DEMO-01 (Sadar)',
    demoStatus: 'not_connected',
  },
];

export function IotDemoPage() {
  const [devices, setDevices] = useState<MockDevice[]>(INITIAL_FIXTURE_DEVICES);
  const [showWizard, setShowWizard] = useState(false);
  const [name, setName] = useState('');
  const [deviceType, setDeviceType] = useState<MockDevice['deviceType']>('overhead_sensor');
  const [protocol, setProtocol] = useState<MockDevice['protocol']>('MQTT');
  const [endpointPreview, setEndpointPreview] = useState('');
  const [zoneLabel, setZoneLabel] = useState('DH-DEMO-01 (Dharampeth)');
  const [formError, setFormError] = useState<string | null>(null);
  const [formNotice, setFormNotice] = useState<string | null>(null);

  const handleAddMockDevice = (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setFormNotice(null);

    const parsed = IotDemoDeviceSchema.safeParse({
      name,
      deviceType,
      protocol,
      endpointPreview,
      zoneLabel,
    });

    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? 'Invalid mock configuration');
      return;
    }

    // Stored in local React state ONLY — discarded on refresh, zero network calls
    setDevices((prev) => [
      {
        id: `mock-${Date.now()}`,
        ...parsed.data,
        demoStatus: 'not_connected',
      },
      ...prev,
    ]);
    setName('');
    setEndpointPreview('');
    setShowWizard(false);
    setFormNotice(
      'Added locally to in-memory demo list only. No device was contacted, no credentials were saved, and parking occupancy was not modified.'
    );
  };

  return (
    <div className="space-y-5">
      {/* Mandatory prominent label */}
      <div className="bg-[#FEF6E4] border-2 border-[#946200] rounded-[12px] p-4 flex items-start gap-3">
        <WifiOff className="h-6 w-6 text-[#946200] shrink-0 mt-0.5" aria-hidden="true" />
        <div>
          <p className="font-bold text-base text-[#5C3D00]">{STRINGS.iotMockBanner}</p>
          <p className="text-sm text-[#5C3D00]">
            This concept screen illustrates potential future hardware onboarding using local static
            fixtures only. It does <strong>not</strong> connect to any camera/sensor, capture or
            store credentials, run object detection, open streams, receive MQTT telemetry, or modify
            parking availability.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold text-[#142B2A]">
            IoT Integration Concept <Badge tone="amber">{STRINGS.iotMockBanner}</Badge>
          </h1>
          <p className="text-sm text-[#526662]">
            Future hardware placeholder — excluded from active SRS v1.1 backend scope.
          </p>
        </div>
        <Button onClick={() => setShowWizard(!showWizard)}>
          <Plus className="h-4 w-4" aria-hidden="true" /> Add Device (Mock Wizard)
        </Button>
      </div>

      {formNotice ? <StateBanner tone="info" message={formNotice} /> : null}

      {showWizard ? (
        <Card className="border-[#946200] space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-bold text-base">Add Device Wizard — {STRINGS.iotMockBanner}</h2>
            <Badge tone="amber">Local validation only</Badge>
          </div>
          {formError ? <StateBanner tone="error" message={formError} /> : null}
          <form onSubmit={handleAddMockDevice} className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
            <div>
              <label className="block text-xs font-semibold mb-1">Device Label</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Lane Sensor Concept C"
                className="w-full min-h-[42px] px-3 rounded-[8px] border border-[#D5E1DE]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Device Type</label>
              <select
                value={deviceType}
                onChange={(e) => setDeviceType(e.target.value as MockDevice['deviceType'])}
                className="w-full min-h-[42px] px-3 rounded-[8px] border border-[#D5E1DE] bg-white"
              >
                <option value="overhead_sensor">Overhead occupancy sensor</option>
                <option value="camera_lpr">Side-lane camera concept</option>
                <option value="lane_counter">Lane passage counter</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Mock Protocol</label>
              <select
                value={protocol}
                onChange={(e) => setProtocol(e.target.value as MockDevice['protocol'])}
                className="w-full min-h-[42px] px-3 rounded-[8px] border border-[#D5E1DE] bg-white"
              >
                <option value="MQTT">MQTT (mock only)</option>
                <option value="RTSP">RTSP (mock only)</option>
                <option value="ONVIF">ONVIF (mock only)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Assigned Zone Label</label>
              <select
                value={zoneLabel}
                onChange={(e) => setZoneLabel(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-[8px] border border-[#D5E1DE] bg-white"
              >
                <option value="DH-DEMO-01 (Dharampeth)">DH-DEMO-01 (Dharampeth)</option>
                <option value="SB-DEMO-01 (Sitabuldi)">SB-DEMO-01 (Sitabuldi)</option>
                <option value="SD-DEMO-01 (Sadar)">SD-DEMO-01 (Sadar)</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold mb-1">
                Placeholder Endpoint (do NOT enter real credentials or live IPs)
              </label>
              <input
                value={endpointPreview}
                onChange={(e) => setEndpointPreview(e.target.value)}
                placeholder="mqtt://example-invalid.local/demo-topic"
                className="w-full min-h-[42px] px-3 rounded-[8px] border border-[#D5E1DE] font-mono"
              />
            </div>
            <div className="sm:col-span-2 flex gap-2">
              <Button type="submit">Add to Local Mock List</Button>
              <Button type="button" variant="secondary" onClick={() => setShowWizard(false)}>
                Cancel
              </Button>
            </div>
          </form>
        </Card>
      ) : null}

      {/* Illustrative ROI / Monitoring Preview */}
      <Card className="space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h2 className="font-bold text-base">Illustrative Monitoring Preview (Static Concept)</h2>
          <Badge tone="amber">{STRINGS.iotMockBanner}</Badge>
        </div>
        <div className="border-2 border-dashed border-[#D5E1DE] rounded-[10px] p-6 bg-[#F5F8F7] text-center space-y-2">
          <Camera className="h-8 w-8 text-[#526662] mx-auto" aria-hidden="true" />
          <p className="text-sm font-semibold text-[#142B2A]">
            No video stream or telemetry connected
          </p>
          <p className="text-xs text-[#526662] max-w-md mx-auto">
            In a future hardware phase, an authorized edge gateway could publish whole-zone
            occupancy snapshots into the exact same ParkLink Data Fusion Engine. This prototype uses
            manual operator snapshots, QR confirmation, and citizen actions instead.
          </p>
        </div>
      </Card>

      {/* Fixture Device Cards */}
      <div className="grid gap-3 md:grid-cols-3">
        {devices.map((d) => (
          <Card key={d.id} className="space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                {d.deviceType === 'camera_lpr' ? (
                  <Camera className="h-4 w-4 text-[#526662]" aria-hidden="true" />
                ) : d.deviceType === 'overhead_sensor' ? (
                  <Radio className="h-4 w-4 text-[#526662]" aria-hidden="true" />
                ) : (
                  <Cpu className="h-4 w-4 text-[#526662]" aria-hidden="true" />
                )}
                <h3 className="font-semibold text-sm">{d.name}</h3>
              </div>
            </div>
            <p className="text-xs text-[#526662]">{d.zoneLabel}</p>
            <p className="font-mono text-[11px] bg-[#EFF3F2] px-2 py-1 rounded truncate">
              {d.protocol}: {d.endpointPreview}
            </p>
            <div className="flex items-center justify-between pt-1">
              <Badge tone="amber">Not connected</Badge>
              <span className="text-[10px] text-[#526662]">Fixture only</span>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
