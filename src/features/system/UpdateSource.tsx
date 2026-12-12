import { useState } from 'preact/hooks';
import { CACHE_KEY, DEFAULT_SOURCE, SOURCE_KEY } from '../../api/update';
import { Button, Field } from '../../components/ui';

/** "owner/repo" or a github.com link to it -> "owner/repo"; null for anything else. */
export function parseSource(input: string): string | null {
  const m = /^(?:https?:\/\/(?:www\.)?github\.com\/)?([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?(?:\/.*)?$/.exec(input.trim());
  return m ? `${m[1]}/${m[2]}`.toLowerCase() : null;
}

/** Stores the source ('' or the default: back to the default) and forgets the last answer. */
export function saveSource(input: string) {
  const s = parseSource(input);
  if (s && s !== DEFAULT_SOURCE) localStorage.setItem(SOURCE_KEY, s);
  else localStorage.removeItem(SOURCE_KEY);
  localStorage.removeItem(CACHE_KEY);
}

/** System > About: the GitHub repository netui takes its updates from. */
export function UpdateSource({ source, recheck }: { source: string; recheck: () => Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? source;
  const bad = !!text.trim() && !parseSource(text);
  return (
    <Field
      label="Update source"
      error={bad ? 'Use owner/repo or a github.com link.' : null}
      hint={`GitHub repository with netui releases. Empty: ${DEFAULT_SOURCE}.`}
    >
      {(id) => (
        <form
          class="flex gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (bad) return;
            setBusy(true);
            saveSource(text);
            await recheck().finally(() => setBusy(false));
            setDraft(null);
          }}
        >
          <input
            id={id}
            class="input font-mono"
            autoComplete="off"
            spellcheck={false}
            placeholder={DEFAULT_SOURCE}
            value={text}
            onInput={(e) => setDraft(e.currentTarget.value)}
          />
          <Button type="submit" disabled={busy || bad || draft === null}>
            {busy ? 'Saving…' : 'Save'}
          </Button>
        </form>
      )}
    </Field>
  );
}
