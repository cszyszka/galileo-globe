import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SOURCES, loadDataMeta, loadOmm, loadServiceStatus, parseOmm, planeColorsFor, sortSats } from '../lib/satellites';
import type { Constellation, Satellite, ServiceStatus, Statuses } from '../lib/satellites';
import { CONSTELLATIONS, STATUS_KEYS } from '../lib/constellations';

// How often an open page re-reads the data files (they're refreshed on the server every ~6 h).
const DATA_RELOAD_MS = 30 * 60000;
// Show a warning when data is older than this (the scheduled refresh has stopped working).
const STALE_DATA_MS = 12 * 3600000;

export interface SourceState {
  ok: boolean;
  fetchedAt?: string | null;
  refreshError?: string | null;
  message?: string;
}

export interface LoadMeta { status: 'loading' | 'ready' | 'error'; sources: Record<string, SourceState> }
export interface StatusState { state: 'loading' | 'ready' | 'error'; data: ServiceStatus | null; message?: string }
// One entry per constellation that publishes a service status.
export type StatusStates = Partial<Record<Constellation, StatusState>>;

const initialStatus = (): StatusStates => Object.fromEntries(STATUS_KEYS.map(k => [k, { state: 'loading', data: null }]));

const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e));

// Loads the orbit data (one OMM JSON file per source) and the service statuses, then re-checks
// periodically. `sats` only changes identity when the orbit data actually changed, because a new
// array rebuilds the whole globe scene.
export function useSatelliteData() {
  const [parsed, setSats] = useState<Satellite[]>([]);
  const [meta, setMeta] = useState<LoadMeta>({ status: 'loading', sources: {} });
  const [status, setStatus] = useState<StatusStates>(initialStatus);
  const reloadRef = useRef<(() => Promise<void>) | null>(null);

  useEffect(() => {
    let cancelled = false;
    let lastOmmKey: string | null = null;
    let lastCount = 0;
    const keys = Object.keys(SOURCES);

    const load = async () => {
      const [[dataMeta], statusResults, ommResults] = await Promise.all([
        Promise.allSettled([loadDataMeta()]),
        Promise.allSettled(STATUS_KEYS.map(loadServiceStatus)),
        Promise.allSettled(keys.map(loadOmm)),
      ]);
      if (cancelled) return;
      const refresh = dataMeta.status === 'fulfilled' ? dataMeta.value.sources ?? {} : {};

      // Sources load independently, so one failing doesn't hide the other.
      const sources: Record<string, SourceState> = {};
      const texts: string[] = [];
      ommResults.forEach((r, i) => {
        const info = refresh[`omm-${keys[i]}`] ?? ({} as Partial<(typeof refresh)[string]>);
        if (r.status === 'fulfilled') {
          texts.push(r.value);
          sources[keys[i]] = { ok: true, fetchedAt: info.fetchedAt ?? null, refreshError: info.error ?? null };
        } else {
          texts.push('');
          sources[keys[i]] = { ok: false, message: errorMessage(r.reason) };
        }
      });
      // The raw text is the change detector: identical files mean nothing to re-parse.
      const ommKey = texts.join('\n');
      if (ommKey !== lastOmmKey) {
        lastOmmKey = ommKey;
        const all = keys.flatMap((k, i) => (texts[i] ? parseOmm(texts[i], k as Constellation) : []));
        lastCount = all.length;
        setSats(sortSats(all));
      }
      setMeta({ status: lastCount ? 'ready' : 'error', sources });

      setStatus(prev => Object.fromEntries(STATUS_KEYS.map((key, i): [Constellation, StatusState] => {
        const result = statusResults[i];
        if (result.status === 'fulfilled') return [key, { state: 'ready', data: result.value }];
        // A failed re-check keeps the status we already have rather than blanking it.
        const kept = prev[key];
        return [key, kept?.data ? kept : { state: 'error', data: null, message: errorMessage(result.reason) }];
      })));
    };

    reloadRef.current = load;
    load();
    const id = setInterval(load, DATA_RELOAD_MS);
    return () => { cancelled = true; clearInterval(id); };
  }, []);

  const retry = useCallback(() => {
    setMeta(prev => ({ ...prev, status: 'loading' }));
    setStatus(prev => Object.fromEntries(STATUS_KEYS.map(k => [k, prev[k]?.data ? prev[k] : { state: 'loading', data: null }])));
    reloadRef.current?.();
  }, []);

  // Just the loaded data, for health lookups. Memoised because the globe's settings depend on it.
  const statuses = useMemo<Statuses>(
    () => Object.fromEntries(STATUS_KEYS.flatMap(k => (status[k]?.data ? [[k, status[k].data]] : []))),
    [status],
  );

  // Plane names come with the status data and decide some colours. Going through a string keeps
  // `sats` the same array until a colour really changes.
  const colorKey = useMemo(() => planeColorsFor(parsed, statuses).join(), [parsed, statuses]);
  const sats = useMemo(() => {
    const colors = colorKey.split(',');
    return parsed.map((s, i) => (s.color === colors[i] ? s : { ...s, color: colors[i] }));
  }, [parsed, colorKey]);

  return { sats, meta, status, statuses, retry };
}

// Data files older than STALE_DATA_MS at wall-clock time `now`, for the "may be out of date" banner.
export function staleSources(meta: LoadMeta, statuses: Statuses, now: number): { label: string; ageMs: number }[] {
  return [
    ...Object.entries(meta.sources).flatMap(([key, src]) => (src.ok && src.fetchedAt ? [{ label: `${SOURCES[key].label} orbit data`, at: src.fetchedAt }] : [])),
    ...STATUS_KEYS.flatMap(k => {
      const data = statuses[k];
      return data ? [{ label: `${CONSTELLATIONS[k].label} service status`, at: data.fetchedAt }] : [];
    }),
  ]
    .map(x => ({ label: x.label, ageMs: now - Date.parse(x.at) }))
    .filter(x => x.ageMs > STALE_DATA_MS);
}
