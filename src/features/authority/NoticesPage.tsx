import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, DemoBadge, LoadingState, StateBanner } from '@/components/ui';
import { formatIstTimestamp } from '@/domain/geo';
import { STRINGS } from '@/domain/strings';
import type { NoticeType } from '@/domain/types';
import { fetchActiveNotices, fetchAllZonesAuthority, publishAuthorityNotice } from '@/services/api';

export function AuthorityNoticesPage() {
  const queryClient = useQueryClient();
  const noticesQuery = useQuery({ queryKey: ['notices'], queryFn: fetchActiveNotices });
  const zonesQuery = useQuery({ queryKey: ['authorityZones'], queryFn: fetchAllZonesAuthority });

  const [noticeType, setNoticeType] = useState<NoticeType>('advisory');
  const [area, setArea] = useState('');
  const [zoneId, setZoneId] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);

  const handlePublish = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      await publishAuthorityNotice({
        zoneId: zoneId || null,
        area: area || null,
        noticeType,
        title,
        body,
      });
      setTitle('');
      setBody('');
      setMsg({ tone: 'info', text: 'Notice published and pushed via Realtime.' });
      void queryClient.invalidateQueries({ queryKey: ['notices'] });
    } catch (err) {
      setMsg({ tone: 'error', text: err instanceof Error ? err.message : 'Failed to publish notice.' });
    } finally {
      setBusy(false);
    }
  };

  if (noticesQuery.isLoading) return <LoadingState label="Loading notices..." />;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-[#142B2A]">Operational Notices & Alerts</h1>
        <p className="text-sm text-[#526662]">
          Citizens receive active notices in-app immediately. No remote push infrastructure is required.
        </p>
      </div>

      {msg ? <StateBanner tone={msg.tone} message={msg.text} /> : null}

      <div className="grid gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-2">
          <form onSubmit={handlePublish} className="space-y-3 text-sm">
            <h2 className="font-bold text-base">Publish Notice</h2>
            <div>
              <label className="block text-xs font-semibold mb-1">Type</label>
              <select
                value={noticeType}
                onChange={(e) => setNoticeType(e.target.value as NoticeType)}
                className="w-full min-h-[42px] px-3 rounded-[8px] border border-[#D5E1DE] bg-white"
              >
                <option value="advisory">advisory</option>
                <option value="restriction">restriction</option>
                <option value="closure">closure</option>
                <option value="demo_info">demo_info</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Area (optional)</label>
              <select
                value={area}
                onChange={(e) => setArea(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-[8px] border border-[#D5E1DE] bg-white"
              >
                <option value="">All areas</option>
                {STRINGS.areas.map((a) => (
                  <option key={a} value={a}>{a}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Zone (optional)</label>
              <select
                value={zoneId}
                onChange={(e) => setZoneId(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-[8px] border border-[#D5E1DE] bg-white"
              >
                <option value="">No specific zone</option>
                {(zonesQuery.data ?? []).map((z) => (
                  <option key={z.id} value={z.id}>
                    {z.code} — {z.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Title</label>
              <input
                required
                minLength={3}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-[8px] border border-[#D5E1DE]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Message</label>
              <textarea
                required
                minLength={3}
                rows={3}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                className="w-full p-2.5 rounded-[8px] border border-[#D5E1DE]"
              />
            </div>
            <Button type="submit" className="w-full" loading={busy}>
              Publish Notice
            </Button>
          </form>
        </Card>

        <div className="lg:col-span-3 space-y-3">
          {(noticesQuery.data ?? []).map((n) => (
            <Card key={n.id} className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <Badge tone={n.notice_type === 'closure' ? 'red' : 'teal'}>
                    {n.notice_type}
                  </Badge>
                  {n.is_demo ? <DemoBadge /> : null}
                  {n.area ? <Badge tone="outline">{n.area}</Badge> : null}
                </div>
                <span className="text-xs text-[#526662]">
                  {formatIstTimestamp(n.effective_from)}
                </span>
              </div>
              <h3 className="font-bold text-sm">{n.title}</h3>
              <p className="text-sm text-[#526662]">{n.body}</p>
            </Card>
          ))}
        </div>
      </div>
    </div>
  );
}
