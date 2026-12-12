import { motion } from 'framer-motion';
import { cn } from '@/lib/utils';
import { Sparkles } from 'lucide-react';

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
    <div className={cn("relative w-full pb-6 mb-6 border-b border-slate-200/70 dark:border-slate-800/70", className)}>
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
        <motion.div
          initial={{ y: -6, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          transition={{ duration: 0.3 }}
          className="space-y-2 max-w-xl"
        >
          <div className="inline-flex items-center gap-2">
            <span className="h-5 w-1 rounded-full bg-primary/80" />
            <h1 className="text-2xl sm:text-3xl font-black tracking-tight bg-gradient-to-r from-slate-900 via-slate-800 to-slate-600 dark:from-white dark:via-slate-100 dark:to-slate-400 bg-clip-text text-transparent">
              {title}
            </h1>
          </div>
          <p className="text-muted-foreground text-xs sm:text-sm font-medium leading-relaxed pl-3">
            {description}
          </p>
        </motion.div>

        {children && (
          <motion.div 
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ delay: 0.1, duration: 0.3 }}
            className="flex justify-center md:justify-end shrink-0"
          >
            {children}
          </motion.div>
        )}
      </div>
    </div>
  );
}
