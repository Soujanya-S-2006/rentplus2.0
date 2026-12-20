import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { MapPin, Navigation, ExternalLink, Map as MapIcon, Layers } from 'lucide-react';
import { Property, formatINR } from '../types';

interface Props {
  properties?: Property[];
  center?: [number, number];
  zoom?: number;
  heightClass?: string;
  pickerMode?: boolean;
  onPickLocation?: (lat: number, lng: number) => void;
  showGoogleToggle?: boolean;
  singleLocationAddress?: string;
}

export default function MapPanel({
  properties = [],
  center,
  zoom = 12,
  heightClass = 'h-[360px]',
  pickerMode = false,
  onPickLocation,
  showGoogleToggle = true,
  singleLocationAddress,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markersRef = useRef<L.LayerGroup | null>(null);
  const [viewMode, setViewMode] = useState<'interactive' | 'google'>('interactive');

  const activeLat = center?.[0] ?? properties[0]?.lat ?? 12.9716;
  const activeLng = center?.[1] ?? properties[0]?.lng ?? 77.5946;
  const gMapsSearch = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${activeLat},${activeLng}`)}`;
  const gMapsDirections = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${activeLat},${activeLng}`)}`;
  const gMapsEmbed = `https://maps.google.com/maps?q=${encodeURIComponent(`${activeLat},${activeLng}`)}&z=${Math.min(18, Math.max(12, zoom))}&output=embed`;

  useEffect(() => {
    if (viewMode !== 'interactive' || !containerRef.current) return;

    if (!mapRef.current) {
      mapRef.current = L.map(containerRef.current, {
        scrollWheelZoom: false,
      }).setView([activeLat, activeLng], zoom);

      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
        maxZoom: 19,
      }).addTo(mapRef.current);

      markersRef.current = L.layerGroup().addTo(mapRef.current);

      if (pickerMode && onPickLocation) {
        mapRef.current.on('click', (e: L.LeafletMouseEvent) => {
          const lat = Number(e.latlng.lat.toFixed(6));
          const lng = Number(e.latlng.lng.toFixed(6));
          onPickLocation(lat, lng);
        });
      }
    } else {
      mapRef.current.setView([activeLat, activeLng], zoom);
    }

    const group = markersRef.current;
    if (group) {
      group.clearLayers();
      if (pickerMode) {
        const pinIcon = L.divIcon({
          className: 'custom-rp-pin',
          html: `<div style="width:28px;height:28px;border-radius:9999px;background:#1E4ED8;border:3px solid white;box-shadow:0 4px 12px rgba(30,78,216,.45);display:flex;align-items:center;justify-content:center;color:white;font-weight:800;font-size:12px;">●</div>`,
          iconSize: [28, 28],
          iconAnchor: [14, 14],
        });
        L.marker([activeLat, activeLng], { icon: pinIcon }).addTo(group);
      } else if (properties.length > 0) {
        properties.forEach((p) => {
          const color = p.property_type === 'pg' || p.property_type === 'hostel' ? '#7C3AED' : p.property_type === 'lease' ? '#D97706' : '#1E4ED8';
          const icon = L.divIcon({
            className: 'rp-price-marker',
            html: `<div style="background:${color};color:white;font-weight:700;font-size:11px;padding:3px 8px;border-radius:9999px;white-space:nowrap;border:2px solid white;box-shadow:0 3px 10px rgba(15,23,42,.28);">${formatINR(p.rent)}</div>`,
            iconSize: [70, 26],
            iconAnchor: [35, 13],
          });
          const popupHtml = `
            <div style="min-width:190px;font-family:Inter,sans-serif">
              <strong style="font-size:13px;color:#0F172A;display:block;margin-bottom:2px;">${p.title}</strong>
              <span style="font-size:11px;color:#475569;">${p.property_type.toUpperCase()} · ${p.locality} · Trust ${p.trust_score ?? 0}/100</span>
              <div style="margin-top:8px;display:flex;gap:8px;font-size:11px;font-weight:600;">
                <a href="/properties/${p.id}" style="color:#1E4ED8;text-decoration:none;">View Listing →</a>
                <a href="${p.google_maps_url}" target="_blank" rel="noopener noreferrer" style="color:#059669;text-decoration:none;">Google Maps ↗</a>
              </div>
            </div>
          `;
          L.marker([p.lat, p.lng], { icon }).addTo(group).bindPopup(popupHtml);
        });
        if (properties.length > 1) {
          const bounds = L.latLngBounds(properties.map((p) => [p.lat, p.lng] as [number, number]));
          mapRef.current?.fitBounds(bounds, { padding: [36, 36], maxZoom: 14 });
        }
      } else {
        const icon = L.divIcon({
          className: 'custom-rp-pin',
          html: `<div style="width:28px;height:28px;border-radius:9999px;background:#1E4ED8;border:3px solid white;box-shadow:0 4px 12px rgba(30,78,216,.45);"></div>`,
          iconSize: [28, 28],
          iconAnchor: [14, 14],
        });
        L.marker([activeLat, activeLng], { icon }).addTo(group);
      }
    }

    return () => {};
  }, [viewMode, activeLat, activeLng, zoom, pickerMode, properties]);

  useEffect(() => {
    return () => {
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
    };
  }, []);

  return (
    <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-card">
      {/* Map action bar */}
      <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-medium text-slate-700 min-w-0">
          <MapPin className="w-4 h-4 text-brand-600 shrink-0" />
          <span className="truncate">
            {pickerMode
              ? `Click anywhere on map to set pin (${activeLat.toFixed(4)}, ${activeLng.toFixed(4)})`
              : singleLocationAddress || `${activeLat.toFixed(4)}, ${activeLng.toFixed(4)}`}
          </span>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {showGoogleToggle && !pickerMode && (
            <button
              type="button"
              onClick={() => setViewMode((m) => (m === 'interactive' ? 'google' : 'interactive'))}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold border border-slate-200 bg-white hover:bg-slate-100 text-slate-700"
            >
              {viewMode === 'interactive' ? <Layers className="w-3.5 h-3.5 text-emerald-600" /> : <MapIcon className="w-3.5 h-3.5 text-brand-600" />}
              {viewMode === 'interactive' ? 'Google Map View' : 'Interactive Pins'}
            </button>
          )}
          <a
            href={gMapsSearch}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-brand-600 text-white hover:bg-brand-700 transition-colors"
          >
            <ExternalLink className="w-3.5 h-3.5" /> Open in Google Maps
          </a>
          <a
            href={gMapsDirections}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 transition-colors"
          >
            <Navigation className="w-3.5 h-3.5" /> Directions
          </a>
        </div>
      </div>

      {viewMode === 'google' && !pickerMode ? (
        <iframe
          title="Google Maps Location"
          src={gMapsEmbed}
          className={`w-full ${heightClass} border-0`}
          loading="lazy"
          referrerPolicy="no-referrer-when-downgrade"
        />
      ) : (
        <div ref={containerRef} className={`w-full ${heightClass}`} />
      )}
    </div>
  );
}
