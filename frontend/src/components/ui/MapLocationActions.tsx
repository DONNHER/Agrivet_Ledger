import { useState } from 'react';
import { LocateFixed, MapPin, Navigation } from 'lucide-react';
import { googleMapsDirections, googleMapsSearch, readDeviceLocation, type MapCoordinates } from '../../lib/maps';

const ACTION = 'inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs font-semibold text-emerald-800 hover:bg-emerald-50 disabled:opacity-50';

export function MapLocationActions({ destination, savedAddress }: {
  destination?: string | MapCoordinates;
  savedAddress?: string | null;
}) {
  const [origin, setOrigin] = useState<MapCoordinates | null>(null);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState('');

  async function locate() {
    if (locating) return;
    setLocating(true);
    setError('');
    try {
      setOrigin(await readDeviceLocation());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not find your location.');
    } finally {
      setLocating(false);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {destination && <>
          <a className={ACTION} href={googleMapsSearch(destination)} target="_blank" rel="noopener noreferrer">
            <MapPin aria-hidden="true" className="h-4 w-4" /> View on Google Maps
          </a>
          <a className={ACTION} href={googleMapsDirections(destination, origin ?? undefined)} target="_blank" rel="noopener noreferrer">
            <Navigation aria-hidden="true" className="h-4 w-4" /> {origin ? 'Directions from my location' : 'Get directions'}
          </a>
        </>}
        {!destination && savedAddress?.trim() && (
          <a className={ACTION} href={googleMapsSearch(savedAddress)} target="_blank" rel="noopener noreferrer">
            <MapPin aria-hidden="true" className="h-4 w-4" /> View saved address
          </a>
        )}
        {!destination && origin && (
          <a className={ACTION} href={googleMapsSearch(origin)} target="_blank" rel="noopener noreferrer">
            <MapPin aria-hidden="true" className="h-4 w-4" /> View my location
          </a>
        )}
        <button type="button" className={ACTION} disabled={locating} onClick={() => { void locate(); }}>
          <LocateFixed aria-hidden="true" className="h-4 w-4" />
          {locating ? 'Finding location…' : origin ? 'Update my location' : 'Use my location'}
        </button>
        {origin && (
          <button type="button" className={ACTION} disabled={locating} onClick={() => { setOrigin(null); setError(''); }}>
            Clear my location
          </button>
        )}
      </div>
      {origin && <p role="status" className="text-xs text-slate-600">Location is shared with Google Maps when you open a link that uses it.</p>}
      {error && <p role="alert" className="text-xs text-amber-800">{error}</p>}
    </div>
  );
}
