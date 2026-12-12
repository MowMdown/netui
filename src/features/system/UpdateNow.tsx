import { useEffect, useState } from 'preact/hooks';
import { useQueryClient } from '@tanstack/react-query';
import { getSession } from '../../api/ubus';
import { packagesKey, updateNetui, usePackages } from '../../api/packages';
import { newBuildServed, reloadForUpdate } from '../../lib/build';
import { Button, Spinner } from '../../components/ui';

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const lastLine = (log: string) => log.trim().split('\n').pop() ?? '';

/**
 * System > About, with a newer release: installs it from the update source's
 * project site (netui.packages update). Installing restarts rpcd, which signs
 * the page out; it reloads into the new build as soon as the router serves it.
 * Admins only; the ssh commands stay next to it.
 */
export function UpdateNow({ source }: { source: string }) {
  const readOnly = !!getSession()?.readOnly;
  const qc = useQueryClient();
  const status = usePackages(undefined, !readOnly);
  // The last job's start time when Update Now was pressed: a later one is ours.
  const [before, setBefore] = useState<number | null>(null);
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (before === null) return;
    const t = setInterval(() => void newBuildServed().then((yes) => yes && reloadForUpdate()), 3_000);
    return () => clearInterval(t);
  }, [before]);

  if (readOnly || !status.data?.manager) return null;
  const job = status.data.job;
  const mine = before !== null && job?.action === 'update' && job.started !== before ? job : undefined;
  const failed = !!mine && mine.exit !== null && mine.exit !== 0;
  const working = before !== null && !failed;

  const start = async () => {
    setError(undefined);
    setBefore(job?.started ?? 0);
    try {
      await updateNetui(source);
      await qc.invalidateQueries({ queryKey: packagesKey() });
    } catch (e) {
      setBefore(null);
      setError(errorText(e));
    }
  };

  return (
    <div class="mt-2">
      {working ? (
        <p class="flex items-center gap-2 text-xs" role="status">
          <Spinner />
          {mine?.exit === 0 ? 'Installed. Reloading…' : mine?.log ? lastLine(mine.log) : 'Starting…'}
        </p>
      ) : (
        <Button variant="primary" onClick={() => void start()}>
          Update Now
        </Button>
      )}
      {(error || failed) && (
        <p class="mt-2 text-xs text-bad" role="alert">
          {error ?? `The update failed: ${lastLine(mine!.log)}`}
        </p>
      )}
    </div>
  );
}
