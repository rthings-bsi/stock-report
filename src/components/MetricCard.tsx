'use client';

import React from 'react';
import { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useUITheme } from './UIThemeContext';

interface MetricCardProps {
  title: string;
  value: string;
  subValue?: string;
  description?: string;
  icon: LucideIcon;
  badge?: string;
  variant?: 'default' | 'blue' | 'danger' | 'warning';
}

export const MetricCard: React.FC<MetricCardProps> = ({
  title,
  value,
  subValue,
  description,
  icon: Icon,
  badge,
  variant = 'default'
}) => {
  const { isVeloHub } = useUITheme();

  const cardBorder = isVeloHub
    ? {
        default: 'velohub-glass hover:border-white',
        blue: 'velohub-glass hover:border-[#b2abff]',
        danger: 'velohub-glass hover:border-rose-300',
        warning: 'velohub-glass hover:border-orange-300',
      }
    : {
        default: 'border-[#e8e4dd] bg-white hover:border-[#006041]/40',
        blue: 'border-[#cde0d9] bg-white hover:border-[#006041]',
        danger: 'border-amber-300/90 bg-amber-50/25 hover:border-amber-500',
        warning: 'border-amber-200/90 bg-amber-50/15 hover:border-amber-400',
      };

  const iconBg = isVeloHub
    ? {
        default: 'bg-[#efeeff] text-[#6c63ff] border-[#dcd9ff]',
        blue: 'bg-gradient-to-br from-[#7B74FF] to-[#5B52F6] text-white border-transparent shadow-[0_8px_18px_-5px_rgba(108,99,255,0.58)]',
        danger: 'bg-gradient-to-br from-rose-500 to-red-600 text-white border-transparent shadow-[0_8px_18px_-5px_rgba(244,63,94,0.5)]',
        warning: 'bg-gradient-to-br from-[#ff884d] to-[#ff6b2c] text-white border-transparent shadow-[0_8px_18px_-5px_rgba(255,107,44,0.52)]',
      }
    : {
        default: 'bg-[#f4f2ef] text-[#1a4034] border-[#e6e2db]',
        blue: 'bg-[#006041] text-[#d0d784] border-[#006041] shadow-xs',
        danger: 'bg-amber-400 text-[#18191f] border-amber-500 font-bold',
        warning: 'bg-amber-100 text-amber-900 border-amber-200',
      };

  const badgeStyles = isVeloHub
    ? {
        default: 'border-[#dfe4f0] bg-white/85 text-[#49536d]',
        blue: 'border-[#d4d0ff] bg-[#efeeff] text-[#5b52f6]',
        danger: 'border-rose-200 bg-rose-50 text-rose-700 font-bold',
        warning: 'border-orange-200 bg-orange-50 text-[#ea580c]',
      }
    : {
        default: 'border-[#e6e2db] bg-[#f4f2ef] text-[#59575c]',
        blue: 'border-[#b9c372] border-dashed bg-[#d0d784]/15 text-[#5e682f]',
        danger: 'border-amber-300 bg-amber-50 text-amber-900 font-extrabold',
        warning: 'border-amber-300 bg-amber-50 text-amber-800',
      };

  return (
    <div
      className={cn(
        'border p-4 flex flex-col justify-between transition-all duration-200 min-w-0 h-full',
        isVeloHub
          ? 'rounded-[18px] text-[#121726]'
          : 'rounded-[20px] bg-white text-[#222126] shadow-[0_2px_10px_rgba(0,0,0,0.04)] hover:shadow-[0_12px_28px_-12px_rgba(26,64,52,0.14)]',
        cardBorder[variant]
      )}
    >
      {/* Top Header: Title & Medallion / VeloHub Squircle Icon */}
      <div className="flex items-start justify-between gap-2">
        <div className="space-y-1 min-w-0 flex-1">
          <p
            className={cn(
              'text-[10.5px] xl:text-[11px] font-bold uppercase tracking-[0.12em] truncate',
              isVeloHub ? 'text-[#646f8a]' : 'text-[#787470]'
            )}
            title={title}
          >
            {title}
          </p>

          {/* Value + subValue responsive wrap & font scaling */}
          <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
            <h3
              className={cn(
                'text-lg sm:text-xl xl:text-2xl font-extrabold tracking-tight font-tabular leading-tight',
                isVeloHub ? 'text-[#121726]' : 'text-[#1a4034]'
              )}
            >
              {value}
            </h3>
            {subValue && (
              <span
                className={cn(
                  'text-[10.5px] sm:text-xs font-bold shrink-0 font-tabular',
                  isVeloHub ? 'text-[#6c63ff]' : 'text-[#006041]'
                )}
              >
                {subValue}
              </span>
            )}
          </div>
        </div>

        {/* Icon Badge */}
        <div
          className={cn(
            'flex shrink-0 items-center justify-center border',
            isVeloHub ? 'h-9 w-9 xl:h-10 xl:w-10 rounded-xl' : 'h-8 w-8 xl:h-9 xl:w-9 rounded-full',
            iconBg[variant]
          )}
        >
          <Icon className="h-4 w-4 sm:h-4.5 sm:w-4.5" strokeWidth={2.1} />
        </div>
      </div>

      {/* Bottom Footer: Description & Pill Badge */}
      <div
        className={cn(
          'mt-3 flex items-center justify-between gap-1.5 border-t pt-2.5 text-[10.5px] xl:text-[11px]',
          isVeloHub ? 'border-white/80' : 'border-[#efece6]'
        )}
      >
        <p
          className={cn('font-medium truncate flex-1 min-w-0', isVeloHub ? 'text-[#646f8a]' : 'text-[#787470]')}
          title={description || 'Real-time updated'}
        >
          {description || 'Real-time updated'}
        </p>
        {badge && (
          <span
            className={cn(
              'inline-flex items-center border font-bold text-[9.5px] xl:text-[10px] px-2 py-0.5 shrink-0',
              isVeloHub ? 'rounded-lg' : 'rounded-full',
              badgeStyles[variant]
            )}
          >
            {badge}
          </span>
        )}
      </div>
    </div>
  );
};
