import Link from "next/link";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { restoreSteps, type RestoreReport } from "@/lib/backup";
import { PostForm } from "../post-form";

export function RestoreResults({ report, busy, check }: {
  report: RestoreReport;
  busy: boolean;
  check: (passphrase: string) => void;
}) {
  const failed = report.failed && Object.keys(restoreSteps).indexOf(report.failed);
  return <div className="mt-4 grid gap-3 rounded-lg border p-4">
    {report.failed ? <Alert variant="destructive"><AlertDescription>
      Restore check failed. Check free space and verify this file or try another backup.
    </AlertDescription></Alert> : <strong role="status">Restore checks passed. The active catalogue is unchanged.</strong>}
    <ul className="grid gap-1">
      {Object.values(restoreSteps).map((label, index) => {
        const passed = failed === undefined || index < failed;
        return <li key={label} className="flex items-center justify-between gap-2 text-sm">
          {label}
          <Badge variant={passed ? "secondary" : index === failed ? "destructive" : "outline"}>
            {passed ? "Passed" : index === failed ? "Failed" : "Not run"}
          </Badge>
        </li>;
      })}
    </ul>
    {report.counts.length > 0 && <details open={report.failed === "counts"}>
      <summary className="cursor-pointer font-medium">Record counts</summary>
      <table className="mt-2 w-full text-sm tabular-nums">
        <thead><tr><th className="text-left">Records</th><th>Backup</th><th>Restored</th></tr></thead>
        <tbody>{report.counts.map(({ label, before, after }) => <tr key={label}
          className={before !== after ? "font-bold text-destructive" : ""}>
          <th scope="row" className="text-left font-normal">{label}</th>
          <td className="text-center">{before}</td><td className="text-center">{after}</td>
        </tr>)}</tbody>
      </table>
    </details>}
    {report.vault === "absent" && <p>This backup has no vault.</p>}
    {report.vault === "unlocked" && <p role="status">Backup vault check passed. No session was opened.</p>}
    {(report.vault === "unchecked" || report.vault === "failed") && <>
      {report.vault === "failed" && <p role="alert">Could not unlock this backup. Check the passphrase from the backup date.</p>}
      <PostForm busy={busy} autoComplete="off" className="form-stack border-t pt-3" onSubmit={event => {
        event.preventDefault();
        const form = event.currentTarget;
        const passphrase = String(new FormData(form).get("passphrase"));
        form.reset();
        check(passphrase);
      }}>
        <label>Backup passphrase (optional)
          <Input name="passphrase" type="password" required autoComplete="off" />
        </label>
        <p className="text-sm text-muted-foreground">Use the passphrase from the backup date. This checks a fresh copy without opening a vault session.</p>
        <Button type="submit" variant="outline">{busy ? "Checking…" : "Check backup vault"}</Button>
      </PostForm>
    </>}
    <Link href="/">Return to catalogue</Link>
  </div>;
}
