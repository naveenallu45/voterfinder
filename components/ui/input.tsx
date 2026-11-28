import { InputHTMLAttributes, forwardRef } from "react";
import { cn } from "@/lib/utils/cn";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...props }, ref) => (
    <input
      ref={ref}
      className={cn(
        "h-11 w-full rounded-xl border border-border bg-white px-3 text-sm text-foreground placeholder:text-muted-foreground outline-none transition focus:border-gray-400 focus:ring-2 focus:ring-accent/20 disabled:bg-muted",
        className
      )}
      {...props}
    />
  )
);
Input.displayName = "Input";
