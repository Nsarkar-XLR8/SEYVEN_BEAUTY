'use client';

import React, { useEffect, useRef, useState } from 'react';
import { ShoppingBag, Check, RotateCcw } from 'lucide-react';
import { useCart } from '@/context/cart-context';
import { CustomerOrder, OrderItemView } from '@/lib/customer-orders';

function canReorderItem(it: OrderItemView): boolean {
  return Boolean(
    it.variantId &&
      it.productId &&
      it.slug &&
      it.isAvailable !== false &&
      Number(it.currentPriceBdt ?? it.priceBdt ?? it.unitPrice ?? 0) >= 0
  );
}

interface ReorderButtonProps {
  order: CustomerOrder;
  label?: string;
  variant?: 'dark' | 'outline' | 'subtle';
  className?: string;
}

export function ReorderButton({
  order,
  label = 'Add to Bag Again',
  variant = 'dark',
  className = '',
}: ReorderButtonProps) {
  const { addItem, openBag } = useCart();
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'warn'; text: string } | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const items = order.items || [];
  const availableItems = items.filter(canReorderItem);
  const hasAvailable = availableItems.length > 0;

  const handleReorder = () => {
    if (!hasAvailable) {
      setFeedback({
        tone: 'warn',
        text: 'These formulations are currently unavailable online. Our concierge can help you.',
      });
      return;
    }

    availableItems.forEach((it) => {
      const unitPrice = Number(it.currentPriceBdt ?? it.priceBdt ?? it.unitPrice ?? 0);
      addItem(
        {
          variantId: it.variantId!,
          productId: it.productId!,
          slug: it.slug!,
          titleEn: it.title || it.titleEn || 'SEYVEN Formulation',
          titleBn: it.titleBn || it.title || '',
          volume: it.volume || it.variant || 'Standard',
          priceBdt: unitPrice,
          image: it.image || undefined,
          isBundle: Boolean(it.isBundle),
        },
        Math.max(1, Number(it.quantity) || 1),
        false
      );
    });

    openBag();

    if (availableItems.length < items.length) {
      setFeedback({
        tone: 'warn',
        text: `Added ${availableItems.length} of ${items.length} items — some are currently unavailable.`,
      });
    } else {
      setFeedback({ tone: 'success', text: 'Added to your bag.' });
    }

    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setFeedback(null), 5000);
  };

  const variantClasses =
    variant === 'dark'
      ? 'bg-[#1C1917] hover:bg-[#8C6D3B] text-[#FAF8F5] border-[#1C1917] hover:border-[#8C6D3B]'
      : variant === 'outline'
      ? 'bg-white hover:bg-[#F9F6F0] text-[#1C1917] border-[#E6DFD5] hover:border-[#C7A97B]'
      : 'bg-transparent hover:bg-[#F9F6F0] text-[#8C6D3B] border-transparent hover:border-[#E6DFD5]';

  const hasUnavailableMix = hasAvailable && availableItems.length < items.length;

  return (
    <div className={`inline-flex flex-col items-start gap-1.5 ${className}`}>
      <button
        type="button"
        onClick={handleReorder}
        className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 text-[10px] uppercase tracking-[0.18em] font-medium border transition-colors cursor-pointer ${variantClasses}`}
      >
        {feedback?.tone === 'success' ? (
          <Check className="w-3.5 h-3.5" />
        ) : hasAvailable ? (
          variant === 'subtle' ? (
            <RotateCcw className="w-3.5 h-3.5" />
          ) : (
            <ShoppingBag className="w-3.5 h-3.5 stroke-[1.6]" />
          )
        ) : (
          <ShoppingBag className="w-3.5 h-3.5 stroke-[1.6] opacity-50" />
        )}
        <span>{label}</span>
      </button>

      {feedback && (
        <p
          className={`text-[11px] leading-snug max-w-[260px] font-light ${
            feedback.tone === 'success' ? 'text-emerald-700' : 'text-amber-800'
          }`}
        >
          {feedback.text}
        </p>
      )}
      {!feedback && hasUnavailableMix && (
        <p className="text-[10px] text-[#1C1917]/50 font-light">
          Some items are currently unavailable
        </p>
      )}
    </div>
  );
}
