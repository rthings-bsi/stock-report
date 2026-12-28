'use client';

import React, { useState, useRef, useEffect } from 'react';
import { LucideIcon, ChevronDown, Check, SlidersHorizontal } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useUITheme } from './UIThemeContext';

interface MenuBannerProps {
  title: string;
  icon: LucideIcon;
  watermark?: string;
  children?: React.ReactNode;
  filterBar?: React.ReactNode;
  filterLabel?: string;
  filterBarClassName?: string;
  className?: string;
}

export interface BannerSelectOption {
  value: string;
  label: string;
}

interface BannerSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: BannerSelectOption[];
  icon: LucideIcon;
  placeholder?: string;
  disabled?: boolean;
  title?: string;
  ariaLabel?: string;
  highlightSelected?: boolean;
  variant?: 'banner' | 'surface';
  align?: 'left' | 'right';
  className?: string;
}

/** Tombol aksi utama di dalam banner menu. */
export const BANNER_PRIMARY_BTN =
  'h-9 inline-flex items-center justify-center gap-1.5 px-4 rounded-full bg-white hover:bg-[#f4f2ef] text-[#006041] font-extrabold text-xs transition-all shadow-xs active:scale-95 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer shrink-0 whitespace-nowrap';

/** Tombol sekunder / navigasi di dalam banner menu. */
export const BANNER_GLASS_BTN =
  'h-9 inline-flex items-center justify-center gap-1.5 px-3.5 rounded-full bg-white/12 hover:bg-white/20 text-white border border-white/25 font-bold text-xs transition-colors disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer shrink-0 whitespace-nowrap';

/** Tombol ikon saja di dalam banner menu. */
export const BANNER_ICON_BTN =
  'h-9 w-9 inline-flex items-center justify-center rounded-full bg-white/12 hover:bg-white/20 text-[#d0d784] hover:text-white border border-white/25 transition-colors disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer shrink-0';

/** Tombol reset filter aktif di dalam banner menu (High-visibility Amber Pill). */
export const BANNER_RESET_BTN =
  'h-9 inline-flex items-center justify-center gap-1.5 px-3.5 rounded-full bg-amber-400 hover:bg-amber-300 text-[#18191f] text-xs font-extrabold transition-all shadow-xs active:scale-95 cursor-pointer shrink-0 whitespace-nowrap';

/** Wadah kontrol segmentasi di dalam banner menu (mis. ALL / LT / ST atau ALL / FG / WIP). */
export const BANNER_SEGMENT_WRAP =
  'h-9 inline-flex items-center gap-0.5 bg-white/12 p-1 rounded-full border border-white/25 shrink-0';

/** Tombol segment aktif vs tidak aktif di dalam banner. */
export const BANNER_SEGMENT_BTN = (active: boolean) =>
  cn(
    'h-7 px-3 rounded-full text-xs transition-all cursor-pointer whitespace-nowrap',
    active
      ? 'bg-white text-[#006041] font-extrabold shadow-2xs'
      : 'text-[#e7f0ee] hover:text-white hover:bg-white/10 font-bold'
  );

/** Baris toolbar filter ringan tepat di bawah `MenuBanner` (tanpa membebani header hijau). */
export const SURFACE_FILTER_BAR =
  'relative z-30 flex flex-wrap items-center justify-between gap-2.5';

/** Wadah kontrol segmentasi bergaya Fore Linen di luar banner (mis. Semua / FG / WIP atau All / LT / ST). */
export const SURFACE_SEGMENT_WRAP =
  'h-9 inline-flex items-center gap-0.5 bg-[#f4f2ef] p-1 rounded-full border border-[#e6e2db] shadow-2xs shrink-0';

/** Tombol segment aktif vs tidak aktif di toolbar filter bawah banner. */
export const SURFACE_SEGMENT_BTN = (active: boolean) =>
  cn(
    'h-7 px-3 rounded-full text-xs transition-all cursor-pointer whitespace-nowrap',
    active
      ? 'bg-[#006041] text-white font-bold shadow-[0_4px_12px_-4px_rgba(0,96,65,0.45)]'
      : 'text-[#59575c] hover:text-[#006041] hover:bg-[#e7f0ee]/70 font-semibold'
  );

/** Tombol reset filter aktif di toolbar filter bawah banner. */
export const SURFACE_RESET_BTN =
  'h-9 inline-flex items-center justify-center gap-1.5 px-3.5 rounded-full bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200/90 text-xs font-bold transition-all shadow-2xs active:scale-95 cursor-pointer shrink-0 whitespace-nowrap';

