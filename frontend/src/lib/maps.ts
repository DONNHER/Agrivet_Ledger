export type MapCoordinates = { latitude: number; longitude: number };

export function validMapCoordinates(latitude: number, longitude: number): boolean {
  return Number.isFinite(latitude) && Number.isFinite(longitude)
    && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180;
}

export function parseMapCoordinates(value: string): MapCoordinates | null {
  const pair = value.trim().match(/^([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*,\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+))$/);
  if (!pair) return null;
  const latitude = Number(pair[1]);
  const longitude = Number(pair[2]);
  return validMapCoordinates(latitude, longitude) ? { latitude, longitude } : null;
}

function mapsTarget(location: string | MapCoordinates): string {
  return typeof location === 'string'
    ? location.trim()
    : location.latitude.toFixed(6) + ',' + location.longitude.toFixed(6);
}

export function pickupMapTarget(address: string, latitude?: number | null, longitude?: number | null): string | MapCoordinates {
  return typeof latitude === 'number' && typeof longitude === 'number' && validMapCoordinates(latitude, longitude)
    ? { latitude, longitude }
    : address;
}

export function googleMapsSearch(location: string | MapCoordinates): string {
  const query = new URLSearchParams({ api: '1', query: mapsTarget(location) });
  return 'https://www.google.com/maps/search/?' + query;
}

export function googleMapsDirections(destination: string | MapCoordinates, origin?: MapCoordinates): string {
  const query = new URLSearchParams({ api: '1', destination: mapsTarget(destination) });
  if (origin) query.set('origin', mapsTarget(origin));
  return 'https://www.google.com/maps/dir/?' + query;
}

export function readDeviceLocation(): Promise<MapCoordinates> {
  return new Promise((resolve, reject) => {
    if (!globalThis.isSecureContext) {
      reject(new Error('Device location requires an HTTPS connection.'));
      return;
    }
    if (!navigator.geolocation) {
      reject(new Error('Device location is unavailable in this browser.'));
      return;
    }

    navigator.geolocation.getCurrentPosition(({ coords: { latitude, longitude } }) => {
      if (!validMapCoordinates(latitude, longitude)) {
        reject(new Error('The device returned an invalid location.'));
        return;
      }
      resolve({ latitude: Number(latitude.toFixed(6)), longitude: Number(longitude.toFixed(6)) });
    }, (error) => {
      const message = error.code === 1
        ? 'Location access was denied. Check your browser permissions.'
        : 'Could not find your current location. Try again or use the address.';
      reject(new Error(message));
    }, { enableHighAccuracy: true, maximumAge: 0, timeout: 10_000 });
  });
}
