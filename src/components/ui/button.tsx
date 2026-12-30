import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full text-sm font-semibold ring-offset-background transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:ring-offset-1 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          "bg-primary/[0.14] dark:bg-primary/25 text-primary dark:text-white border border-primary/25 dark:border-primary/40 backdrop-blur-xl shadow-[0_4px_14px_-4px_hsl(var(--primary)/0.22),inset_0_1px_0_0_rgba(255,255,255,0.72)] dark:shadow-[0_4px_16px_-4px_rgba(0,0,0,0.45),inset_0_1px_0_0_rgba(255,255,255,0.14)] hover:bg-primary/[0.22] dark:hover:bg-primary/35 hover:border-primary/40",
        destructive:
          "bg-rose-500/[0.13] dark:bg-rose-500/20 text-rose-600 dark:text-rose-300 border border-rose-500/25 backdrop-blur-xl shadow-[0_4px_14px_-4px_rgba(244,63,94,0.18),inset_0_1px_0_0_rgba(255,255,255,0.6)] hover:bg-rose-500/[0.22] dark:hover:bg-rose-500/30",
        success:
          "bg-emerald-500/[0.13] dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25 backdrop-blur-xl shadow-[0_4px_14px_-4px_rgba(16,185,129,0.18),inset_0_1px_0_0_rgba(255,255,255,0.6)] hover:bg-emerald-500/[0.22] dark:hover:bg-emerald-500/30",
        warning:
          "bg-amber-500/[0.13] dark:bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/25 backdrop-blur-xl shadow-[0_4px_14px_-4px_rgba(245,158,11,0.18),inset_0_1px_0_0_rgba(255,255,255,0.6)] hover:bg-amber-500/[0.22] dark:hover:bg-amber-500/30",
        outline:
          "border border-slate-900/[0.09] dark:border-white/[0.12] bg-white/80 dark:bg-slate-900/70 backdrop-blur-xl text-foreground hover:bg-white/95 dark:hover:bg-slate-800/85 hover:text-foreground active:bg-white shadow-[0_2px_10px_-3px_rgba(15,23,42,0.08),inset_0_1px_0_0_rgba(255,255,255,0.75)] dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08)]",
        secondary:
          "bg-slate-900/[0.06] dark:bg-white/[0.08] border border-slate-900/[0.06] dark:border-white/[0.08] backdrop-blur-md text-foreground hover:bg-slate-900/[0.10] dark:hover:bg-white/[0.14]",
        ghost: "hover:bg-slate-900/[0.06] dark:hover:bg-white/[0.08] hover:text-foreground active:bg-slate-900/[0.10] dark:active:bg-white/[0.12]",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default: "h-10 px-5 py-2",
        sm: "h-9 px-3.5",
        lg: "h-11 px-8",
        icon: "h-10 w-10",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return <Comp className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props} />;
  },
);
Button.displayName = "Button";

export { Button, buttonVariants };
