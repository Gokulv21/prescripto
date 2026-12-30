import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl text-sm font-semibold ring-offset-background transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          "bg-primary/[0.14] dark:bg-primary/25 text-primary dark:text-white border border-primary/25 dark:border-primary/40 backdrop-blur-xl shadow-[0_4px_14px_-4px_hsl(var(--primary)/0.25),inset_0_1px_0_0_rgba(255,255,255,0.55)] dark:shadow-[0_4px_16px_-4px_rgba(0,0,0,0.45),inset_0_1px_0_0_rgba(255,255,255,0.14)] hover:bg-primary/[0.22] dark:hover:bg-primary/35 hover:border-primary/40",
        destructive:
          "bg-rose-500/[0.12] dark:bg-rose-500/20 text-rose-600 dark:text-rose-300 border border-rose-500/25 backdrop-blur-xl shadow-xs hover:bg-rose-500/20 dark:hover:bg-rose-500/30",
        outline:
          "border border-slate-900/10 dark:border-white/10 bg-white/75 dark:bg-slate-900/60 backdrop-blur-xl text-foreground hover:bg-white/95 dark:hover:bg-slate-800/80 hover:text-foreground active:bg-white shadow-xs",
        secondary:
          "bg-slate-900/[0.06] dark:bg-white/[0.08] border border-slate-900/[0.06] dark:border-white/[0.08] backdrop-blur-md text-foreground hover:bg-slate-900/[0.10] dark:hover:bg-white/[0.14]",
        ghost: "hover:bg-slate-900/[0.06] dark:hover:bg-white/[0.08] hover:text-foreground active:bg-slate-900/[0.10] dark:active:bg-white/[0.12]",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default: "h-10 px-4 py-2",
        sm: "h-9 rounded-xl px-3",
        lg: "h-11 rounded-2xl px-8",
        icon: "h-10 w-10 rounded-xl",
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
