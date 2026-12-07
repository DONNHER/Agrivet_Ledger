import assert from 'node:assert/strict';
import test from 'node:test';
import { googleMapsDirections, googleMapsSearch, parseMapCoordinates, pickupMapTarget } from './maps';

test('Google Maps destinations use a valid pickup pin or fall back to the full address', () => {
  const address = 'Farm & Feed #12, Cabanatuan City';
  const search = new URL(googleMapsSearch(pickupMapTarget(address, null, null)));
  assert.equal(search.origin, 'https://www.google.com');
  assert.equal(search.pathname, '/maps/search/');
  assert.equal(search.searchParams.get('api'), '1');
  assert.equal(search.searchParams.get('query'), address);
  assert.equal(pickupMapTarget(address, 15, null), address);
  assert.equal(pickupMapTarget(address, 15, 181), address);
  assert.deepEqual(pickupMapTarget(address, 0, 0), { latitude: 0, longitude: 0 });
});

test('only explicit customer coordinates become the Google Maps route origin', () => {
  const pickup = { latitude: 15.4859, longitude: 120.9676 };
  const fallback = new URL(googleMapsDirections(pickup));
  assert.equal(fallback.pathname, '/maps/dir/');
  assert.equal(fallback.searchParams.get('destination'), '15.485900,120.967600');
  assert.equal(fallback.searchParams.has('origin'), false);

  const route = new URL(googleMapsDirections(pickup, { latitude: 15.4723, longitude: 120.9515 }));
  assert.equal(route.searchParams.get('origin'), '15.472300,120.951500');
});

test('seller pin entry parses coordinate pairs and rejects invalid coordinates', () => {
  assert.deepEqual(parseMapCoordinates(' 15.4859, 120.9676 '), { latitude: 15.4859, longitude: 120.9676 });
  for (const bad of ['15.4859,', '90.00001, 0', '15, -180.0001', '15, Infinity', 'https://maps.example.test/']) {
    assert.equal(parseMapCoordinates(bad), null);
  }
});
