import { describe, expect, it } from 'vitest';
import galileoOmm from './__fixtures__/galileo.omm.json?raw';
import gpsOmm from './__fixtures__/gps.omm.json?raw';
import {
  EARTH_RADIUS_KM,
  countStatuses,
  eciAt,
  eciToLonLatR,
  footprintRadiusDeg,
  groundTrackRepeat,
  groupByPlane,
  gstime,
  healthOf,
  isShown,
  lonLatRAt,
  parseOmm,
  planeColorsFor,
  sampleEarthFixed,
  sampleOrbit,
  sortSats,
  statusCategory,
  subsolarPoint,
} from './satellites';
import type { Statuses } from './satellites';

describe('statusCategory', () => {
  it.each([
    ['USABLE', 'ok'],
    ['NOT USABLE', 'bad'],
    ['NOT AVAILABLE', 'bad'],
    ['TESTING', 'testing'],
    ['IN COMMISSIONING', 'testing'],
    ['SOMETHING ELSE', 'unknown'],
    ['', 'unknown'],
    [undefined, 'unknown'],
  ])('%j -> %s', (input, expected) => {
    expect(statusCategory(input)).toBe(expected);
  });
});

describe('parseOmm', () => {
  const galileo = parseOmm(galileoOmm, 'galileo');

  it('parses every satellite in the file', () => {
    expect(galileo.map(s => s.short)).toEqual(['GSAT0101', 'GSAT0103', 'GSAT0206', 'GSAT0203']);
  });

  it('splits the name into short name and alias', () => {
    expect(galileo[0]).toMatchObject({ name: expect.stringContaining('GSAT0101'), short: 'GSAT0101', alias: 'GALILEO-PFM', id: '37846' });
  });

  it('derives orbital elements in degrees and minutes', () => {
    const s = galileo[0];
    expect(s.inclination).toBeCloseTo(56.95, 1);
    expect(s.raan).toBeCloseTo(338.86, 1);
    expect(s.periodMin).toBeCloseTo(844.7, 0); // ~14 h 05 min
    expect(s.epoch.getUTCFullYear()).toBe(2026);
  });

  it('puts the satellites into three planes, one colour each', () => {
    const [a, b, c, d] = galileo.map(s => s.plane);
    expect([a, b, c].sort()).toEqual([0, 1, 2]);
    expect(d).toBe(a); // GSAT0203 shares GSAT0101's plane
    expect(new Set(galileo.map(s => s.color)).size).toBe(3);
  });

  it('returns nothing for empty, invalid or non-list input', () => {
    expect(parseOmm('', 'galileo')).toEqual([]);
    expect(parseOmm('No GP data found', 'galileo')).toEqual([]);
    expect(parseOmm('[]', 'galileo')).toEqual([]);
    expect(parseOmm('{"OBJECT_NAME":"x"}', 'galileo')).toEqual([]);
  });

  it('skips unusable records but keeps the good ones', () => {
    const good = JSON.parse(galileoOmm);
    const mixed = [null, 42, { OBJECT_NAME: 'broken' }, { ...good[0], EPOCH: 'not a date' }, ...good];
    expect(parseOmm(JSON.stringify(mixed), 'galileo')).toHaveLength(4);
  });

  it('reads the epoch as UTC', () => {
    expect(galileo[0].epoch.toISOString()).toBe('2026-10-02T04:38:37.595Z'); // EPOCH has no zone suffix
  });
});

describe('sortSats', () => {
  it('orders by plane then name without mutating the input', () => {
    const sats = parseOmm(galileoOmm, 'galileo');
    const before = [...sats];
    const sorted = sortSats(sats);
    expect(sats).toEqual(before);
    for (let i = 1; i < sorted.length; i++) {
      const [a, b] = [sorted[i - 1], sorted[i]];
      expect(a.plane < b.plane || (a.plane === b.plane && a.short.localeCompare(b.short) <= 0)).toBe(true);
    }
  });
});

describe('groupByPlane', () => {
  it('groups by plane in order, leaving out empty planes', () => {
    const sats = sortSats(parseOmm(galileoOmm, 'galileo'));
    const groups = groupByPlane(sats);
    expect(groups.map(g => g.plane)).toEqual([0, 1, 2]);
    expect(groups.flatMap(g => g.sats)).toEqual(sats);
    expect(groupByPlane(sats.filter(s => s.plane === 1)).map(g => g.plane)).toEqual([1]);
    expect(groupByPlane([])).toEqual([]);
  });
});

