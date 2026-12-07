import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { useCapture, downloadCapture } from "../../api/capture";
import { useInterfaces } from "../../api/queries";
import type { CaptureInfo } from "../../api/types";
import {
  deviceFilter,
  hideSelf,
  parseLine,
  type CaptureProto,
} from "../../model/capture";
import { clientAddresses } from "../../model/clients";
import { useClients } from "../../model/hooks";
import { formatBytes, formatDuration } from "../../lib/format";
import { IconDownload } from "../../components/icons";
import {
  Banner,
  Button,
  Card,
  Dot,
  Empty,
  Field,
  FieldAction,
  Meter,
  Page,
  Pill,
  Spinner,
  Stat,
  ToggleRow,
} from "../../components/ui";
import { AddonCard } from '../../components/InstallAddon';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

const DURATIONS = [
  { value: 30, label: "30 seconds" },
  { value: 60, label: "1 minute" },
  { value: 300, label: "5 minutes" },
  { value: 900, label: "15 minutes" },
  { value: 3600, label: "1 hour" },
];
const SIZES = [5, 20, 50, 100];

const PRESETS = [
  { label: "DNS", filter: "port 53" },
  { label: "DHCP", filter: "port 67 or port 68" },
  { label: "Web", filter: "tcp port 80 or tcp port 443" },
];

type Tone = "ok" | "warn" | "bad" | "neutral" | "accent";
const PROTO_TONE: Partial<Record<CaptureProto, Tone>> = {
  TCP: "accent",
  UDP: "accent",
  DNS: "ok",
  DHCP: "ok",
  mDNS: "ok",
  NTP: "ok",
  ICMP: "warn",
  ICMPv6: "warn",
  ARP: "warn",
};

const REASON: Record<string, string> = {
  time: "Stopped at the time limit.",
  size: "Stopped at the size limit.",
  stopped: "Stopped.",
};

