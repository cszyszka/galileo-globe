import { Fragment } from 'react';
import { CONSTELLATIONS, CONSTELLATION_KEYS } from '../../lib/constellations';
import type { LoadMeta } from '../../hooks/useSatelliteData';
import { formatUtc } from '../../lib/format';

// Where the orbit data comes from, shown under the satellite list once it has loaded.
export default function DataCredits({ meta }: { meta: LoadMeta }) {
  if (meta.status !== 'ready') return null;
  // The oldest of the downloads, so "updated" holds for all of them (ISO times sort as text).
  const fetchedAt = CONSTELLATION_KEYS.flatMap(k => meta.sources[k]?.fetchedAt ?? []).sort()[0];
  return (
    <p className="gg-muted gg-small">
      Orbital elements from <a href="https://celestrak.org" target="_blank" rel="noopener noreferrer">CelesTrak</a> (
      {CONSTELLATION_KEYS.map((k, i) => {
        const { celestrakGroup, celestrakNote } = CONSTELLATIONS[k];
        return <Fragment key={k}>{i > 0 && '; '}the “{celestrakGroup}” group{celestrakNote && `, ${celestrakNote}`}</Fragment>;
      })}
      ), propagated with SGP4 in your browser.
      {fetchedAt && ` Updated ${formatUtc(new Date(fetchedAt))}.`}
      {' '}Inclusion here doesn’t mean a satellite is currently healthy or in service.
    </p>
  );
}