describe('GPS', () => {
  const gps = sortSats(parseOmm(gpsOmm, 'gps'));

  it('names satellites by PRN, with the block as alias', () => {
    expect(gps.find(s => s.short === 'G22')).toMatchObject({ alias: 'BIIR-5', tag: 'G22' });
    expect(gps.map(s => s.short).every(n => /^G\d{2}$/.test(n))).toBe(true);
  });

  it('keeps a name it cannot split', () => {
    const [record] = JSON.parse(gpsOmm);
    const [sat] = parseOmm(JSON.stringify([{ ...record, OBJECT_NAME: 'NAVSTAR 99' }]), 'gps');
    expect(sat).toMatchObject({ short: 'NAVSTAR 99', alias: '', tag: 'NAVSTAR 99' });
  });

  it('puts the satellites into six planes', () => {
    expect(groupByPlane(gps).map(g => g.plane)).toEqual([0, 1, 2, 3, 4, 5]);
    const planeOf = (short: string) => gps.find(s => s.short === short)!.plane;
    expect(planeOf('G22')).toBe(planeOf('G16')); // both near RAAN 208°
  });

  it('repeats its ground track every sidereal day', () => {
    for (const s of gps) expect(groundTrackRepeat(s.periodMin)).toEqual({ days: 1, orbits: 2 });
  });

  it('reads health from its own status, not Galileo’s', () => {
    const statuses: Statuses = {
      gps: { source: '', fetchedAt: '', satellites: { [gps[0].short]: { svid: gps[0].short, status: 'NOT USABLE', nagu: null } } },
    };
    expect(healthOf(gps[0], statuses).category).toBe('bad');
    expect(healthOf(gps[1], statuses).note).toBe('Not listed by the Navigation Center');
    expect(healthOf(gps[0], {}).note).toBe('Service status unavailable');
    expect(isShown(gps[0], { layers: {}, showUnusable: false, statuses })).toBe(false);
  });

  describe('with plane letters from the operator', () => {
    const byOrbit = groupByPlane(gps);
    const pair = byOrbit.find(g => g.sats.length === 2)!; // G16 and G22
    const others = byOrbit.filter(g => g !== pair).flatMap(g => g.sats);
    const withLetters = (letters: Record<string, string>): Statuses => ({
      gps: {
        source: '',
        fetchedAt: '',
        satellites: Object.fromEntries(Object.entries(letters).map(([name, plane]) => [name, { svid: name, status: 'USABLE', nagu: null, plane }])),
      },
    });

    it('lists a satellite under its letter even when its orbit is elsewhere', () => {
      const [moved] = others;
      const letters = { ...Object.fromEntries(pair.sats.map(s => [s.short, 'B'])), [moved.short]: 'B' };
      const group = groupByPlane(gps, withLetters(letters)).find(g => g.letter === 'B')!;
      expect(group.sats.map(s => s.short)).toEqual([...pair.sats, moved].map(s => s.short).sort());
      expect(group.plane).toBe(pair.plane);
    });

    it('puts an unlisted satellite with its neighbours in orbit', () => {
      const group = groupByPlane(gps, withLetters({ [pair.sats[0].short]: 'B' })).find(g => g.letter === 'B')!;
      expect(group.sats).toEqual(pair.sats);
    });

    it('colours satellites by letter, opposite planes in two tones of one hue', () => {
      const [first] = others;
      expect(planeColorsFor([first], withLetters({ [first.short]: 'D' }))).toEqual(['var(--gg-gps-d)']);
      expect(planeColorsFor(gps, {})).toEqual(gps.map(s => s.color));
      // Planes three places apart are 180° apart in RAAN, and get a pair such as a and d.
      const raan = (plane: number) => byOrbit[plane].sats[0].raan;
      // One satellite stands for each plane, and RAAN within a plane varies by up to about 12°.
      for (let i = 0; i < 3; i++) expect(Math.abs(Math.abs(raan(i + 3) - raan(i)) - 180)).toBeLessThan(20);
    });

    it('orders the planes by letter', () => {
      const letters = Object.fromEntries(byOrbit.flatMap((g, i) => g.sats.map(s => [s.short, 'FEDCBA'[i]])));
      expect(groupByPlane(gps, withLetters(letters)).map(g => g.letter)).toEqual(['A', 'B', 'C', 'D', 'E', 'F']);
    });
  });

  it('sorts after Galileo and groups separately', () => {
    const both = sortSats([...gps, ...parseOmm(galileoOmm, 'galileo')]);
    expect(both[0].constellation).toBe('galileo');
    expect(groupByPlane(both).map(g => `${g.constellation}${g.plane}`)).toEqual(
      ['galileo0', 'galileo1', 'galileo2', 'gps0', 'gps1', 'gps2', 'gps3', 'gps4', 'gps5']);
  });
});