/** Dropdown pill bergaya Fore yang mendukung mode di dalam `MenuBanner` (`banner`) maupun di toolbar bawahnya (`surface`). */
export const BannerSelect: React.FC<BannerSelectProps> = ({
  value,
  onChange,
  options,
  icon: Icon,
  placeholder = 'Pilih opsi',
  disabled = false,
  title,
  ariaLabel,
  highlightSelected,
  variant = 'banner',
  align,
  className,
}) => {
  const { isVeloHub } = useUITheme();
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  const isEffectiveDisabled = disabled || options.length === 0;
  const selectedOption = options.find((opt) => opt.value === value) ?? options[0];
  const displayLabel = selectedOption?.label ?? placeholder;
  const isSurface = variant === 'surface' || isVeloHub;
  const dropdownAlign = align ?? (variant === 'surface' ? 'left' : 'right');
  const isFiltered = value !== 'ALL';
  const showSurfaceActiveTint = highlightSelected !== false && isFiltered;

  return (
    <div ref={containerRef} className={cn('relative shrink-0', className)}>
      <button
        type="button"
        disabled={isEffectiveDisabled}
        onClick={() => {
          if (!isEffectiveDisabled) setIsOpen((prev) => !prev);
        }}
        title={title}
        aria-label={ariaLabel || title || displayLabel}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        className={cn(
          'h-9 inline-flex items-center justify-between gap-2 rounded-full border px-3.5 text-xs font-bold transition-all duration-150 cursor-pointer focus:outline-none disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap',
          isSurface
            ? cn(
                'focus-visible:ring-2 focus-visible:ring-[#006041]/25 shadow-2xs',
                isOpen
                  ? 'bg-white text-[#006041] border-[#006041] shadow-[0_6px_16px_-6px_rgba(0,96,65,0.22)]'
                  : showSurfaceActiveTint
                  ? 'bg-[#e7f0ee]/80 hover:bg-[#e7f0ee] text-[#006041] border-[#006041]/35'
                  : 'bg-white hover:bg-[#faf8f5] text-[#1a4034] border-[#e6e2db] hover:border-[#006041]/35'
              )
            : cn(
                'focus-visible:ring-2 focus-visible:ring-[#d0d784]/60',
                isOpen
                  ? 'bg-white text-[#1a4034] border-white shadow-[0_6px_16px_-6px_rgba(0,0,0,0.25)]'
                  : 'bg-white/12 hover:bg-white/20 text-white border-white/25'
              )
        )}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <Icon
            className={cn(
              'h-3.5 w-3.5 shrink-0 transition-colors',
              isSurface
                ? 'text-[#006041]'
                : isOpen
                ? 'text-[#006041]'
                : 'text-[#d0d784]'
            )}
          />
          <span
            className={cn(
              'truncate max-w-[220px] sm:max-w-[260px]',
              !isSurface && !isOpen && highlightSelected && isFiltered && 'text-amber-300'
            )}
          >
            {displayLabel}
          </span>
        </div>
        <ChevronDown
          className={cn(
            'h-3.5 w-3.5 shrink-0 transition-transform duration-150',
            isSurface
              ? isOpen
                ? 'rotate-180 text-[#006041]'
                : 'text-[#787470]'
              : isOpen
              ? 'rotate-180 text-[#006041]'
              : 'text-[#d4e5e0]'
          )}
        />
      </button>

      {isOpen && (
        <div
          role="listbox"
          aria-label={ariaLabel || title || 'Pilih Opsi'}
          className={cn(
            'absolute top-full mt-2 min-w-[196px] w-max max-w-[85vw] max-h-72 overflow-y-auto rounded-[18px] bg-white border border-[#e6e2db] shadow-[0_18px_40px_-12px_rgba(26,64,52,0.28)] p-1.5 z-50 space-y-0.5',
            dropdownAlign === 'right' ? 'left-0 sm:left-auto sm:right-0' : 'left-0'
          )}
        >
          {options.map((opt) => {
            const isSelected = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={isSelected}
                onClick={() => {
                  onChange(opt.value);
                  setIsOpen(false);
                }}
                className={cn(
                  'w-full flex items-center justify-between gap-3 px-3 py-2 rounded-[12px] text-xs transition-colors cursor-pointer text-left whitespace-nowrap',
                  isSelected
                    ? 'bg-[#006041] text-white font-bold shadow-2xs'
                    : 'text-[#222126] hover:bg-[#e7f0ee] hover:text-[#006041] font-semibold'
                )}
              >
                <span>{opt.label}</span>
                <Check
                  className={cn(
                    'h-3.5 w-3.5 shrink-0',
                    isSelected ? 'text-[#d0d784] opacity-100' : 'opacity-0'
                  )}
                />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

/** Banner header standar untuk seluruh menu dashboard SPINDO bergaya Fore Botanical Foliage. */
export const MenuBanner: React.FC<MenuBannerProps> = ({
  title,
  icon: Icon,
  watermark,
  children,
  filterBar,
  filterLabel,
  filterBarClassName,
  className,
}) => {
  const { isVeloHub } = useUITheme();
  const hasFilterBar = Boolean(filterBar);

  const bannerHeader = isVeloHub ? (
    <div
      className={cn(
        'relative text-[#121726] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3',
        hasFilterBar
          ? 'z-20 px-5 py-3.5 sm:px-6 sm:py-4 rounded-t-[20px] bg-white/55 border-b border-white/80'
          : 'z-30 px-5 py-4 sm:px-6 sm:py-4 rounded-[20px] velohub-glass',
        !hasFilterBar && className
      )}
    >
      <div className="relative z-10 flex items-center gap-3.5 min-w-0">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#7B74FF] via-[#6C63FF] to-[#5B52F6] text-white shadow-[0_8px_20px_-6px_rgba(108,99,255,0.58)]">
          <Icon className="h-4.5 w-4.5" strokeWidth={2.2} />
        </div>
        <h1 className="text-base sm:text-lg font-extrabold text-[#121726] font-sans tracking-[-0.02em] truncate">
          {title}
        </h1>
      </div>

      {children && (
        <div className="ecogrid-banner-actions relative z-10 flex items-center gap-2 shrink-0 flex-wrap">
          {children}
        </div>
      )}
    </div>
  ) : (
    <div
      className={cn(
        'relative bg-gradient-to-r from-[#1a4034] via-[#006041] to-[#1e4a3c] text-white flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3',
        hasFilterBar
          ? 'z-20 px-5 py-3.5 sm:px-6 sm:py-4 rounded-t-2xl'
          : 'z-30 px-5 py-4 sm:px-6 sm:py-4.5 rounded-2xl border border-[#1a4034]/30 shadow-[0_10px_28px_-12px_rgba(0,96,65,0.45)]',
        !hasFilterBar && className
      )}
    >
      {watermark && (
        <div
          className={cn(
            'pointer-events-none absolute inset-0 overflow-hidden',
            hasFilterBar ? 'rounded-t-2xl' : 'rounded-2xl'
          )}
          aria-hidden="true"
        >
          <span
            className="select-none absolute -right-4 -bottom-5 text-[64px] font-extrabold tracking-[-0.04em] leading-none text-transparent"
            style={{ WebkitTextStroke: '1px rgba(208, 215, 132, 0.14)' }}
          >
            {watermark}
          </span>
        </div>
      )}

      <div className="relative z-10 flex items-center gap-3.5 min-w-0">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/12 border border-[#d0d784]/35 text-[#d0d784]">
          <Icon className="h-4.5 w-4.5" strokeWidth={2.2} />
        </div>
        <h1 className="text-base sm:text-lg font-extrabold text-white font-sans tracking-[-0.02em] truncate">
          {title}
        </h1>
      </div>

      {children && (
        <div className="relative z-10 flex items-center gap-2 shrink-0 flex-wrap">
          {children}
        </div>
      )}
    </div>
  );

  if (!hasFilterBar) {
    return bannerHeader;
  }

  return (
    <div
      className={cn(
        'relative z-30',
        isVeloHub
          ? 'rounded-[20px] velohub-glass'
          : 'rounded-2xl shadow-[0_0_0_1px_#e6e2db,0_10px_28px_-14px_rgba(26,64,52,0.22)]',
        className
      )}
    >
      {bannerHeader}
      <div
        className={cn(
          'relative z-10 px-5 py-2.5 sm:px-6 flex flex-wrap items-center justify-between gap-2.5',
          isVeloHub ? 'bg-white/45 rounded-b-[20px]' : 'bg-white rounded-b-2xl',
          filterBarClassName
        )}
      >
        {filterLabel ? (
          <div className="flex flex-wrap items-center gap-2.5 w-full">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.06em] text-[#787470] shrink-0 select-none">
              <SlidersHorizontal className="h-3.5 w-3.5 text-[#006041]" />
              <span>{filterLabel}</span>
            </div>
            <span className="hidden sm:block h-4 w-px bg-[#e6e2db] shrink-0" aria-hidden="true" />
            <div className="flex flex-wrap items-center justify-between gap-2 flex-1 min-w-0">
              {filterBar}
            </div>
          </div>
        ) : (
          filterBar
        )}
      </div>
    </div>
  );
};
