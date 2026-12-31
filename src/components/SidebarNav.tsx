'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  PanelLeftClose,
  PanelLeftOpen,
  Upload,
  SlidersHorizontal,
  Users,
  Database,
  LogOut,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useUITheme } from './UIThemeContext';
import type { RolePermissions, UserSession } from '@/types/auth';
import {
  SIDEBAR_GROUPS,
  SIDEBAR_SECTIONS,
  findGroupIdForTab,
  type SidebarGroup,
  type SidebarSubItem,
  type TabType,
} from '@/lib/sidebarMenuConfig';

interface SidebarNavProps {
  mode: 'desktop-expanded' | 'desktop-compact' | 'mobile-drawer';
  activeTab: TabType;
  onSelectTab: (tab: TabType) => void;
  onToggleSidebar?: () => void;
  onCloseMobile?: () => void;
  currentUser: UserSession;
  userPermissions: RolePermissions;
  canUploadSAP: boolean;
  viewCapacitySettings: boolean;
  canManageUsers: boolean;
  viewBackupArchive: boolean;
  onOpenUpload: () => void;
  onLogout: () => void;
}

function isSubItemAllowed(
  item: SidebarSubItem,
  currentUser: UserSession,
  userPermissions: RolePermissions
): boolean {
  if (item.isComingSoon) return true;
  if (currentUser.role === 'admin') return true;
  if (!item.permKey) return true;
  if (item.permKey === 'viewProductivity' && userPermissions.viewProductivity === undefined) return true;
  if (item.permKey === 'viewWeeklyAnalytics' && userPermissions.viewWeeklyAnalytics === undefined) return true;
  return Boolean(userPermissions[item.permKey]);
}

