import type { FitnessPr, FitnessSet, PrKind } from '../services/fitness.service';
import { fromLb, toMeters } from '../../../../shared/fitness-units';
import { formatWeekRangeLabel } from '../../../../shared/fitness-weeks';

const LA = 'America/Los_Angeles';

export { formatWeekRangeLabel };

export function formatFitnessDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: LA,
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

export function formatFitnessDateTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: LA,
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function formatDuration(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec)) return '';
  const s = Math.max(0, Math.trunc(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  return `${m}:${String(r).padStart(2, '0')}`;
}

export function formatSetLine(set: FitnessSet): string {
  const bits: string[] = [];
  if (set.weight != null) {
    bits.push(`${trimNum(set.weight)}${set.weightUnit || 'lb'}`);
  }
  if (set.reps != null) {
    bits.push(set.weight != null ? `× ${set.reps}` : `${set.reps} reps`);
  }
  if (set.distance != null) {
    bits.push(`${trimNum(set.distance)} ${set.distanceUnit || 'mi'}`);
  }
  if (set.durationSec != null) {
    bits.push(formatDuration(set.durationSec));
  }
  if (set.rpe != null) bits.push(`RPE ${trimNum(set.rpe)}`);
  if (set.notes) bits.push(set.notes);
  return bits.join(' · ') || set.setKind;
}

export function formatPrLine(pr: FitnessPr): string {
  switch (pr.prKind) {
    case 'weight_reps':
      return `${trimNum(pr.weight ?? 0)}${pr.weightUnit || 'lb'} × ${pr.reps ?? 0}`;
    case 'max_weight':
      return `Heaviest ${trimNum(pr.weight ?? 0)}${pr.weightUnit || 'lb'}`;
    case 'max_reps':
      return `${pr.reps ?? 0} reps`;
    case 'time': {
      const dist =
        pr.distance != null ? `${trimNum(pr.distance)} ${pr.distanceUnit || ''} `.trim() : '';
      return `${dist}${formatDuration(pr.durationSec)}`.trim();
    }
    case 'distance':
      return `${trimNum(pr.distance ?? 0)} ${pr.distanceUnit || 'mi'}`;
    default:
      return pr.prKind;
  }
}

export function prKindLabel(kind: PrKind): string {
  switch (kind) {
    case 'weight_reps':
      return 'Weight @ reps';
    case 'max_weight':
      return 'Heaviest';
    case 'max_reps':
      return 'Max reps';
    case 'time':
      return 'Best time';
    case 'distance':
      return 'Farthest';
    default:
      return kind;
  }
}

/** Lifting volume for display; prefers lb unless unitPref is kg. */
export function formatVolume(volumeLb: number, unitPref: 'lb' | 'kg' = 'lb'): string {
  if (!Number.isFinite(volumeLb) || volumeLb <= 0) return '—';
  if (unitPref === 'kg') {
    return `${trimNum(fromLb(volumeLb, 'kg'))} kg`;
  }
  return `${trimNum(volumeLb)} lb`;
}

/** Distance total from meters → mi (default) or km. */
export function formatDistanceTotal(
  distanceM: number,
  unitPref: 'mi' | 'km' = 'mi',
): string {
  if (!Number.isFinite(distanceM) || distanceM <= 0) return '—';
  if (unitPref === 'km') {
    return `${trimNum(distanceM / 1000)} km`;
  }
  const mi = distanceM / (toMeters(1, 'mi') || 1609.344);
  return `${trimNum(mi)} mi`;
}

function trimNum(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}

/** Local datetime-local value from ISO, in America/Los_Angeles. */
export function isoToLocalInput(iso: string | null | undefined): string {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: LA,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value || '00';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`;
}

/** Interpret datetime-local as America/Los_Angeles wall time → ISO UTC. */
export function localInputToIso(local: string): string {
  const m = local.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
  if (!m) return new Date().toISOString();
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const day = Number(m[3]);
  const h = Number(m[4]);
  const mi = Number(m[5]);
  // Approximate LA offset via a formatter probe
  const probe = new Date(Date.UTC(y, mo - 1, day, h, mi));
  const la = new Intl.DateTimeFormat('en-US', {
    timeZone: LA,
    timeZoneName: 'shortOffset',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(probe);
  const tz = la.find((p) => p.type === 'timeZoneName')?.value || 'GMT-8';
  const off = tz.match(/GMT([+-]\d{1,2})(?::?(\d{2}))?/);
  let offsetMin = -8 * 60;
  if (off) {
    const sign = off[1]!.startsWith('-') ? -1 : 1;
    const hours = Math.abs(Number(off[1]));
    const mins = off[2] ? Number(off[2]) : 0;
    offsetMin = sign * (hours * 60 + mins);
  }
  const utc = Date.UTC(y, mo - 1, day, h, mi) - offsetMin * 60_000;
  return new Date(utc).toISOString();
}
