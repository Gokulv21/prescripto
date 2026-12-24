import { motion } from 'framer-motion';
import { cn } from '@/lib/utils';

interface PageBannerProps {
  title: string;
  description: string;
  imageSrc?: string;
  className?: string;
  children?: React.ReactNode;
}

export default function PageBanner({ 
  title, 
  description, 
  className,
  children 
}: PageBannerProps) {
  return (
    <div className={cn("relative w-full pb-3.5 mb-4 md:pb-6 md:mb-6 border-b border-slate-200/70 dark:border-slate-800/70", className)}>
      <div className="flex flex-row items-center justify-between gap-3 sm:gap-6">
        <motion.div
          initial={{ y: -6, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          transition={{ duration: 0.3 }}
          className="space-y-1 md:space-y-2 max-w-xl min-w-0 flex-1"
        >
          <div className="inline-flex items-center gap-2">
            <span className="h-4 md:h-5 w-1 rounded-full bg-primary/80 shrink-0" />
            <h1 className="text-xl sm:text-2xl md:text-3xl font-black tracking-tight bg-gradient-to-r from-slate-900 via-slate-800 to-slate-600 dark:from-white dark:via-slate-100 dark:to-slate-400 bg-clip-text text-transparent">
              {title}
            </h1>
          </div>
          <p className="text-muted-foreground text-[11px] sm:text-xs md:text-sm font-medium leading-snug md:leading-relaxed pl-3 line-clamp-1 md:line-clamp-none">
            {description}
          </p>
        </motion.div>

        {children && (
          <motion.div 
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ delay: 0.1, duration: 0.3 }}
            className="flex justify-end items-center shrink-0 [&>img]:!h-14 [&>img]:sm:!h-16 [&>img]:md:!h-36 [&>img]:lg:!h-40 [&>div]:scale-[0.46] [&>div]:origin-right [&>div]:md:scale-100"
          >
            {children}
          </motion.div>
        )}
      </div>
    </div>
  );
}
