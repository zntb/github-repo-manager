"use client";

export type SyncAccount = { id: string; login: string };

export function SyncAccounts({ accounts, selected, onChange, disabled, showSingle = false }: {
  accounts: SyncAccount[];
  selected?: string[];
  onChange: (ids?: string[]) => void;
  disabled: boolean;
  showSingle?: boolean;
}) {
  if (!accounts.length || (accounts.length === 1 && !showSingle)) return null;
  const ids = accounts.map(account => account.id);
  const checked = selected ?? ids;
  return <fieldset className="mb-3 min-w-0" disabled={disabled}>
    <legend className="text-sm font-medium">GitHub accounts to sync</legend>
    <div className="flex flex-wrap gap-x-5">
      {accounts.length > 1 && <label className="inline-label">
        <input type="checkbox" checked={checked.length === ids.length}
          ref={input => { if (input) input.indeterminate = checked.length > 0 && checked.length < ids.length; }}
          onChange={event => onChange(event.target.checked ? undefined : [])} />
        All accounts
      </label>}
      {accounts.map(({ id, login }) => (
        <label key={id} className="inline-label">
          <input type="checkbox" checked={checked.includes(id)} onChange={event => {
            const next = event.target.checked ? [...checked, id] : checked.filter(value => value !== id);
            onChange(next.length === ids.length ? undefined : next);
          }} />
          @{login}
        </label>
      ))}
    </div>
    {!checked.length && <p role="status">Select at least one account to sync.</p>}
  </fieldset>;
}
