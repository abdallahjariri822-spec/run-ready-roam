"use client";

import * as React from "react";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

type Props = {
  /** النص الكامل الذي يعرض في الـ Tooltip عند القصّ. */
  title: string;
  /** كلاسات على الغلاف (يجب أن تحتوي على truncate/min-w-0 كما هو). */
  className?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
  /** as="span" افتراضياً — يمكن تمرير "div" وغيره. */
  as?: "span" | "div";
  /** رتبة تركيز الكيبورد — يبقى قابلاً للـ Tab افتراضياً. */
  tabIndex?: number;
  dir?: "ltr" | "rtl" | "auto";
};

/**
 * يعرض Tooltip يحمل النص الكامل عندما يكون العنصر مقصوصاً فعلياً
 * (scrollWidth > clientWidth). يدعم hover والتركيز بالكيبورد.
 * يحافظ على `title` كـ fallback للـ screen readers ووسائل مساعدة أخرى.
 */
export const TruncateTooltip = React.forwardRef<HTMLElement, Props>(
  function TruncateTooltip(
    { title, className, style, children, as = "span", tabIndex = 0, dir },
    forwardedRef,
  ) {
    const innerRef = React.useRef<HTMLElement | null>(null);
    const [truncated, setTruncated] = React.useState(false);

    const setRef = React.useCallback(
      (node: HTMLElement | null) => {
        innerRef.current = node;
        if (typeof forwardedRef === "function") forwardedRef(node);
        else if (forwardedRef)
          (forwardedRef as React.MutableRefObject<HTMLElement | null>).current =
            node;
      },
      [forwardedRef],
    );

    const measure = React.useCallback(() => {
      const el = innerRef.current;
      if (!el) return;
      setTruncated(el.scrollWidth - el.clientWidth > 1);
    }, []);

    React.useEffect(() => {
      measure();
      const el = innerRef.current;
      if (!el || typeof ResizeObserver === "undefined") return;
      const ro = new ResizeObserver(() => measure());
      ro.observe(el);
      return () => ro.disconnect();
    }, [measure, children]);

    const Tag = as as unknown as React.ElementType;
    const trigger = (
      <Tag
        ref={setRef as never}
        className={className}
        style={style}
        dir={dir}
        tabIndex={truncated ? tabIndex : -1}
        title={truncated ? undefined : title}
        aria-label={truncated ? title : undefined}
      >
        {children}
      </Tag>
    );

    if (!truncated) return trigger;

    return (
      <TooltipProvider delayDuration={150} disableHoverableContent>
        <Tooltip>
          <TooltipTrigger asChild>{trigger}</TooltipTrigger>
          <TooltipContent
            side="top"
            className="max-w-[min(90vw,420px)] whitespace-pre-line break-words text-fs-xs"
          >
            {title}
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
    );
  },
);
