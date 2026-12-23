import test from 'node:test';
import assert from 'node:assert/strict';
import {
  defaultDescending, filterAndSortRooms, flagCounts, hasActiveFilters, roomInfoOf, roomListTotals, showsRooms, sortColumn,
} from '../src/features/rooms/roomListView.js';

const room = (name, players, password, dist, maxPlayers = 8, flag = 'ar') => ({ id: name, data: { name, players, password, maxPlayers, flag }, dist });
const ROOMS = [
  room('Futsal x4', 8, false, 300),
  room('alpha', 2, true, 50),
  room('Beta', 8, false, 10),
  room('Zeta 3v3', 0, true, 1500),
];
const names = (rooms) => rooms.map((r) => r.data.name);

test('by default the nearest rooms come first', () => {
  assert.deepEqual(names(filterAndSortRooms(ROOMS)), ['Beta', 'alpha', 'Futsal x4', 'Zeta 3v3']);
});

test('the distance filter keeps rooms up to that many km, 0 keeps all', () => {
  assert.deepEqual(names(filterAndSortRooms(ROOMS, { maxDistance: 200 })), ['Beta', 'alpha']);
  assert.equal(filterAndSortRooms(ROOMS, { maxDistance: 0 }).length, 4);
});

test('sorts by name ignoring case and by players, ties by distance; the old "pass" column sorts by distance', () => {
  assert.deepEqual(names(filterAndSortRooms(ROOMS, { sortBy: 'name' })), ['alpha', 'Beta', 'Futsal x4', 'Zeta 3v3']);
  assert.deepEqual(names(filterAndSortRooms(ROOMS, { sortBy: 'players', descending: true })), ['Beta', 'Futsal x4', 'alpha', 'Zeta 3v3']);
  assert.deepEqual(names(filterAndSortRooms(ROOMS, { sortBy: 'pass' })), ['Beta', 'alpha', 'Futsal x4', 'Zeta 3v3']);
  assert.equal(sortColumn('pass'), 'distance');
  assert.equal(sortColumn('players'), 'players');
  assert.deepEqual(names(filterAndSortRooms(ROOMS, { sortBy: 'distance', descending: true })), ['Zeta 3v3', 'Futsal x4', 'alpha', 'Beta']);
});

test('search and distance filter combine, and players sorts busiest first when chosen', () => {
  assert.deepEqual(names(filterAndSortRooms(ROOMS, { search: 'ZETA', maxDistance: 1000 })), []);
  assert.deepEqual(names(filterAndSortRooms(ROOMS, { search: 'a', maxDistance: 1000 })), ['Beta', 'alpha', 'Futsal x4']);
  assert.equal(defaultDescending('players'), true);
  assert.equal(defaultDescending('name'), false);
});

test('does not reorder the list it was given', () => {
  const copy = [...ROOMS];
  filterAndSortRooms(ROOMS, { sortBy: 'name' });
  assert.deepEqual(ROOMS, copy);
});

test('show locked, full and empty: true shows those rooms, false hides them', () => {
  assert.deepEqual(names(filterAndSortRooms(ROOMS, { password: false })), ['Beta', 'Futsal x4']);
  assert.deepEqual(names(filterAndSortRooms(ROOMS, { full: false })), ['alpha', 'Zeta 3v3']);
  assert.deepEqual(names(filterAndSortRooms(ROOMS, { empty: false })), ['Beta', 'alpha', 'Futsal x4']);
  assert.deepEqual(names(filterAndSortRooms(ROOMS, { empty: false, password: false })), ['Beta', 'Futsal x4']);
  assert.deepEqual(names(filterAndSortRooms(ROOMS, { full: false, empty: false })), ['alpha']);
  assert.equal(filterAndSortRooms(ROOMS, { password: true, full: true, empty: true }).length, 4);
});

test('the filters saved by older versions: "hide" hides, "all", "only" and anything else show', () => {
  assert.deepEqual(names(filterAndSortRooms(ROOMS, { password: 'hide' })), ['Beta', 'Futsal x4']);
  assert.deepEqual(names(filterAndSortRooms(ROOMS, { full: 'hide', empty: 'hide' })), ['alpha']);
  assert.equal(filterAndSortRooms(ROOMS, { password: 'only', full: 'only', empty: 'only' }).length, 4);
  assert.equal(filterAndSortRooms(ROOMS, { password: 'all', full: 'all', empty: 'all' }).length, 4);
  assert.equal(filterAndSortRooms(ROOMS, { password: undefined, full: null, empty: 'other' }).length, 4);
  assert.deepEqual([true, false, 'all', 'only', 'hide', undefined, null].map(showsRooms), [true, false, true, true, false, true, true]);
});

test('the country filter keeps the rooms of the chosen flags, none chosen keeps all', () => {
  const rooms = [room('A', 1, false, 1, 8, 'ar'), room('B', 1, false, 2, 8, 'BR'), room('C', 1, false, 3, 8, 'tr')];
  assert.deepEqual(names(filterAndSortRooms(rooms, { flags: ['br', 'tr'] })), ['B', 'C']);
  assert.equal(filterAndSortRooms(rooms, { flags: [] }).length, 3);
  assert.deepEqual(flagCounts([...rooms, room('D', 0, false, 4, 8, 'ar')]), [
    { code: 'ar', count: 2 }, { code: 'br', count: 1 }, { code: 'tr', count: 1 },
  ]);
});

test('totals, active filters and the room info passed to the room view', () => {
  assert.deepEqual(roomListTotals(ROOMS), { rooms: 4, players: 18 });
  assert.equal(hasActiveFilters({ maxDistance: 0, password: true, full: true, empty: true, flags: [] }), false);
  assert.equal(hasActiveFilters({}), false);
  assert.equal(hasActiveFilters({ full: false }), true);
  assert.equal(hasActiveFilters({ password: 'all', full: 'only', empty: 'all' }), false);
  assert.equal(hasActiveFilters({ empty: 'hide' }), true);
  assert.equal(hasActiveFilters({ flags: ['ar'] }), true);
  assert.deepEqual(roomInfoOf(room('Beta', 8, false, 10, 12, 'AR')), {
    id: 'Beta', name: 'Beta', maxPlayers: 12, players: 8, password: false, flag: 'ar',
  });
  assert.equal(roomInfoOf(null), null);
});
