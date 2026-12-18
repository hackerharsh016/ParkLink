import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { getAppEnv } from '@/domain/env';
import type { FreshnessStatus, LegalStatus, ZoneGeoJson } from '@/domain/types';

export interface MapZoneItem {
  id: string;
  code: string;
  name: string;
  geojson: ZoneGeoJson;
  centroidLat: number;
  centroidLng: number;
  freshness?: FreshnessStatus;
  legalStatus?: LegalStatus;
  isClosed?: boolean;
  availableLabel?: string;
}

interface ParkingMapProps {
  zones: MapZoneItem[];
  selectedZoneId?: string | null;
  onSelectZone?: (id: string) => void;
  userPosition?: { lat: number; lng: number } | null;
  heightClass?: string;
  // Authority drawing mode
  drawMode?: 'none' | 'polygon' | 'curb_segment';
  draftVertices?: Array<[number, number]>; // [lng, lat]
  onAddDraftVertex?: (lngLat: [number, number]) => void;
}

const NAGPUR_CENTER: [number, number] = [21.1458, 79.075];

function colorForZone(zone: MapZoneItem): string {
  if (zone.isClosed) return '#B42318';
  if (zone.legalStatus === 'prohibited') return '#B42318';
  if (zone.legalStatus === 'candidate') return '#946200';
  if (zone.freshness === 'fresh') return '#087F76';
  if (zone.freshness === 'estimated') return '#946200';
  return '#526662';
}

