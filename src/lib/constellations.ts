// What differs between constellations: orbit layout, colours, credits and where service status
// comes from. Adding one means an entry here and its orbit source in sources.json.

export type Constellation = 'galileo';

export interface StatusSource {
  // File in public/data/.
  file: string;
  // Who publishes the status: in full, as the legend names it, and in short.
  provider: string;
  legendName: string;
  shortProvider: string;
  // What the provider calls its notices to users.
  noticeName: string;
}

export interface ConstellationConfig {
  label: string;
  // One colour per orbital plane; the planes are evenly spaced in RAAN.
  planeColors: string[];
  // The CelesTrak group the orbits come from, and anything the refresh leaves out of it.
  celestrakGroup: string;
  celestrakNote?: string;
  // How often the ground track repeats, for the legend.
  repeatNote: string;
  // Absent when there is no per-satellite service status.
  status?: StatusSource;
}

export const CONSTELLATIONS: Record<Constellation, ConstellationConfig> = {
  galileo: {
    label: 'Galileo',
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
};

// In display order.
export const CONSTELLATION_KEYS = Object.keys(CONSTELLATIONS) as Constellation[];

export const STATUS_KEYS = CONSTELLATION_KEYS.filter(k => CONSTELLATIONS[k].status);

export function planeName(constellation: Constellation, plane: number): string {
  return `${CONSTELLATIONS[constellation].label} plane ${plane + 1}`;
}
