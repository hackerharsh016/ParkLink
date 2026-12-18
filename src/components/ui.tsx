import type { ReactNode } from 'react';
import { AlertCircle, CheckCircle2, Clock, HelpCircle, Info, Loader2, ShieldAlert, WifiOff } from 'lucide-react';
import type { ConfidenceLabel, FreshnessStatus, LegalStatus, SafetyStatus } from '@/domain/types';
import { STRINGS } from '@/domain/strings';

export function Button({
  children,
  variant = 'primary',
  size = 'md',
  className = '',
  disabled,
  loading,
  type = 'button',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost' | 'warning';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
}) {
  const base =
    'inline-flex items-center justify-center gap-2 font-semibold rounded-[12px] transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer select-none';
  const variants: Record<string, string> = {
    primary: 'bg-[#087F76] text-white hover:bg-[#06655E]',
    secondary: 'bg-white text-[#142B2A] border border-[#D5E1DE] hover:bg-[#E6F4F2]',
    danger: 'bg-[#B42318] text-white hover:bg-[#911B13]',
    warning: 'bg-[#946200] text-white hover:bg-[#7A5000]',
    ghost: 'bg-transparent text-[#142B2A] hover:bg-[#E6F4F2]',
  };
  const sizes: Record<string, string> = {
    sm: 'px-3 py-2 text-sm min-h-[40px]',
    md: 'px-4 py-2.5 text-sm min-h-[48px]',
    lg: 'px-6 py-4 text-base min-h-[56px]',
  };

  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={`${base} ${variants[variant]} ${sizes[size]} ${className}`}
      {...props}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
      {children}
    </button>
  );
}

export function Card({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`bg-white border border-[#D5E1DE] rounded-[12px] p-4 ${className}`}
    >
      {children}
    </div>
  );
}

export function Badge({
  children,
  tone = 'neutral',
  className = '',
}: {
  children: ReactNode;
  tone?: 'teal' | 'amber' | 'red' | 'neutral' | 'outline';
  className?: string;
}) {
  const tones: Record<string, string> = {
    teal: 'bg-[#E6F4F2] text-[#065F59] border border-[#B9DDD9]',
    amber: 'bg-[#FEF6E4] text-[#7A5000] border border-[#F0D395]',
    red: 'bg-[#FDECEC] text-[#911B13] border border-[#F4C4C0]',
    neutral: 'bg-[#EFF3F2] text-[#334A46] border border-[#D5E1DE]',
    outline: 'bg-white text-[#526662] border border-[#D5E1DE]',
  };
  return (
    <span
      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${tones[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

export function DemoBadge() {
  return (
    <Badge tone="amber" className="uppercase tracking-wide text-[10px]">
      {STRINGS.demoBadge}
    </Badge>
  );
}

export function FreshnessBadge({
  freshness,
  conflict,
}: {
  freshness: FreshnessStatus;
  conflict?: boolean;
}) {
  if (conflict) {
    return (
      <Badge tone="red">
        <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
        Conflict — Unknown
      </Badge>
    );
  }
  switch (freshness) {
    case 'fresh':
      return (
        <Badge tone="teal">
          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
          Fresh (≤5 min)
        </Badge>
      );
    case 'estimated':
      return (
        <Badge tone="amber">
          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
          Estimated (5–15 min)
        </Badge>
      );
    case 'stale':
      return (
        <Badge tone="neutral">
          <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
          Stale — Unknown
        </Badge>
      );
    default:
      return (
        <Badge tone="neutral">
          <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
          Unknown
        </Badge>
      );
  }
}

export function LegalStatusBadge({ status }: { status: LegalStatus }) {
  const tone =
    status === 'approved'
      ? 'teal'
      : status === 'candidate'
      ? 'amber'
      : status === 'prohibited'
      ? 'red'
      : 'neutral';
  return <Badge tone={tone}>{status}</Badge>;
}

export function SafetyStatusBadge({ status }: { status: SafetyStatus }) {
  const tone =
    status === 'safe'
      ? 'teal'
      : status === 'caution'
      ? 'amber'
      : status === 'unsafe'
      ? 'red'
      : 'neutral';
  return <Badge tone={tone}>Safety: {status}</Badge>;
}

export function ConfidenceBadge({ label }: { label: ConfidenceLabel }) {
  const tone =
    label === 'high'
      ? 'teal'
      : label === 'medium'
      ? 'amber'
      : label === 'conflict'
      ? 'red'
      : 'neutral';
  return <Badge tone={tone}>Confidence: {label}</Badge>;
}

export function StateBanner({
  tone = 'info',
  title,
  message,
  action,
}: {
  tone?: 'info' | 'warning' | 'error' | 'offline';
  title?: string;
  message: string;
  action?: ReactNode;
}) {
  const styles: Record<string, string> = {
    info: 'bg-[#E6F4F2] border-[#B9DDD9] text-[#142B2A]',
    warning: 'bg-[#FEF6E4] border-[#F0D395] text-[#5C3D00]',
    error: 'bg-[#FDECEC] border-[#F4C4C0] text-[#7A1710]',
    offline: 'bg-[#EFF3F2] border-[#BACAC6] text-[#142B2A]',
  };
  const Icon =
    tone === 'offline'
      ? WifiOff
      : tone === 'error'
      ? AlertCircle
      : tone === 'warning'
      ? ShieldAlert
      : Info;

  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={`border rounded-[12px] p-3 flex items-start gap-3 ${styles[tone]}`}
    >
      <Icon className="h-5 w-5 shrink-0 mt-0.5" aria-hidden="true" />
      <div className="flex-1 min-w-0">
        {title ? <p className="font-semibold text-sm">{title}</p> : null}
        <p className="text-sm">{message}</p>
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

export function LoadingState({ label = 'Loading...' }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-12 text-[#526662]" role="status">
      <Loader2 className="h-5 w-5 animate-spin text-[#087F76]" aria-hidden="true" />
      <span className="text-sm font-medium">{label}</span>
    </div>
  );
}

export function EmptyState({
  title,
  message,
  action,
}: {
  title: string;
  message: string;
  action?: ReactNode;
}) {
  return (
    <Card className="text-center py-8">
      <p className="font-semibold text-[#142B2A]">{title}</p>
      <p className="text-sm text-[#526662] mt-1 max-w-md mx-auto">{message}</p>
      {action ? <div className="mt-4 flex justify-center">{action}</div> : null}
    </Card>
  );
}