export function ParkingMap({
  zones,
  selectedZoneId,
  onSelectZone,
  userPosition,
  heightClass = 'h-72',
  drawMode = 'none',
  draftVertices = [],
  onAddDraftVertex,
}: ParkingMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const draftLayerRef = useRef<L.LayerGroup | null>(null);
  const userMarkerRef = useRef<L.CircleMarker | null>(null);
  const [tileError, setTileError] = useState(false);

  const onAddDraftRef = useRef(onAddDraftVertex);
  onAddDraftRef.current = onAddDraftVertex;
  const drawModeRef = useRef(drawMode);
  drawModeRef.current = drawMode;

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const env = getAppEnv();
    const map = L.map(containerRef.current, {
      center: NAGPUR_CENTER,
      zoom: 13,
      zoomControl: true,
    });

    const tiles = L.tileLayer(env.mapTileUrl, {
      attribution: env.mapAttribution,
      maxZoom: 19,
    });
    tiles.on('tileerror', () => setTileError(true));
    tiles.addTo(map);

    layerGroupRef.current = L.layerGroup().addTo(map);
    draftLayerRef.current = L.layerGroup().addTo(map);

    map.on('click', (e: L.LeafletMouseEvent) => {
      if (drawModeRef.current !== 'none' && onAddDraftRef.current) {
        onAddDraftRef.current([
          Number(e.latlng.lng.toFixed(6)),
          Number(e.latlng.lat.toFixed(6)),
        ]);
      }
    });

    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
      draftLayerRef.current = null;
      userMarkerRef.current = null;
    };
  }, []);

  // Render zones
  useEffect(() => {
    const group = layerGroupRef.current;
    const map = mapRef.current;
    if (!group || !map) return;

    group.clearLayers();
    const bounds = L.latLngBounds([]);

    for (const z of zones) {
      const color = colorForZone(z);
      const isSelected = z.id === selectedZoneId;

      if (z.geojson.type === 'Polygon') {
        const latLngs = (z.geojson.coordinates[0] ?? []).map(
          ([lng, lat]) => [lat, lng] as [number, number]
        );
        if (latLngs.length >= 3) {
          const poly = L.polygon(latLngs, {
            color: isSelected ? '#142B2A' : color,
            weight: isSelected ? 3.5 : 2,
            fillColor: color,
            fillOpacity: isSelected ? 0.35 : 0.2,
          });
          poly.bindTooltip(`${z.code}: ${z.name}${z.availableLabel ? ` (${z.availableLabel})` : ''}`);
          poly.on('click', () => {
            if (drawModeRef.current === 'none') onSelectZone?.(z.id);
          });
          poly.addTo(group);
          latLngs.forEach((pt) => bounds.extend(pt));
        }
      } else {
        const latLngs = z.geojson.coordinates.map(
          ([lng, lat]) => [lat, lng] as [number, number]
        );
        if (latLngs.length >= 2) {
          const line = L.polyline(latLngs, {
            color: isSelected ? '#142B2A' : color,
            weight: isSelected ? 7 : 5,
            opacity: 0.9,
          });
          line.bindTooltip(`${z.code}: ${z.name}`);
          line.on('click', () => {
            if (drawModeRef.current === 'none') onSelectZone?.(z.id);
          });
          line.addTo(group);
          latLngs.forEach((pt) => bounds.extend(pt));
        }
      }

      const marker = L.circleMarker([z.centroidLat, z.centroidLng], {
        radius: isSelected ? 9 : 7,
        color: '#FFFFFF',
        weight: 2,
        fillColor: color,
        fillOpacity: 1,
      });
      marker.on('click', () => {
        if (drawModeRef.current === 'none') onSelectZone?.(z.id);
      });
      marker.addTo(group);
    }

    if (bounds.isValid() && drawMode === 'none') {
      map.fitBounds(bounds, { padding: [32, 32], maxZoom: 15 });
    }
  }, [zones, selectedZoneId, onSelectZone, drawMode]);

  // Render draft drawing geometry
  useEffect(() => {
    const draft = draftLayerRef.current;
    if (!draft) return;
    draft.clearLayers();
    if (draftVertices.length === 0) return;

    const latLngs = draftVertices.map(([lng, lat]) => [lat, lng] as [number, number]);
    if (drawMode === 'polygon' && latLngs.length >= 3) {
      L.polygon(latLngs, { color: '#087F76', weight: 2.5, dashArray: '6 4', fillOpacity: 0.25 }).addTo(draft);
    } else if (latLngs.length >= 2) {
      L.polyline(latLngs, { color: '#087F76', weight: 3, dashArray: '6 4' }).addTo(draft);
    }
    latLngs.forEach((pt, idx) => {
      L.circleMarker(pt, {
        radius: 6,
        color: '#142B2A',
        weight: 2,
        fillColor: idx === 0 ? '#087F76' : '#FFFFFF',
        fillOpacity: 1,
      }).addTo(draft);
    });
  }, [draftVertices, drawMode]);

  // Render user position
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (userMarkerRef.current) {
      userMarkerRef.current.remove();
      userMarkerRef.current = null;
    }
    if (userPosition) {
      userMarkerRef.current = L.circleMarker([userPosition.lat, userPosition.lng], {
        radius: 8,
        color: '#FFFFFF',
        weight: 2.5,
        fillColor: '#1D4ED8',
        fillOpacity: 1,
      })
        .bindTooltip('Your location')
        .addTo(map);
    }
  }, [userPosition]);

  return (
    <div className="relative rounded-[12px] overflow-hidden border border-[#D5E1DE] bg-[#E6ECEA]">
      <div
        ref={containerRef}
        className={`w-full ${heightClass}`}
        aria-label="Interactive parking zones map"
      />
      {tileError ? (
        <div className="absolute top-2 left-2 right-2 bg-[#FEF6E4] border border-[#F0D395] text-[#5C3D00] text-xs rounded-lg px-3 py-1.5 z-10">
          Map tiles could not load (offline or restricted network). Use the zone list below.
        </div>
      ) : null}
      {drawMode !== 'none' ? (
        <div className="absolute bottom-2 left-2 bg-white/95 border border-[#087F76] text-[#142B2A] text-xs font-medium rounded-lg px-3 py-1.5 z-10">
          Drawing {drawMode === 'polygon' ? 'polygon' : 'curb segment'}: tap map to add vertices ({draftVertices.length} placed)
        </div>
      ) : null}
    </div>
  );
}
