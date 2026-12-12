import type { IwinfoCountry, IwinfoFreq, IwinfoSurveyEntry, IwinfoTxPower } from '../api/types';
import { widthOptions, type Band } from './wifi';

// Radio settings built from what the driver reports (iwinfo freqlist,
// txpowerlist, countrylist, info.htmodes) rather than from fixed tables.

const BAND_GHZ: Record<Band, number> = { '2g': 2, '5g': 5, '6g': 6, '60g': 60 };

export interface ChannelOption {
  value: string;
  label: string;
  dfs?: boolean;
}

/**
 * 5 GHz channels 52-144 (U-NII-2A/2C) need radar detection in every
 * regulatory domain that allows them. Derived from the frequency because the
 * freqlist flags are not reliable on current builds.
 */
export function isDfs(mhz: number): boolean {
  return mhz >= 5250 && mhz <= 5730;
}

/**
 * 5 GHz channels 169-177 (U-NII-4, 5845-5885 MHz): drivers list them, but the
 * regulatory database marks them no-IR, so no access point may start there
 * (the radio would stay down). Derived from the frequency, like isDfs.
 */
export function apAllowed(mhz: number): boolean {
  return !(mhz > 5835 && mhz < 5925);
}

/** First channel of the `width` MHz block a 5 GHz channel belongs to (36-48, 52-64, ..., 149-161 for 80). */
export function blockStart(channel: number, width: number): number {
  const span = 4 * Math.max(1, width / 20);
  const base = channel >= 149 ? 149 : 36;
  return base + Math.floor((channel - base) / span) * span;
}

/** The width in an htmode ("HE80" -> 80); 20 without one. */
export const htmodeWidth = (htmode: string | undefined) => Math.max(20, Number(/\d+/.exec(htmode ?? '')?.[0] ?? 20));

/**
 * Whether a 5 GHz radio on `channel` at the width in `htmode` (e.g. HE80)
 * spans a channel that needs radar detection: it then stays off the air for
 * 60-70 s whenever it starts (measured on the DL-WRX36, channel 52, US).
 * 'maybe' on Auto: hostapd's channel selection may pick a DFS channel
 * (acs_exclude_dfs is off by default).
 */
export function needsRadarCheck(band: string | undefined, channel: string, htmode: string | undefined): boolean | 'maybe' {
  if (band !== '5g') return false;
  if (channel === 'auto' || channel === '') return 'maybe';
  const ch = Number(channel);
  if (!Number.isInteger(ch)) return false;
  const width = htmodeWidth(htmode);
  const first = blockStart(ch, width);
  for (let c = first; c < first + width / 5; c += 4) if (isDfs(5000 + 5 * c)) return true;
  return false;
}

/**
 * Auto plus every channel an access point may use on this band, at the width
 * in `htmode`: on 5 GHz, a wider channel needs its whole block allowed (165 is
 * 20 MHz only: 169-177 are not, see apAllowed). Keeps an unlisted current
 * value; it is only flagged once the list has loaded.
 */
/** The band's channels an access point may use (5 GHz: not 169-177). */
function usable(freqs: IwinfoFreq[] | undefined, band: Band | undefined): IwinfoFreq[] {
  const ghz = band && BAND_GHZ[band];
  return (freqs ?? []).filter((f) => (!ghz || f.band === ghz) && (band !== '5g' || apAllowed(f.mhz)));
}

/** On 5 GHz, whether `width` MHz on `channel` has its whole block among `listed`; other bands: always. */
function blockFits(listed: Set<number>, band: Band | undefined, channel: number, width: number): boolean {
  if (band !== '5g' || width <= 20) return true;
  const first = blockStart(channel, width);
  for (let c = first; c < first + width / 5; c += 4) if (!listed.has(c)) return false;
  return true;
}

export function channelOptions(freqs: IwinfoFreq[] | undefined, band: Band | undefined, current: string, htmode?: string): ChannelOption[] {
  const width = band === '5g' ? htmodeWidth(htmode) : 20;
  const mine = usable(freqs, band);
  const listed = new Set(mine.map((f) => f.channel));
  const fits = (ch: number) => blockFits(listed, band, ch, width);
  const opts: ChannelOption[] = [{ value: 'auto', label: 'Auto' }];
  for (const f of mine) {
    if (!fits(f.channel)) continue;
    const dfs = isDfs(f.mhz);
    opts.push({ value: String(f.channel), label: `${f.channel} (${f.mhz} MHz)${dfs ? ' · DFS' : ''}`, dfs });
  }
  if (!opts.some((o) => o.value === current)) {
    const narrow = listed.has(Number(current));
    opts.push({ value: current, label: !freqs ? current : narrow ? `${current} (not at ${width} MHz)` : `${current} (not allowed here)` });
  }
  return opts;
}

const FAMILY_RANK = ['EHT', 'HE', 'VHT', 'HT'];

/**
 * Channel widths in the radio's current family (HT/VHT/HE/EHT) that the phy
 * supports. With no current htmode, the newest family the phy has.
 */
