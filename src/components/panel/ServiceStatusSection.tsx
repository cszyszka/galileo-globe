import { useMemo } from 'react';
import { countStatuses } from '../../lib/satellites';
import type { Constellation, Satellite, Statuses } from '../../lib/satellites';
import { CONSTELLATIONS } from '../../lib/constellations';
import type { StatusState } from '../../hooks/useSatelliteData';
import { formatUtc } from '../../lib/format';
import { StatusCounts } from './StatusSummary';

interface Props {
  constellation: Constellation;
  status?: StatusState;
  sats: Satellite[];
  statuses: Statuses;
}

// Summary of one constellation's official service status, with its source and age.
export default function ServiceStatusSection({ constellation, status, sats, statuses }: Props) {
  const { label, status: source } = CONSTELLATIONS[constellation];
  const counts = useMemo(
    () => countStatuses(sats.filter(s => s.constellation === constellation), statuses),
    [sats, statuses, constellation],
  );
  if (!source || !status) return null;
  return (
    <section>
      <h2>{label} service status</h2>
      {status.state === 'loading' && <p className="gg-muted">Loading…</p>}
      {status.state === 'error' && <p className="gg-error">Couldn’t load status: {status.message}</p>}
      {status.data && (
        <>
          <div className="gg-status-summary">
            <StatusCounts counts={counts} />
          </div>
          <p className="gg-muted gg-small">
            Source: <a href={status.data.source} target="_blank" rel="noreferrer">{source.provider}</a>
            , updated {formatUtc(new Date(status.data.fetchedAt))}. Hollow markers and dashed orbits are not usable.
          </p>
        </>
      )}
    </section>
  );
}