function save(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

/** Interfaces with the network that uses them first: "LAN (br-lan)". */
function useInterfaceOptions(names: string[]) {
  const ifaces = useInterfaces(false);
  return useMemo(() => {
    const nets = new Map<string, string[]>();
    for (const i of ifaces.data?.interface ?? []) {
      const dev = i.l3_device ?? i.device;
      if (dev && !i.interface.startsWith("loopback"))
        nets.set(dev, [...(nets.get(dev) ?? []), i.interface.toUpperCase()]);
    }
    const named = names
      .filter((n) => nets.has(n))
      .map((n) => ({ value: n, label: `${nets.get(n)!.join(", ")} (${n})` }));
    const rest = names
      .filter((n) => !nets.has(n))
      .map((n) => ({ value: n, label: n }));
    const own = (ifaces.data?.interface ?? []).flatMap((i) =>
      [...(i["ipv4-address"] ?? []), ...(i["ipv6-address"] ?? [])].map(
        (a) => a.address,
      ),
    );
    return {
      options: [...named, { value: "any", label: "All interfaces" }, ...rest],
      own: [...new Set(own)],
    };
  }, [ifaces.data, names]);
}

function Setup({
  interfaces,
  disabled,
  onStart,
}: {
  interfaces: string[];
  disabled: boolean;
  onStart: (a: {
    interface: string;
    filter: string;
    seconds: number;
    max_mb: number;
    headers_only: boolean;
  }) => Promise<void>;
}) {
  const { options, own } = useInterfaceOptions(interfaces);
  const [iface, setIface] = useState("");
  const [filter, setFilter] = useState("");
  const [seconds, setSeconds] = useState(60);
  const [mb, setMb] = useState(20);
  const [headers, setHeaders] = useState(true);
  const [hide, setHide] = useState(true);
  const [device, setDevice] = useState("");
  const { clients } = useClients();
  // Devices with an address, by name; the MAC is the key.
  const devices = useMemo(
    () =>
      clients
        .map((c) => ({
          mac: c.mac,
          label: c.name ?? c.ip ?? c.mac,
          ip: c.ip,
          addresses: clientAddresses(c),
        }))
        .filter((d) => d.addresses.length)
        .sort((a, b) => a.label.localeCompare(b.label)),
    [clients],
  );
  const picked = devices.find((d) => d.mac === device);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const chosen = iface || options[0]?.value || "any";

  const submit = async (e: Event) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await onStart({
        interface: chosen,
        filter: hide
          ? hideSelf(deviceFilter(filter, picked?.addresses ?? []), own)
          : deviceFilter(filter, picked?.addresses ?? []),
        seconds,
        max_mb: mb,
        headers_only: headers,
      });
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="New capture">
      <form class="space-y-3" onSubmit={submit}>
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-4">
          <Field label="Interface" stacked>
            {(id) => (
              <select
                id={id}
                class="input"
                value={chosen}
                onChange={(e) => setIface(e.currentTarget.value)}
              >
                {options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Device" stacked>
            {(id) => (
              <select
                id={id}
                class="input"
                value={device}
                onChange={(e) => setDevice(e.currentTarget.value)}
              >
                <option value="">All devices</option>
                {devices.map((d) => (
                  <option key={d.mac} value={d.mac}>
                    {d.label}
                    {d.ip && d.ip !== d.label ? ` (${d.ip})` : ""}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Stop after" stacked>
            {(id) => (
              <select
                id={id}
                class="input"
                value={seconds}
                onChange={(e) => setSeconds(Number(e.currentTarget.value))}
              >
                {DURATIONS.map((d) => (
                  <option key={d.value} value={d.value}>
                    {d.label}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Or at size" stacked>
            {(id) => (
              <select
                id={id}
                class="input"
                value={mb}
                onChange={(e) => setMb(Number(e.currentTarget.value))}
              >
                {SIZES.map((s) => (
                  <option key={s} value={s}>
                    {s} MB
                  </option>
                ))}
              </select>
            )}
          </Field>
        </div>
        <div class="flex flex-wrap items-start gap-3">
          <div class="min-w-56 flex-1">
            <Field
              label="Filter"
              stacked
              hint="tcpdump syntax, like host 10.0.0.5 or port 53. Empty captures everything."
            >
              {(id) => (
                <input
                  id={id}
                  class="input font-mono"
                  placeholder="host 10.0.0.5 and not port 22"
                  value={filter}
                  onInput={(e) => setFilter(e.currentTarget.value)}
                />
              )}
            </Field>
          </div>
          <FieldAction>
            <Button variant="primary" type="submit" disabled={disabled || busy}>
              {busy ? <Spinner class="size-3" /> : <Dot tone="bad" />}
              Start Capture
            </Button>
          </FieldAction>
        </div>
        <div class="flex flex-wrap items-center gap-1.5">
          <span class="text-xs text-muted">Quick filters:</span>
          {PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              class="rounded-full border border-line px-2 py-0.5 text-[11px] text-muted hover:border-line-strong hover:text-fg"
              onClick={() => setFilter(p.filter)}
            >
              {p.label}
            </button>
          ))}
        </div>
        <ToggleRow
          label="Hide netUI traffic"
          hint="Leaves out this page talking to the router. Web traffic to the internet stays in."
          checked={hide}
          onChange={setHide}
        />
        <ToggleRow
          label="Headers only"
          hint="Keeps the first 128 bytes of each packet: addresses and ports, not page contents or passwords."
          checked={headers}
          onChange={setHeaders}
        />
        {error && (
          <p class="text-xs text-bad" role="alert">
            {error}
          </p>
        )}
      </form>
    </Card>
  );
}

function Summary({
  c,
  running,
  now,
  onStop,
  onClear,
}: {
  c: CaptureInfo;
  running: boolean;
  now: number;
  onStop: () => Promise<void>;
  onClear: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const elapsed = Math.min(c.seconds, Math.max(0, now - c.started));
  const act = (f: () => Promise<void>) => async () => {
    setBusy(true);
    setError(undefined);
    try {
      await f();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  const download = act(async () => {
    const stamp = new Date(c.started * 1000)
      .toISOString()
      .slice(0, 19)
      .replace(/[T:]/g, "-");
    save(await downloadCapture(), `capture-${c.interface}-${stamp}.pcap`);
  });
  const limit = c.max_mb * 1048576;

  return (
    <Card
      title={
        <span class="inline-flex items-center gap-2">
          {running ? "Capturing" : "Last capture"}
          {running ? <Pill tone="bad">● Live</Pill> : <Pill>Done</Pill>}
        </span>
      }
      actions={
        running ? (
          <Button variant="danger" onClick={act(onStop)} disabled={busy}>
            Stop
          </Button>
        ) : (
          <>
            <Button variant="ghost" onClick={act(onClear)} disabled={busy}>
              Delete
            </Button>
            <Button
              variant="primary"
              onClick={download}
              disabled={busy || !c.file}
            >
              <IconDownload size={16} />
              Download .pcap
            </Button>
          </>
        )
      }
    >
      <div class="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Stat
          label="Interface"
          value={<span class="font-mono text-base">{c.interface}</span>}
          hint={c.filter || "No filter"}
        />
        <Stat
          label="Packets"
          value={c.packets.toLocaleString()}
          hint={c.headers_only ? "Headers only" : "Full packets"}
        />
        <Stat
          label="Size"
          value={formatBytes(c.size)}
          hint={`of ${c.max_mb} MB`}
        />
        <Stat
          label={running ? "Elapsed" : "Duration"}
          value={formatDuration(elapsed)}
          hint={
            running
              ? `of ${formatDuration(c.seconds)}`
              : c.reason
                ? REASON[c.reason]
                : undefined
          }
        />
      </div>
      {running && (
        <div class="mt-4 space-y-1.5">
          <Meter
            value={Math.max(elapsed / c.seconds, c.size / limit)}
            tone="accent"
          />
          <p class="text-xs text-muted">
            Stops at whichever limit comes first. The file stays in the router’s
            memory until you delete it or start another.
          </p>
        </div>
      )}
      {!running && c.file && (
        <p class="mt-4 text-xs text-muted">
          Open the file in Wireshark. It stays in the router’s memory until you
          delete it, start another or restart.
        </p>
      )}
      {error && (
        <p class="mt-3 text-xs text-bad" role="alert">
          {error}
        </p>
      )}
    </Card>
  );
}

/** The newest packets, as tcpdump summarizes them. */
function Packets({ lines, running }: { lines: string[]; running: boolean }) {
  const rows = useMemo(() => lines.map(parseLine), [lines]);
  const any = rows.some((r) => r.iface);
  const box = useRef<HTMLDivElement>(null);
  const [follow, setFollow] = useState(true);
  useEffect(() => {
    if (follow && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [rows, follow]);

  return (
    <Card
      title="Packets"
      flush
      actions={<span class="text-muted">Newest {rows.length}</span>}
    >
      {!rows.length ? (
        <Empty>
          {running
            ? "Waiting for packets…"
            : "No packets yet. Start a capture to see them here."}
        </Empty>
      ) : (
        <div
          ref={box}
          class="max-h-[28rem] overflow-auto"
          onScroll={(e) => {
            const el = e.currentTarget;
            setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 24);
          }}
        >
          <table class="table text-xs">
            <thead class="sticky top-0 z-10 bg-surface">
              <tr>
                <th>Time</th>
                {any && <th>Interface</th>}
                <th>Source</th>
                <th>Destination</th>
                <th>Protocol</th>
                <th class="text-right">Length</th>
                <th>Info</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  <td class="font-mono whitespace-nowrap text-muted tabular-nums">
                    {r.time}
                  </td>
                  {any && (
                    <td class="font-mono whitespace-nowrap">
                      {r.iface}
                      {r.direction && (
                        <span class="ml-1 text-muted">{r.direction}</span>
                      )}
                    </td>
                  )}
                  <td class="max-w-[200px] truncate font-mono" title={r.source}>
                    {r.source}
                  </td>
                  <td
                    class="max-w-[200px] truncate font-mono"
                    title={r.destination}
                  >
                    {r.destination}
                  </td>
                  <td>
                    <Pill tone={PROTO_TONE[r.proto] ?? "neutral"}>
                      {r.proto}
                    </Pill>
                  </td>
                  <td class="text-right tabular-nums">{r.length ?? "—"}</td>
                  <td
                    class="max-w-[420px] truncate font-mono text-muted"
                    title={r.info}
                  >
                    {r.info}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

export function CapturePage() {
  const { status, start, stop, clear } = useCapture();
  const s = status.data;
  return (
    <Page
      title="Packet Capture"
      subtitle="Record traffic on the router with tcpdump and open it in Wireshark"
    >
      {status.isLoading ? (
        <Spinner />
      ) : !s ? (
        <Banner tone="warn" role="alert">
          Packet capture needs a newer netui
          {status.error ? `: ${status.error.message}` : "."}
        </Banner>
      ) : !s.available ? (
        <AddonCard addon="capture" title="Packet capture">
          Record traffic on the router and open it in Wireshark.
        </AddonCard>
      ) : (
        <div class="grid grid-cols-1 gap-4">
          {s.error && (
            <Banner tone="bad" role="alert">
              The capture failed: {s.error}
            </Banner>
          )}
          {s.capture && (
            <Summary
              c={s.capture}
              running={s.running}
              now={s.now}
              onStop={stop}
              onClear={clear}
            />
          )}
          {!s.running && (
            <Setup
              interfaces={s.interfaces}
              disabled={s.running}
              onStart={start}
            />
          )}
          <Packets lines={s.lines} running={s.running} />
        </div>
      )}
    </Page>
  );
}