export function widthChoices(band: Band | undefined, htmodes: string[] | undefined, current?: string) {
  if (!htmodes?.length) return widthOptions(band, current);
  const parse = (m: string) => /^([A-Z]+?)(\d+)\+?$/.exec(m);
  const families = new Set(htmodes.map((m) => parse(m)?.[1]).filter(Boolean));
  const family = (current && parse(current)?.[1]) || FAMILY_RANK.find((f) => families.has(f));
  const widths = htmodes
    .map(parse)
    .filter((p): p is RegExpExecArray => !!p && p[1] === family)
    .map((p) => Number(p[2]))
    .sort((a, b) => a - b);
  if (!widths.length) return widthOptions(band, current);
  return [...new Set(widths)].map((w) => ({ value: `${family}${w}`, label: `${w} MHz` }));
}

/**
 * The widths (from widthChoices) a 5 GHz radio can use on `channel`: 165 only
 * 20 MHz, 149 up to 80. Auto, other bands and an unloaded list: all of them.
 * The current width stays, marked, when the channel does not allow it.
 */
export function widthsForChannel(
  widths: { value: string; label: string }[],
  freqs: IwinfoFreq[] | undefined,
  band: Band | undefined,
  channel: string,
  current?: string,
): { value: string; label: string }[] {
  const ch = Number(channel);
  if (band !== '5g' || !freqs || !Number.isInteger(ch)) return widths;
  const listed = new Set(usable(freqs, band).map((f) => f.channel));
  return widths
    .filter((w) => w.value === current || blockFits(listed, band, ch, htmodeWidth(w.value)))
    .map((w) => (blockFits(listed, band, ch, htmodeWidth(w.value)) ? w : { ...w, label: `${w.label} (not on channel ${ch})` }));
}

// ---------------------------------------------------------------------------
// Transmit power as a few steps: Auto (driver/regulatory maximum), High, Medium,
// Low, or a custom dBm. Levels step 6 dB (a quarter of the power) down from
// the highest the phy offers.

export type TxLevel = 'auto' | 'high' | 'medium' | 'low' | 'custom';

export const TX_LABEL: Record<TxLevel, string> = {
  auto: 'Auto',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
  custom: 'Custom',
};

export function txLevels(list: IwinfoTxPower[] | undefined): Record<'high' | 'medium' | 'low', number> | undefined {
  const dbms = (list ?? []).map((p) => p.dbm);
  if (!dbms.length) return undefined;
  const max = Math.max(...dbms);
  const snap = (want: number) => dbms.reduce((best, d) => (Math.abs(d - want) < Math.abs(best - want) ? d : best), max);
  return { high: max, medium: snap(max - 6), low: snap(max - 12) };
}

/** Which level a stored txpower ("" for auto) corresponds to. */
export function txLevelOf(txpower: string, list: IwinfoTxPower[] | undefined): TxLevel {
  if (!txpower) return 'auto';
  const levels = txLevels(list);
  const n = Number(txpower);
  if (levels?.high === n) return 'high';
  if (levels?.medium === n) return 'medium';
  if (levels?.low === n) return 'low';
  return 'custom';
}

/** txpower value to store for a level; custom keeps the current value or starts at High. */
export function txPowerFor(level: TxLevel, current: string, list: IwinfoTxPower[] | undefined): string {
  const levels = txLevels(list);
  if (level === 'auto') return '';
  if (level === 'custom') return current || String(levels?.high ?? 20);
  return levels ? String(levels[level]) : current;
}

/** Countries for a select, "World" (00) first, then by name. */
export function countryOptions(list: IwinfoCountry[] | undefined, current: string): { value: string; label: string }[] {
  const opts = (list ?? [])
    .map((c) => ({ value: c.code, label: c.code === '00' ? 'World (00)' : `${c.country} (${c.code})` }))
    .sort((a, b) => (a.value === '00' ? -1 : b.value === '00' ? 1 : a.label.localeCompare(b.label)));
  if (current && !opts.some((o) => o.value === current)) opts.unshift({ value: current, label: current });
  return opts;
}

// ---------------------------------------------------------------------------
// Channel utilization from iwinfo survey.

/** Survey noise is reported as an unsigned byte; 146 means -110 dBm. */
export function signedNoise(n: number): number {
  return n > 127 ? n - 256 : n;
}

export interface ChannelLoad {
  /** Fraction of time the channel was busy (any transmitter, including ours). */
  busy: number;
  /** Part of `busy` that was this radio transmitting. */
  tx?: number;
  /** dBm */
  noise?: number;
}

/**
 * Utilization of the in-use channel. Counters are cumulative, so with a
 * previous sample the result covers the interval between the two; without
 * one it is the average since the counters started.
 */
export function channelLoad(
  cur: IwinfoSurveyEntry[] | undefined,
  mhz: number | undefined,
  prev?: IwinfoSurveyEntry[],
): ChannelLoad | undefined {
  const c = cur?.find((e) => e.mhz === mhz);
  if (!c) return undefined;
  const p = prev?.find((e) => e.mhz === mhz);
  const useDelta = p && c.active_time > p.active_time && c.busy_time >= p.busy_time;
  const active = useDelta ? c.active_time - p.active_time : c.active_time;
  const busy = useDelta ? c.busy_time - p.busy_time : c.busy_time;
  const tx = c.tx_time !== undefined ? (useDelta ? c.tx_time - (p.tx_time ?? 0) : c.tx_time) : undefined;
  if (active <= 0) return undefined;
  const clamp = (x: number) => Math.min(1, Math.max(0, x / active));
  return { busy: clamp(busy), tx: tx === undefined ? undefined : clamp(tx), noise: c.noise ? signedNoise(c.noise) : undefined };
}
