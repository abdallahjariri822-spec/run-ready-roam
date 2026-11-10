import { Toaster as Sonner } from "sonner";

type ToasterProps = React.ComponentProps<typeof Sonner>;

/**
 * Noir & Gold toast styling. Deep noir surface, gold border/accents,
 * semantic colours for success/warning/error. Uses admin design tokens
 * so it stays consistent with the dashboard palette.
 */
const Toaster = ({ ...props }: ToasterProps) => {
  return (
    <Sonner
      className="toaster group"
      position="top-center"
      dir="rtl"
      toastOptions={{
        style: {
          background:
            "linear-gradient(135deg, rgba(20,20,20,0.98) 0%, rgba(13,13,13,0.98) 100%)",
          color: "var(--admin-text-primary)",
          border: "1px solid var(--admin-border-strong)",
          boxShadow:
            "0 12px 32px -8px rgba(0,0,0,0.6), 0 0 0 1px color-mix(in oklab, var(--admin-accent) 18%, transparent)",
          backdropFilter: "blur(10px)",
        },
        classNames: {
          toast: "group toast text-fs-sm",
          title: "font-semibold",
          description: "text-fs-xs opacity-85",
          actionButton:
            "group-[.toast]:bg-[color:var(--admin-accent)] group-[.toast]:text-black group-[.toast]:font-semibold",
          cancelButton:
            "group-[.toast]:bg-[color:var(--admin-bg-input)] group-[.toast]:text-[color:var(--admin-text-secondary)]",
          success:
            "group-[.toaster]:!border-[color:color-mix(in_oklab,var(--admin-success-text)_45%,transparent)]",
          error:
            "group-[.toaster]:!border-[color:color-mix(in_oklab,var(--admin-danger-text)_50%,transparent)]",
          warning:
            "group-[.toaster]:!border-[color:color-mix(in_oklab,var(--admin-warning-text)_50%,transparent)]",
          info:
            "group-[.toaster]:!border-[color:color-mix(in_oklab,var(--admin-accent)_45%,transparent)]",
        },
      }}
      {...props}
    />
  );
};

export { Toaster };