describe('propagation', () => {
  const [sat] = parseOmm(galileoOmm, 'galileo');

  it('places Galileo at MEO altitude near the element epoch', () => {
    const pv = eciAt(sat, sat.epoch)!;
    const r = Math.hypot(pv.position.x, pv.position.y, pv.position.z);
    expect(r).toBeGreaterThan(29000);
    expect(r).toBeLessThan(30000); // ~29,600 km orbital radius
    const speed = Math.hypot(pv.velocity.x, pv.velocity.y, pv.velocity.z);
    expect(speed).toBeCloseTo(3.67, 1);
  });

  it('samples one closed revolution', () => {
    const pts = sampleOrbit(sat, sat.epoch, 60);
    expect(pts).toHaveLength(61);
    const [first, last] = [pts[0], pts[60]];
    expect(Math.hypot(first[0] - last[0], first[1] - last[1], first[2] - last[2])).toBeLessThan(150);
  });
});

describe('eciToLonLatR', () => {
  it('is the identity rotation at gmst = 0', () => {
    const [lon, lat, r] = eciToLonLatR([7000, 0, 0], 0);
    expect(lon).toBeCloseTo(0);
    expect(lat).toBeCloseTo(0);
    expect(r).toBeCloseTo(7000);
  });

  it('subtracts gmst from the longitude', () => {
    const [lon] = eciToLonLatR([0, 7000, 0], Math.PI / 2);
    expect(lon).toBeCloseTo(0);
  });

  it('reports latitude for a point over the pole', () => {
    const [, lat, r] = eciToLonLatR([0, 0, 7000], 1.234);
    expect(lat).toBeCloseTo(90);
    expect(r).toBeCloseTo(7000);
  });
});

describe('subsolarPoint', () => {
  it('has declination near +23.4° at the June solstice and -23.4° in December', () => {
    expect(subsolarPoint(new Date('2026-06-21T12:00:00Z'))[1]).toBeCloseTo(23.4, 0);
    expect(subsolarPoint(new Date('2026-12-21T12:00:00Z'))[1]).toBeCloseTo(-23.4, 0);
  });

  it('is near the equator at the equinox', () => {
    expect(Math.abs(subsolarPoint(new Date('2026-03-20T12:00:00Z'))[1])).toBeLessThan(1);
  });

  it('sits near longitude 0 at noon UTC, moving west through the day', () => {
    const noon = subsolarPoint(new Date('2026-03-20T12:00:00Z'))[0];
    const six = subsolarPoint(new Date('2026-03-20T18:00:00Z'))[0];
    expect(Math.abs(noon)).toBeLessThan(5);
    expect(six).toBeCloseTo(noon - 90, 0);
  });

  it('keeps longitude within [-180, 180)', () => {
    for (let h = 0; h < 48; h += 5) {
      const lon = subsolarPoint(new Date(Date.UTC(2026, 0, 1, h)))[0];
      expect(lon).toBeGreaterThanOrEqual(-180);
      expect(lon).toBeLessThan(180);
    }
  });
});

describe('footprintRadiusDeg', () => {
  it('shrinks as the minimum elevation rises', () => {
    const r = EARTH_RADIUS_KM + 23222;
    expect(footprintRadiusDeg(r, 0)).toBeGreaterThan(footprintRadiusDeg(r, 10));
    expect(footprintRadiusDeg(r, 10)).toBeGreaterThan(footprintRadiusDeg(r, 30));
  });

  it('is acos(Re/r) at zero elevation (horizon-to-horizon)', () => {
    const r = EARTH_RADIUS_KM + 23222;
    expect(footprintRadiusDeg(r, 0)).toBeCloseTo((Math.acos(EARTH_RADIUS_KM / r) * 180) / Math.PI, 6);
  });

  it('is ~0 when the elevation mask is the zenith', () => {
    expect(footprintRadiusDeg(EARTH_RADIUS_KM + 800, 90)).toBeCloseTo(0, 6);
  });
});

