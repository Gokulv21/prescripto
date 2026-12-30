import { ReactNode } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ResponsiveContainer, Tooltip, TooltipProps } from 'recharts';
import { cn } from '@/lib/utils';
import { motion } from 'framer-motion';

interface ChartContainerProps {
  title: string;
  description?: string;
  children: ReactNode;
  className?: string;
  icon?: ReactNode;
  extra?: ReactNode;
  height?: number | string;
  footer?: ReactNode;
  topSlot?: ReactNode;
}

export const ChartContainer = ({ title, description, children, className, icon, extra, height = 300, footer, topSlot }: ChartContainerProps) => (
  <Card className={cn("border border-slate-900/[0.06] dark:border-white/[0.04] bg-white/80 dark:bg-slate-900/75 backdrop-blur-2xl saturate-150 shadow-[0_10px_32px_-10px_rgba(15,23,42,0.13)] dark:shadow-[0_14px_40px_-10px_rgba(0,0,0,0.65)] overflow-hidden group hover:shadow-xl transition-all duration-300 rounded-[26px]", className)}>
    <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between space-y-0 pb-4 border-b border-border/50 gap-3">
      <div className="flex items-center gap-3 min-w-0">
        {icon && (
          <div className="p-2 bg-primary/10 rounded-xl text-primary group-hover:scale-110 transition-transform duration-300 shrink-0">
            {icon}
          </div>
        )}
        <div className="space-y-0.5 min-w-0">
          <CardTitle className="text-base font-bold tracking-tight text-foreground truncate">{title}</CardTitle>
          {description && <p className="text-[10px] uppercase tracking-widest font-bold text-muted-foreground/60 truncate">{description}</p>}
        </div>
      </div>
      {extra && <div className="min-w-0">{extra}</div>}
    </CardHeader>
    <CardContent className="pt-6">
      {topSlot}
      <div className="w-full" style={{ height: typeof height === 'number' ? `${height}px` : height }}>
        <ResponsiveContainer width="100%" height="100%">
          {children as any}
        </ResponsiveContainer>
      </div>
      {footer}
    </CardContent>
  </Card>
);

export const CustomTooltip = ({ active, payload, label }: TooltipProps<number, string>) => {
  if (active && payload && payload.length) {
    // Deduplicate entries by name to avoid repetition in ComposedCharts
    const uniquePayload = payload.reduce((acc: any[], current) => {
      const x = acc.find(item => item.name === current.name);
      if (!x) return acc.concat([current]);
      else return acc;
    }, []);

    return (
      <div className="bg-white/92 dark:bg-slate-900/90 backdrop-blur-xl border border-slate-900/[0.06] dark:border-white/[0.04] p-2.5 sm:p-3 rounded-2xl shadow-2xl animate-in zoom-in-95 duration-200 pointer-events-none select-none max-w-[220px]">
        <p className="text-[11px] font-black uppercase tracking-wider text-muted-foreground mb-1.5 border-b border-border/50 pb-1 truncate">{label}</p>
        <div className="space-y-1">
          {uniquePayload.map((item, index) => {
            const rawName = String(item.name || '');
            const displayName = (!rawName || rawName === 'value') ? 'Patients' : rawName;
            return (
              <div key={index} className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-1.5 min-w-0">
                  <div className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: item.color || 'hsl(var(--primary))' }} />
                  <span className="text-xs font-bold text-foreground truncate">{displayName}:</span>
                </div>
                <span className="text-xs font-black text-primary shrink-0 tabular-nums">
                  {item.value}
                  {displayName.toLowerCase() === 'percentage' ? '%' : displayName.toLowerCase().includes('patient') ? '' : ''}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    );
  }
  return null;
};

export const MetricCard = ({ label, value, trend, icon, color, delay = 0 }: { label: string, value: string | number, trend?: string, icon: ReactNode, color: string, delay?: number }) => (
  <motion.div
    initial={{ opacity: 0, y: 20 }}
    animate={{ opacity: 1, y: 0 }}
    transition={{ duration: 0.5, delay }}
  >
    <Card className="hover:shadow-xl transition-all duration-300 overflow-hidden group rounded-[26px]">
      <CardContent className="pt-6">
        <div className="flex items-center justify-between mb-4">
          <div className={cn("w-12 h-12 rounded-2xl flex items-center justify-center transition-transform group-hover:scale-110 group-hover:rotate-3 shadow-inner", color)}>
            {icon}
          </div>
          {trend && (
            <div className="px-2.5 py-1 rounded-full bg-secondary/50 border border-border text-[9px] font-black uppercase tracking-widest text-muted-foreground">
              {trend}
            </div>
          )}
        </div>
        <div className="min-w-0">
          <p className="text-xs font-bold text-muted-foreground uppercase tracking-widest ml-0.5 truncate">{label}</p>
          <p className="text-3xl sm:text-4xl font-extrabold text-foreground tracking-tighter mt-1 tabular-nums group-hover:text-primary transition-colors truncate">{value}</p>
        </div>
      </CardContent>
    </Card>
  </motion.div>
);
