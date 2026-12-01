import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  HelpCircle,
  Info,
} from 'lucide-react';
import type { DamageClass, PriorityLevel } from '../types';

interface PriorityIndicatorProps {
  level: PriorityLevel | DamageClass | string;
}

const CONFIG: Record<
  string,
  { label: string; textClass: string; Icon: typeof AlertOctagon }
> = {
  critical: { label: 'Critical', textClass: 'text-red-400', Icon: AlertOctagon },
  severe: { label: 'Severe', textClass: 'text-red-400', Icon: AlertOctagon },
  high: { label: 'High', textClass: 'text-amber-400', Icon: AlertTriangle },
  moderate: { label: 'Moderate', textClass: 'text-amber-400', Icon: AlertTriangle },
  medium: { label: 'Medium', textClass: 'text-sky-400', Icon: Info },
  minor: { label: 'Minor', textClass: 'text-sky-400', Icon: Info },
  low: { label: 'Low', textClass: 'text-emerald-400', Icon: CheckCircle2 },
  no_visible_damage: {
    label: 'No Visible Damage',
    textClass: 'text-emerald-400',
    Icon: CheckCircle2,
  },
  unknown: { label: 'Unknown', textClass: 'text-slate-400', Icon: HelpCircle },
};

/**
 * Accessible priority/severity indicator pairing color with both explicit icon and text label.
 * Avoids pill enclosure clutter in favor of clean inline operational typography.
 */
export function PriorityIndicator({ level }: PriorityIndicatorProps) {
  const cfg = CONFIG[level] ?? CONFIG.unknown;
  const Icon = cfg.Icon;
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-semibold ${cfg.textClass} whitespace-nowrap`}>
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{cfg.label}</span>
    </span>
  );
}
