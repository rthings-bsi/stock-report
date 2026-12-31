'use client';

import React from 'react';
import { Sparkles, ArrowRight, Clock, Layers } from 'lucide-react';
import { MenuBanner } from './MenuBanner';
import { useUITheme } from './UIThemeContext';
import type { ComingSoonMeta, TabType } from '@/lib/sidebarMenuConfig';
import { cn } from '@/lib/utils';

interface ComingSoonViewProps {
  meta: ComingSoonMeta;
  onNavigateTab?: (tab: TabType) => void;
}

export const ComingSoonView: React.FC<ComingSoonViewProps> = ({ meta, onNavigateTab }) => {
  const { isVeloHub } = useUITheme();
  const Icon = meta.icon;

  return (
    <div className="space-y-6">
      <MenuBanner
        title={meta.label}
        icon={Icon}
        watermark="2027"
      />

      <div
        className={cn(
          'relative overflow-hidden p-8 sm:p-12 lg:p-14 flex flex-col items-center justify-center text-center min-h-[500px]',
          isVeloHub
            ? 'velohub-glass rounded-[24px]'
            : 'fore-card rounded-[24px] bg-white'
        )}
      >
        {/* Subtle Ambient Animated Glow Orbs */}
        <div
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute -top-24 -right-24 h-72 w-72 rounded-full blur-3xl opacity-45 cs-pulse-slow',
            isVeloHub ? 'bg-[#7b74ff]/35' : 'bg-[#006041]/15'
          )}
        />
        <div
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute -bottom-24 -left-24 h-72 w-72 rounded-full blur-3xl opacity-45 cs-pulse-slow',
            isVeloHub ? 'bg-[#8ad81f]/25' : 'bg-[#d0d784]/35'
          )}
          style={{ animationDelay: '1.6s' }}
        />

        {/* Animated Orbital Emblem */}
        <div className="relative mb-7 flex items-center justify-center">
          {/* Outer Dashed Orbit Ring */}
          <div
            aria-hidden="true"
            className={cn(
              'h-36 w-36 rounded-full border border-dashed cs-orbit-slow flex items-center justify-center',
              isVeloHub ? 'border-[#6c63ff]/35' : 'border-[#006041]/25'
            )}
          >
            <span
              className={cn(
                'absolute -top-1.5 h-3 w-3 rounded-full shadow-sm',
                isVeloHub ? 'bg-[#8ad81f] ring-4 ring-white' : 'bg-[#d0d784] ring-4 ring-white'
              )}
            />
            <span
              className={cn(
                'absolute -bottom-1 h-2 w-2 rounded-full',
                isVeloHub ? 'bg-[#ff6b2c]' : 'bg-[#006041]'
              )}
            />
          </div>

          {/* Inner Counter-Rotating Halo */}
          <div
            aria-hidden="true"
            className={cn(
              'absolute h-26 w-26 rounded-full border cs-orbit-reverse',
              isVeloHub ? 'border-[#6c63ff]/20 bg-[#efeeff]/50' : 'border-[#006041]/15 bg-[#e7f0ee]/55'
            )}
          />

          {/* Floating Center Emblem */}
          <div
            className={cn(
              'absolute h-18 w-18 rounded-2xl flex items-center justify-center cs-float shadow-lg',
              isVeloHub
                ? 'bg-gradient-to-br from-[#7B74FF] via-[#6C63FF] to-[#5B52F6] text-white shadow-[0_14px_30px_-8px_rgba(108,99,255,0.6)]'
                : 'bg-gradient-to-br from-[#1a4034] to-[#006041] text-[#d0d784] shadow-[0_14px_30px_-8px_rgba(0,96,65,0.5)]'
            )}
          >
            <Icon className="h-8 w-8" strokeWidth={1.9} />
          </div>
        </div>

        {/* Status Pill with Animated Shimmer */}
        <div
          className={cn(
            'inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-[11px] font-extrabold uppercase tracking-[0.14em] mb-4 border relative overflow-hidden',
            isVeloHub
              ? 'bg-[#efeeff] text-[#5b52f6] border-[#d4d0ff]'
              : 'bg-[#e7f0ee] text-[#006041] border-[#cde0d9]'
          )}
        >
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 cs-shimmer bg-gradient-to-r from-transparent via-white/60 to-transparent"
          />
          <Sparkles className="h-3.5 w-3.5 relative z-10" />
          <span className="relative z-10">Coming Soon • Roadmap 2027</span>
        </div>

        {/* Title & Category */}
        <h2
          className={cn(
            'text-2xl sm:text-3xl font-extrabold tracking-tight max-w-xl',
            isVeloHub ? 'text-[#121726]' : 'text-[#1a4034]'
          )}
        >
          {meta.label}
        </h2>

        <div
          className={cn(
            'mt-1.5 inline-flex items-center gap-1.5 text-xs font-semibold',
            isVeloHub ? 'text-[#646f8a]' : 'text-[#787470]'
          )}
        >
          <Layers className="h-3.5 w-3.5" />
          <span>{meta.section}</span>
          <span>•</span>
          <span>{meta.groupLabel}</span>
        </div>

        {/* Module Description */}
        <p
          className={cn(
            'mt-4 text-sm max-w-lg leading-relaxed',
            isVeloHub ? 'text-[#49536d]' : 'text-[#59575c]'
          )}
        >
          {meta.description}
        </p>

        {/* Optional Specific Scope Note (e.g., NCR WH OPEN/CLOSE focus) */}
        {meta.note && (
          <div
            className={cn(
              'mt-4 px-4 py-2.5 rounded-xl border text-xs font-semibold max-w-md flex items-center gap-2 text-left',
              isVeloHub
                ? 'bg-white/85 border-[#ff6b2c]/30 text-[#121726]'
                : 'bg-amber-50/80 border-amber-200 text-amber-950'
            )}
          >
            <span className="h-2 w-2 rounded-full bg-[#ff6b2c] shrink-0 animate-pulse" />
            <span>
              <strong className="font-extrabold">Catatan Ruang Lingkup:</strong> {meta.note}
            </span>
          </div>
        )}

        {/* Animated Blueprint Preview Bars */}
        <div
          aria-hidden="true"
          className={cn(
            'mt-8 w-full max-w-md rounded-2xl p-4 border space-y-2.5',
            isVeloHub
              ? 'bg-white/65 border-white/90 shadow-xs'
              : 'bg-[#faf8f5] border-[#e8e4dd]'
          )}
        >
          <div className="flex items-center justify-between text-[10.5px] font-bold uppercase tracking-wider text-[#646f8a]">
            <span className="inline-flex items-center gap-1.5">
              <Clock className="h-3 w-3 animate-spin" style={{ animationDuration: '6s' }} />
              <span>Persiapan Modul &amp; Integrasi Data</span>
            </span>
            <span className="font-tabular">In Progress</span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {[0, 1, 2].map((idx) => (
              <div
                key={idx}
                className={cn(
                  'h-2 rounded-full overflow-hidden',
                  isVeloHub ? 'bg-[#e2e6f2]' : 'bg-[#e6e2db]'
                )}
              >
                <div
                  className={cn(
                    'h-full rounded-full cs-bar-wave',
                    idx === 0
                      ? isVeloHub
                        ? 'bg-[#6c63ff]'
                        : 'bg-[#006041]'
                      : idx === 1
                      ? isVeloHub
                        ? 'bg-[#8ad81f]'
                        : 'bg-[#97a259]'
                      : isVeloHub
                      ? 'bg-[#ff6b2c]'
                      : 'bg-[#d0d784]'
                  )}
                  style={{ animationDelay: `${idx * 0.35}s` }}
                />
              </div>
            ))}
          </div>
        </div>

        {/* Quick Navigation CTA to Related Live Module */}
        {meta.relatedLiveTab && onNavigateTab && (
          <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => onNavigateTab(meta.relatedLiveTab!)}
              className="fore-pill-primary inline-flex items-center gap-2 px-5 py-2.5 text-xs cursor-pointer"
            >
              <span>{meta.relatedLiveLabel || 'Buka Modul Terkait'}</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
