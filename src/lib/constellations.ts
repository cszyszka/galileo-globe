// What differs between constellations: orbit layout, colours, credits and where service status
// comes from. Adding one means an entry here and its orbit source in sources.json.

export type Constellation = 'galileo' | 'gps';

export interface SatName {
  // The name the app shows, and that service status is keyed by.
  short: string;
  alias: string;
  // The most compact label, for the sky plot.
  tag: string;
}

export interface StatusSource {
  // File in public/data/.
  file: string;
  // Who publishes the status: in full, as the legend names it, and in short.
  provider: string;
  legendName: string;
  shortProvider: string;
  // What the provider calls its notices to users.
  noticeName: string;
  // Shown under a notice, when it needs reading with care.
  noticeCaveat?: string;
}

export interface ConstellationConfig {
  label: string;
  // Splits a CelesTrak OBJECT_NAME.
  parseName: (name: string) => SatName;
  // One colour per orbital plane; the planes are evenly spaced in RAAN.
  planeColors: string[];
  // The operator's plane names, in the order of planeColors, where the status data gives each
  // satellite one.
  planeLetters?: string;
  // The CelesTrak group the orbits come from, and anything the refresh leaves out of it.
  celestrakGroup: string;
  celestrakNote?: string;
  // How often the ground track repeats, for the legend.
  repeatNote: string;
  // Absent when there is no per-satellite service status.
  status?: StatusSource;
}

// "GSAT0101 (GALILEO-PFM)": the name, then an alias in parentheses.
function parseGalileoName(name: string): SatName {
  const match = name.match(/^(\S+)\s*\((.+)\)$/);
  const short = match ? match[1] : name;
  const alias = match ? match[2] : '';
  return { short, alias, tag: alias || short };
}

// "GPS BIIF-10 (PRN 08)": receivers identify a GPS satellite by its PRN (G08), so that is the name,
// and the block and number are the alias.
function parseGpsName(name: string): SatName {
  const match = name.match(/^GPS\s+(\S+)\s*\(PRN\s*(\d+)\)$/);
  if (!match) return { short: name, alias: '', tag: name };
  const short = `G${match[2].padStart(2, '0')}`;
  return { short, alias: match[1], tag: short };
}

export const CONSTELLATIONS: Record<Constellation, ConstellationConfig> = {
  galileo: {
    label: 'Galileo',
    parseName: parseGalileoName,
    planeColors: ['var(--gg-p1)', 'var(--gg-p2)', 'var(--gg-p3)'],
    celestrakGroup: 'galileo',
    celestrakNote: 'without the satellites in elliptical orbits',
    repeatNote: 'every 10 days, 17 orbits',
    status: {
      file: 'galileo-status.json',
      provider: 'European GNSS Service Centre',
      legendName: 'Galileo Service Centre',
      shortProvider: 'GNSS Service Centre',
      noticeName: 'NAGU',
    },
  },
  gps: {
    label: 'GPS',
    parseName: parseGpsName,
    // Planes on opposite sides (180° apart in RAAN: A and D, B and E, C and F) share a hue, in two
    // tones. The same holds for planes worked out from the orbits, three places apart.
    planeColors: ['a', 'b', 'c', 'd', 'e', 'f'].map(plane => `var(--gg-gps-${plane})`),
    planeLetters: 'ABCDEF',
    celestrakGroup: 'gps-ops',
    repeatNote: 'every sidereal day, 2 orbits',
    status: {
      file: 'gps-status.json',
      provider: 'U.S. Coast Guard Navigation Center',
      legendName: 'U.S. Coast Guard Navigation Center',
      shortProvider: 'Navigation Center',
      noticeName: 'NANU',
      noticeCaveat: 'The latest notice, which may be about an outage that has ended. The status above comes from the current almanac.',
    },
  },
};

// In display order.
export const CONSTELLATION_KEYS = Object.keys(CONSTELLATIONS) as Constellation[];

export const STATUS_KEYS = CONSTELLATION_KEYS.filter(k => CONSTELLATIONS[k].status);

// `letter` is the operator's own name for the plane, where the status data gives one.
export function planeName(constellation: Constellation, plane: number, letter?: string): string {
  return `${CONSTELLATIONS[constellation].label} plane ${letter ?? plane + 1}`;
}