export const SidebarNav: React.FC<SidebarNavProps> = ({
  mode,
  activeTab,
  onSelectTab,
  onToggleSidebar,
  onCloseMobile,
  currentUser,
  userPermissions,
  canUploadSAP,
  viewCapacitySettings,
  canManageUsers,
  viewBackupArchive,
  onOpenUpload,
  onLogout,
}) => {
  const { isVeloHub } = useUITheme();

  // Filter groups & children based on role permissions
  const visibleGroups = useMemo(() => {
    return SIDEBAR_GROUPS.map((group): SidebarGroup | null => {
      if (group.directTab) {
        if (!isSubItemAllowed(group.directTab, currentUser, userPermissions)) return null;
        return group;
      }
      const allowedChildren = (group.children || []).filter((child) =>
        isSubItemAllowed(child, currentUser, userPermissions)
      );
      if (allowedChildren.length === 0) return null;
      return { ...group, children: allowedChildren };
    }).filter((g): g is SidebarGroup => g !== null);
  }, [currentUser, userPermissions]);

  // Track which accordion groups are open (auto-open group containing activeTab)
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(() => {
    const initialGroup = findGroupIdForTab(activeTab);
    return initialGroup ? { [initialGroup]: true } : { grp_inventory: true };
  });

  useEffect(() => {
    const parentId = findGroupIdForTab(activeTab);
    if (parentId) {
      setOpenGroups((prev) => (prev[parentId] ? prev : { ...prev, [parentId]: true }));
    }
  }, [activeTab]);

  const toggleGroup = (groupId: string) => {
    setOpenGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  };

  const handleNavClick = (tab: TabType) => {
    onSelectTab(tab);
    onCloseMobile?.();
  };

  const getDirectBtnClass = (isActive: boolean) =>
    cn(
      'w-full flex items-center justify-between px-3 py-2.5 text-[13px] transition-all text-left cursor-pointer group',
      isVeloHub
        ? cn(
            'rounded-xl',
            isActive
              ? 'bg-gradient-to-r from-[#7B74FF] to-[#5B52F6] text-white shadow-[0_8px_20px_-6px_rgba(108,99,255,0.6)] font-bold'
              : 'bg-white/45 text-[#333b52] hover:bg-white/95 hover:text-[#121726] border border-transparent hover:border-white font-semibold'
          )
        : cn(
            'rounded-xl',
            isActive
              ? 'bg-[#006041] text-white shadow-[0_6px_18px_-6px_rgba(0,96,65,0.5)] font-bold'
              : 'text-[#3d3c42] hover:bg-[#e7f0ee] hover:text-[#006041] font-semibold'
          )
    );

  const getGroupHeaderClass = (hasActiveChild: boolean, isOpen: boolean) =>
    cn(
      'w-full flex items-center justify-between gap-2 px-3 py-2 text-[12.5px] transition-all text-left cursor-pointer group rounded-xl',
      isVeloHub
        ? hasActiveChild
          ? 'bg-[#efeeff]/90 text-[#5b52f6] font-bold border border-[#dcd9ff]/80'
          : isOpen
          ? 'bg-white/75 text-[#121726] font-bold'
          : 'text-[#333b52] hover:bg-white/80 hover:text-[#121726] font-semibold'
        : hasActiveChild
        ? 'bg-[#e7f0ee]/85 text-[#006041] font-bold'
        : isOpen
        ? 'bg-[#faf8f5] text-[#1a4034] font-bold'
        : 'text-[#3d3c42] hover:bg-[#f4f2ef] hover:text-[#006041] font-semibold'
    );

  const getSubItemClass = (isActive: boolean, isComingSoon?: boolean) =>
    cn(
      'w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-[12px] transition-all text-left cursor-pointer group',
      isVeloHub
        ? isActive
          ? 'bg-gradient-to-r from-[#7B74FF] to-[#5B52F6] text-white font-bold shadow-[0_6px_14px_-5px_rgba(108,99,255,0.58)]'
          : isComingSoon
          ? 'text-[#646f8a] hover:bg-white/80 hover:text-[#121726] font-medium'
          : 'text-[#333b52] hover:bg-white/90 hover:text-[#5b52f6] font-semibold'
        : isActive
        ? 'bg-[#006041] text-white font-bold shadow-[0_4px_12px_-4px_rgba(0,96,65,0.45)]'
        : isComingSoon
        ? 'text-[#787470] hover:bg-[#f4f2ef] hover:text-[#1a4034] font-medium'
        : 'text-[#3d3c42] hover:bg-[#e7f0ee] hover:text-[#006041] font-semibold'
    );

  const getCompactRailBtnClass = (isActive: boolean) =>
    cn(
      'h-10 w-10 flex items-center justify-center transition-all cursor-pointer shrink-0',
      isVeloHub
        ? cn(
            'rounded-xl',
            isActive
              ? 'bg-gradient-to-br from-[#7B74FF] to-[#5B52F6] text-white shadow-[0_8px_18px_-5px_rgba(108,99,255,0.62)] font-bold'
              : 'bg-white/85 text-[#49536d] border border-white/95 shadow-[0_3px_10px_-4px_rgba(38,48,88,0.12)] hover:bg-white hover:text-[#6c63ff]'
          )
        : cn(
            'h-9 w-9 rounded-full',
            isActive
              ? 'bg-[#006041] text-[#d0d784] shadow-sm font-bold'
              : 'text-[#787470] hover:bg-[#e7f0ee] hover:text-[#006041]'
          )
    );

  const hasAdminTools = canUploadSAP || canManageUsers || viewCapacitySettings || viewBackupArchive;

  // =========================================================================
  // COMPACT ICON RAIL MODE (Desktop Collapsed)
  // =========================================================================
  if (mode === 'desktop-compact') {
    return (
      <div
        className={cn(
          'p-2 flex flex-col items-center gap-2 sticky max-h-[calc(100vh-92px)] overflow-y-auto',
          isVeloHub
            ? 'top-[76px] rounded-[22px] velohub-glass'
            : 'top-[90px] rounded-[22px] border border-[#e8e4dd] bg-white shadow-[0_2px_10px_rgba(0,0,0,0.04)]'
        )}
      >
        {/* Expand Toggle */}
        {onToggleSidebar && (
          <button
            type="button"
            onClick={onToggleSidebar}
            className={getCompactRailBtnClass(false)}
            title="Perluas Sidebar (Ctrl+B)"
          >
            <PanelLeftOpen className="h-4 w-4" strokeWidth={2} />
          </button>
        )}

        {SIDEBAR_SECTIONS.map((section) => {
          const sectionGroups = visibleGroups.filter((g) => g.section === section);
          if (sectionGroups.length === 0) return null;
          return (
            <React.Fragment key={section}>
              <div className={cn('w-6 h-[1px] shrink-0', isVeloHub ? 'bg-white/80' : 'bg-[#efece6]')} />
              <div className="space-y-1.5 w-full flex flex-col items-center">
                {sectionGroups.map((group) => {
                  const Icon = group.icon;
                  const isActive = group.directTab
                    ? activeTab === group.directTab.id
                    : Boolean(group.children?.some((c) => c.id === activeTab));

                  const handleCompactClick = () => {
                    if (group.directTab) {
                      handleNavClick(group.directTab.id);
                      return;
                    }
                    const firstLive = group.children?.find((c) => !c.isComingSoon);
                    const target = firstLive ?? group.children?.[0];
                    if (target) handleNavClick(target.id);
                  };

                  return (
                    <button
                      key={group.id}
                      type="button"
                      onClick={handleCompactClick}
                      className={getCompactRailBtnClass(isActive)}
                      title={group.label}
                    >
                      <Icon className="h-4 w-4 shrink-0" strokeWidth={isActive ? 2.2 : 1.9} />
                    </button>
                  );
                })}
              </div>
            </React.Fragment>
          );
        })}

        {/* Admin Tools */}
        {hasAdminTools && (
          <>
            <div className={cn('w-6 h-[1px] shrink-0', isVeloHub ? 'bg-white/80' : 'bg-[#efece6]')} />
            <div className="space-y-1.5 w-full flex flex-col items-center">
              {canUploadSAP && (
                <button
                  type="button"
                  onClick={onOpenUpload}
                  className={getCompactRailBtnClass(false)}
                  title="Upload Raw Data SAP"
                >
                  <Upload className="h-4 w-4" strokeWidth={1.9} />
                </button>
              )}
              {viewCapacitySettings && (
                <button
                  type="button"
                  onClick={() => handleNavClick('capacity_settings')}
                  className={getCompactRailBtnClass(activeTab === 'capacity_settings')}
                  title="Master Kapasitas Gudang (Pipa & Coil)"
                >
                  <SlidersHorizontal className="h-4 w-4" strokeWidth={activeTab === 'capacity_settings' ? 2.2 : 1.9} />
                </button>
              )}
              {canManageUsers && (
                <button
                  type="button"
                  onClick={() => handleNavClick('users')}
                  className={getCompactRailBtnClass(activeTab === 'users')}
                  title="Kelola Pengguna & Roles"
                >
                  <Users className="h-4 w-4" strokeWidth={activeTab === 'users' ? 2.2 : 1.9} />
                </button>
              )}
              {viewBackupArchive && (
                <button
                  type="button"
                  onClick={() => handleNavClick('backup_archive')}
                  className={getCompactRailBtnClass(activeTab === 'backup_archive')}
                  title="Backup & Arsip Bulanan"
                >
                  <Database className="h-4 w-4" strokeWidth={activeTab === 'backup_archive' ? 2.2 : 1.9} />
                </button>
              )}
            </div>
          </>
        )}

        {/* User Avatar */}
        <div className={cn('w-6 h-[1px] mt-auto shrink-0', isVeloHub ? 'bg-white/80' : 'bg-[#efece6]')} />
        <div
          className={cn(
            'h-8 w-8 rounded-full text-white flex items-center justify-center font-extrabold text-xs shrink-0',
            isVeloHub
              ? 'bg-gradient-to-br from-[#7B74FF] to-[#5B52F6] shadow-[0_6px_14px_-4px_rgba(108,99,255,0.58)]'
              : 'bg-[#006041]'
          )}
          title={`${currentUser.name} (${currentUser.role})`}
        >
          {currentUser.name.charAt(0).toUpperCase()}
        </div>
      </div>
    );
  }

  // =========================================================================
  // EXPANDED SIDEBAR & MOBILE DRAWER (Proposed 2027 Accordion Navigation)
  // =========================================================================
  const isMobile = mode === 'mobile-drawer';

  return (
    <div
      className={cn(
        'flex flex-col',
        isMobile
          ? cn(
              'relative w-full max-w-xs flex-1 p-4 shadow-2xl overflow-y-auto space-y-3.5 animate-in slide-in-from-left duration-200 border-r',
              isVeloHub ? 'bg-[#f4f6fc] border-white/90' : 'bg-[#faf8f5] border-[#e6e2db]'
            )
          : cn(
              'p-3.5 space-y-3.5 sticky max-h-[calc(100vh-92px)] overflow-y-auto',
              isVeloHub
                ? 'top-[76px] rounded-[22px] velohub-glass'
                : 'top-[90px] rounded-[22px] border border-[#e8e4dd] bg-white shadow-[0_2px_10px_rgba(0,0,0,0.04)]'
            )
      )}
    >
      {/* Header */}
      {isMobile ? (
        <div
          className={cn(
            'flex items-center justify-between border-b pb-3 shrink-0',
            isVeloHub ? 'border-[#dfe4f0]' : 'border-[#e6e2db]'
          )}
        >
          <div className="flex items-center gap-2.5">
            <div
              className={cn(
                'flex h-9 items-center justify-center rounded-xl bg-white px-2 py-1 border shrink-0',
                isVeloHub ? 'border-[#dfe4f0]' : 'border-[#e6e2db]'
              )}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/spindo-logo.png" alt="SPINDO Logo" className="h-6 w-auto object-contain" />
            </div>
            <span
              className={cn(
                'text-xs font-extrabold tracking-[0.12em] uppercase',
                isVeloHub ? 'text-[#121726]' : 'text-[#006041]'
              )}
            >
              Menu Sistem
            </span>
          </div>
          <button
            type="button"
            onClick={onCloseMobile}
            className={cn(
              'h-8 w-8 rounded-full flex items-center justify-center transition-colors cursor-pointer',
              isVeloHub
                ? 'text-[#646f8a] hover:text-[#6c63ff] hover:bg-[#efeeff]'
                : 'text-[#787470] hover:text-[#006041] hover:bg-[#e7f0ee]'
            )}
            title="Tutup Menu"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : (
        <div
          className={cn(
            'flex items-center justify-between px-2 pb-2.5 border-b shrink-0',
            isVeloHub ? 'border-white/80' : 'border-[#efece6]'
          )}
        >
          <span
            className={cn(
              'text-[10.5px] font-extrabold uppercase tracking-[0.18em]',
              isVeloHub ? 'text-[#646f8a]' : 'text-[#1e4a3c]'
            )}
          >
            Menu Navigasi
          </span>
          {onToggleSidebar && (
            <button
              type="button"
              onClick={onToggleSidebar}
              className={cn(
                'p-1.5 transition-colors cursor-pointer',
                isVeloHub
                  ? 'rounded-lg text-[#646f8a] hover:text-[#6c63ff] hover:bg-white'
                  : 'rounded-full text-[#787470] hover:text-[#006041] hover:bg-[#e7f0ee]'
              )}
              title="Kecilkan Sidebar (Ctrl+B)"
            >
              <PanelLeftClose className="h-4 w-4" strokeWidth={2} />
            </button>
          )}
        </div>
      )}

      {/* Proposed 2027 4-Section Accordion Navigation */}
      <div className="space-y-3.5">
        {SIDEBAR_SECTIONS.map((section, sectionIdx) => {
          const sectionGroups = visibleGroups.filter((g) => g.section === section);
          if (sectionGroups.length === 0) return null;

          return (
            <div
              key={section}
              className={cn(
                'space-y-1.5',
                sectionIdx > 0 && cn('pt-3 border-t', isVeloHub ? 'border-white/75' : 'border-[#efece6]')
              )}
            >
              <div
                className={cn(
                  'px-2.5 text-[10px] font-bold uppercase tracking-[0.15em]',
                  isVeloHub ? 'text-[#949eb8]' : 'text-[#7f8a45]'
                )}
              >
                {section}
              </div>

              <nav className="space-y-1">
                {sectionGroups.map((group) => {
                  const Icon = group.icon;

                  // Direct navigation item (e.g., Executive Dashboard)
                  if (group.directTab) {
                    const isActive = activeTab === group.directTab.id;
                    return (
                      <button
                        key={group.id}
                        id={`sidebar-${group.directTab.id}`}
                        type="button"
                        onClick={() => handleNavClick(group.directTab!.id)}
                        className={getDirectBtnClass(isActive)}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Icon
                            className={cn(
                              'h-4 w-4 shrink-0 transition-colors',
                              isActive
                                ? isVeloHub
                                  ? 'text-white'
                                  : 'text-[#d0d784]'
                                : isVeloHub
                                ? 'text-[#646f8a] group-hover:text-[#6c63ff]'
                                : 'text-[#787470] group-hover:text-[#006041]'
                            )}
                            strokeWidth={isActive ? 2.2 : 1.9}
                          />
                          <span className="truncate leading-normal">{group.label}</span>
                        </div>
                        {group.directTab.isComingSoon && (
                          <span
                            className={cn(
                              'text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-full shrink-0',
                              isActive
                                ? 'bg-white/20 text-white'
                                : isVeloHub
                                ? 'bg-[#efeeff] text-[#6c63ff]'
                                : 'bg-[#f4f2ef] text-[#787470]'
                            )}
                          >
                            Soon
                          </span>
                        )}
                      </button>
                    );
                  }

                  // Accordion Parent + Children Submenu
                  const children = group.children || [];
                  const hasActiveChild = children.some((c) => c.id === activeTab);
                  const isOpen = Boolean(openGroups[group.id]);

                  return (
                    <div key={group.id} className="space-y-1">
                      <button
                        type="button"
                        onClick={() => toggleGroup(group.id)}
                        aria-expanded={isOpen}
                        className={getGroupHeaderClass(hasActiveChild, isOpen)}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Icon
                            className={cn(
                              'h-4 w-4 shrink-0 transition-colors',
                              hasActiveChild
                                ? isVeloHub
                                  ? 'text-[#6c63ff]'
                                  : 'text-[#006041]'
                                : isVeloHub
                                ? 'text-[#646f8a] group-hover:text-[#6c63ff]'
                                : 'text-[#8c8882] group-hover:text-[#006041]'
                            )}
                            strokeWidth={hasActiveChild ? 2.2 : 1.9}
                          />
                          <span className="truncate leading-normal">{group.label}</span>
                        </div>
                        <ChevronDown
                          className={cn(
                            'h-3.5 w-3.5 shrink-0 transition-transform duration-200',
                            isOpen && 'rotate-180',
                            hasActiveChild
                              ? isVeloHub
                                ? 'text-[#6c63ff]'
                                : 'text-[#006041]'
                              : isVeloHub
                              ? 'text-[#949eb8]'
                              : 'text-[#9d9992]'
                          )}
                          strokeWidth={2}
                        />
                      </button>

                      {isOpen && (
                        <div
                          className={cn(
                            'ml-4 pl-2.5 border-l space-y-0.5 py-0.5',
                            isVeloHub ? 'border-[#d4d0ff]/80' : 'border-[#e6e2db]'
                          )}
                        >
                          {children.map((child) => {
                            const isChildActive = activeTab === child.id;
                            return (
                              <button
                                key={child.id}
                                id={`sidebar-${child.id}`}
                                type="button"
                                onClick={() => handleNavClick(child.id)}
                                className={getSubItemClass(isChildActive, child.isComingSoon)}
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <span
                                    className={cn(
                                      'h-1.5 w-1.5 rounded-full shrink-0 transition-colors',
                                      isChildActive
                                        ? isVeloHub
                                          ? 'bg-[#bef264]'
                                          : 'bg-[#d0d784]'
                                        : child.isComingSoon
                                        ? isVeloHub
                                          ? 'bg-[#cbd2e4]'
                                          : 'bg-[#c4bfb6]'
                                        : isVeloHub
                                        ? 'bg-[#6c63ff]'
                                        : 'bg-[#006041]'
                                    )}
                                  />
                                  <span className="truncate leading-snug">{child.label}</span>
                                </div>
                                {child.isComingSoon && (
                                  <span
                                    className={cn(
                                      'text-[8.5px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-full shrink-0',
                                      isChildActive
                                        ? 'bg-white/20 text-white'
                                        : isVeloHub
                                        ? 'bg-white/80 text-[#949eb8]'
                                        : 'bg-[#f4f2ef] text-[#9d9992]'
                                    )}
                                  >
                                    Soon
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </nav>
            </div>
          );
        })}

        {/* Admin Tools: Pengaturan & Data */}
        {hasAdminTools && (
          <div className={cn('pt-3 border-t space-y-1.5', isVeloHub ? 'border-white/75' : 'border-[#efece6]')}>
            <div
              className={cn(
                'px-2.5 text-[10px] font-bold uppercase tracking-[0.15em]',
                isVeloHub ? 'text-[#949eb8]' : 'text-[#7f8a45]'
              )}
            >
              Pengaturan &amp; Data
            </div>
            <div className="space-y-1">
              {canUploadSAP && (
                <button
                  type="button"
                  onClick={() => {
                    onOpenUpload();
                    onCloseMobile?.();
                  }}
                  className={getDirectBtnClass(false)}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Upload
                      className={cn('h-4 w-4 shrink-0', isVeloHub ? 'text-[#6c63ff]' : 'text-[#006041]')}
                      strokeWidth={1.9}
                    />
                    <span className="truncate leading-normal">Upload Raw Data SAP</span>
                  </div>
                </button>
              )}

              {viewCapacitySettings && (
                <button
                  type="button"
                  id="sidebar-capacity-settings"
                  onClick={() => handleNavClick('capacity_settings')}
                  className={getDirectBtnClass(activeTab === 'capacity_settings')}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <SlidersHorizontal
                      className={cn(
                        'h-4 w-4 shrink-0',
                        activeTab === 'capacity_settings'
                          ? isVeloHub
                            ? 'text-white'
                            : 'text-[#d0d784]'
                          : isVeloHub
                          ? 'text-[#646f8a]'
                          : 'text-[#787470]'
                      )}
                      strokeWidth={activeTab === 'capacity_settings' ? 2.2 : 1.9}
                    />
                    <span className="truncate leading-normal">Master Kapasitas</span>
                  </div>
                </button>
              )}

              {canManageUsers && (
                <button
                  type="button"
                  id="sidebar-users"
                  onClick={() => handleNavClick('users')}
                  className={getDirectBtnClass(activeTab === 'users')}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Users
                      className={cn(
                        'h-4 w-4 shrink-0',
                        activeTab === 'users'
                          ? isVeloHub
                            ? 'text-white'
                            : 'text-[#d0d784]'
                          : isVeloHub
                          ? 'text-[#646f8a]'
                          : 'text-[#787470]'
                      )}
                      strokeWidth={activeTab === 'users' ? 2.2 : 1.9}
                    />
                    <span className="truncate leading-normal">Kelola Pengguna</span>
                  </div>
                </button>
              )}

              {viewBackupArchive && (
                <button
                  type="button"
                  id="sidebar-backup-archive"
                  onClick={() => handleNavClick('backup_archive')}
                  className={getDirectBtnClass(activeTab === 'backup_archive')}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Database
                      className={cn(
                        'h-4 w-4 shrink-0',
                        activeTab === 'backup_archive'
                          ? isVeloHub
                            ? 'text-white'
                            : 'text-[#d0d784]'
                          : isVeloHub
                          ? 'text-[#646f8a]'
                          : 'text-[#787470]'
                      )}
                      strokeWidth={activeTab === 'backup_archive' ? 2.2 : 1.9}
                    />
                    <span className="truncate leading-normal">Backup &amp; Arsip Data</span>
                  </div>
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* User Profile Snippet in Sidebar Footer */}
      <div className={cn('pt-3 border-t mt-auto shrink-0', isVeloHub ? 'border-white/80' : 'border-[#efece6]')}>
        <div
          className={cn(
            'p-2.5 rounded-2xl flex items-center justify-between gap-2.5 transition-all',
            isVeloHub
              ? 'bg-gradient-to-br from-[#7B74FF] via-[#6C63FF] to-[#5B52F6] text-white shadow-[0_12px_26px_-8px_rgba(108,99,255,0.58)]'
              : 'bg-[#f4f2ef] border border-[#e6e2db] hover:border-[#006041]/30'
          )}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={cn(
                'h-8 w-8 flex items-center justify-center font-extrabold text-xs shrink-0',
                isVeloHub
                  ? 'rounded-xl bg-white/20 text-white backdrop-blur-xs border border-white/30'
                  : 'rounded-full bg-[#006041] text-white'
              )}
            >
              {currentUser.name.charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0">
              <div className={cn('font-bold text-xs truncate leading-snug', isVeloHub ? 'text-white' : 'text-[#1a4034]')}>
                {currentUser.name}
              </div>
              <div className={cn('text-[11px] truncate leading-snug', isVeloHub ? 'text-white/80' : 'text-[#787470]')}>
                {currentUser.role === 'admin' ? 'Administrator' : 'Staff Operasional'}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onLogout}
            className={cn(
              'p-1.5 rounded-full transition-colors cursor-pointer shrink-0',
              isVeloHub
                ? 'hover:bg-white/20 text-white/85 hover:text-white'
                : 'hover:bg-rose-50 text-[#9d9992] hover:text-rose-600'
            )}
            title="Keluar / Ganti Akun"
          >
            <LogOut className="h-4 w-4" strokeWidth={2} />
          </button>
        </div>
      </div>
    </div>
  );
};
