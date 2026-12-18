import { useQuery } from '@tanstack/react-query';
import { Badge, Card, LoadingState, StateBanner } from '@/components/ui';
import { formatIstTimestamp } from '@/domain/geo';
import { fetchAuditLogAuthority } from '@/services/api';

export function AuthorityAuditPage() {
  const auditQuery = useQuery({
    queryKey: ['authorityAudit'],
    queryFn: () => fetchAuditLogAuthority(120),
  });

  if (auditQuery.isLoading) return <LoadingState label="Loading append-only audit log..." />;
  if (auditQuery.isError) {
    return (
      <StateBanner
        tone="error"
        message={auditQuery.error instanceof Error ? auditQuery.error.message : 'Audit query error'}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-[#142B2A]">Audit History</h1>
        <p className="text-sm text-[#526662]">
          Append-only record of authority zone edits, closures, QR token events, snapshots,
          corrections, notices, and role changes.
        </p>
      </div>

      <Card className="overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead>
            <tr className="border-b border-[#D5E1DE] text-[#526662]">
              <th className="py-2 pr-2">Timestamp (IST)</th>
              <th className="py-2 pr-2">Entity</th>
              <th className="py-2 pr-2">Action</th>
              <th className="py-2 pr-2">Reason</th>
              <th className="py-2">Summary</th>
            </tr>
          </thead>
          <tbody>
            {(auditQuery.data ?? []).map((row) => (
              <tr key={row.id} className="border-b border-[#EFF3F2]">
                <td className="py-2 pr-2 whitespace-nowrap">
                  {formatIstTimestamp(row.created_at)}
                </td>
                <td className="py-2 pr-2 font-mono">{row.entity}</td>
                <td className="py-2 pr-2">
                  <Badge tone={row.action === 'revoke' || row.action === 'close' ? 'red' : 'teal'}>
                    {row.action}
                  </Badge>
                </td>
                <td className="py-2 pr-2 max-w-xs">{row.reason || '—'}</td>
                <td className="py-2 font-mono text-[11px] max-w-sm truncate">
                  {JSON.stringify(row.after_summary ?? {})}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