describe('groundTrackRepeat', () => {
  it('finds the Galileo cycle: 17 orbits in 10 sidereal days', () => {
    expect(groundTrackRepeat(844.7)).toEqual({ days: 10, orbits: 17 });
  });

  it('finds a GPS-style cycle: 2 orbits in 1 sidereal day', () => {
    expect(groundTrackRepeat(717.97)).toEqual({ days: 1, orbits: 2 });
  });

  it('returns null when there is no short repeat', () => {
    expect(groundTrackRepeat(600)).toBeNull();
  });

  it('matches the Galileo satellites in the fixture', () => {
    const sats = parseOmm(galileoOmm, 'galileo');
    expect(sats.length).toBeGreaterThan(0);
    for (const s of sats) expect(groundTrackRepeat(s.periodMin)).toEqual({ days: 10, orbits: 17 });
  });
});

describe('service status', () => {
  const galileo = parseOmm(galileoOmm, 'galileo');
  const status: Statuses = {
    galileo: {
      source: 'https://example.test',
      fetchedAt: '2026-10-01T00:00:00Z',
      satellites: {
        GSAT0101: { svid: 'E11', status: 'USABLE', nagu: null },
        GSAT0103: { svid: 'E19', status: 'NOT USABLE', nagu: null },
        GSAT0206: { svid: 'E30', status: 'TESTING', nagu: null },
        // GSAT0203 is left out: "not listed"
      },
    },
  };

  it('reads each Galileo satellite from the GSC table', () => {
    expect(healthOf(galileo[0], status)).toMatchObject({ category: 'ok', label: 'USABLE', info: { svid: 'E11' } });
    expect(healthOf(galileo[1], status).category).toBe('bad');
    expect(healthOf(galileo[3], status)).toMatchObject({ category: 'unknown', label: 'Not listed' });
  });

  it('is unknown while the status is unavailable', () => {
    expect(healthOf(galileo[0], {})).toMatchObject({ category: 'unknown', label: 'Unknown' });
  });

  it('counts satellites per category', () => {
    expect(countStatuses(galileo, status)).toEqual({ ok: 1, bad: 1, testing: 1, unknown: 1 });
  });

  it('hides a satellite whose layer is off, and non-usable ones on request', () => {
    const shown = (layers: object, showUnusable: boolean, i: number) => isShown(galileo[i], { layers, showUnusable, statuses: status });
    expect(shown({}, true, 0)).toBe(true); // layers default to shown
    expect(shown({ galileo: false }, true, 0)).toBe(false);
    expect(shown({ galileo: true }, false, 0)).toBe(true);
    expect(shown({ galileo: true }, false, 1)).toBe(false); // NOT USABLE
    expect(shown({ galileo: true }, true, 1)).toBe(true);
  });
});

describe('Earth-fixed positions', () => {
  const [sat] = parseOmm(galileoOmm, 'galileo');

  it('matches the ECI position rotated by GMST', () => {
    const pv = eciAt(sat, sat.epoch)!;
    const expected = eciToLonLatR([pv.position.x, pv.position.y, pv.position.z], gstime(sat.epoch));
    expect(lonLatRAt(sat, sat.epoch)).toEqual(expected);
    // Passing the GMST explicitly gives the same answer.
    expect(lonLatRAt(sat, sat.epoch, gstime(sat.epoch))).toEqual(expected);
  });

  it('samples evenly from the start time, inclusive', () => {
    const start = sat.epoch.getTime();
    const pts = sampleEarthFixed(sat, start, 60 * 60000, 6);
    expect(pts).toHaveLength(7);
    expect(pts[0]).toEqual(lonLatRAt(sat, sat.epoch));
    expect(pts[6]).toEqual(lonLatRAt(sat, new Date(start + 60 * 60000)));
  });

  it('does not close the loop after one orbit, because the Earth turns beneath it', () => {
    const pts = sampleEarthFixed(sat, sat.epoch.getTime(), sat.periodMin * 60000, 60);
    // ~14 h of Earth rotation shifts the track by roughly 210° of longitude
    const dLon = Math.abs(((pts[60][0] - pts[0][0] + 540) % 360) - 180);
    expect(dLon).toBeGreaterThan(90);
  });
});
