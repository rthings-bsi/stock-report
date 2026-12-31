import {
  LayoutGrid,
  Boxes,
  ClipboardCheck,
  ShieldCheck,
  Package,
  BarChart3,
  ShieldAlert,
  TrendingDown,
  ListChecks,
  type LucideIcon,
} from 'lucide-react';
import type { RolePermissions } from '@/types/auth';

export const LIVE_TABS = [
  'inv_stock_overview',
  'op_otd',
  'op_retrieval_time',
  'op_manpower_overtime',
  'capacity',
  'fastslow',
  'coilstrip',
  'nc',
  'nc_progress',
  'sto',
  'audit_sloc',
  'productivity',
  'weekly_analytics',
  'loo',
  'unfifo',
  'packaging',
  'incoming_pkg',
  'pkg_master',
  'capacity_settings',
  'users',
  'backup_archive',
] as const;

export const COMING_SOON_TABS = [
  // Management
  'executive_dashboard',
  // Stock Accuracy
  'acc_summary',
  // Quality Management
  'qm_storage_defect',
  'qm_defect_karat',
  'qm_defect_aging',
  'qm_defect_warehouse',
  'qm_ncr_monitoring',
  'qm_downgrade_reject',
  'qm_customer_return',
  'qm_customer_complaint',
  // Packaging Management
  'pkg_overview',
  'pkg_repair',
  // Operational Performance
  'op_inbound_outbound',
  'op_supply_wip',
  'op_delivery_achievement',
  'op_loading_cycle',
  'op_dock_utilization',
  'op_hectic_time',
  'op_idle_time',
  'op_skill_matrix',
  // Safety & Equipment
  'se_accident',
  'se_near_miss',
  'se_unsafe_action',
  'se_breakdown_downtime',
  'se_preventive_maint',
  // Cost Reduction
  'cr_achievement',
  'cr_copq',
  'cr_estimated_saving',
  'cr_realized_saving',
  // Activity & Problem
  'ap_activity_plan',
  'ap_outstanding_problem',
  'ap_corrective_action',
  'ap_recurring_problem',
  'ap_kaizen_pdca',
  'ap_effectiveness',
] as const;

export const VALID_TABS = [...LIVE_TABS, ...COMING_SOON_TABS] as const;
export type TabType = (typeof VALID_TABS)[number];
export type ComingSoonTabId = (typeof COMING_SOON_TABS)[number];

export interface SidebarSubItem {
  id: TabType;
  label: string;
  isComingSoon?: boolean;
  permKey?: keyof RolePermissions;
  description?: string;
  note?: string;
  /** Optional quick link to an existing live module while this one is in development */
  relatedLiveTab?: TabType;
  relatedLiveLabel?: string;
}

export interface SidebarGroup {
  id: string;
  label: string;
  icon: LucideIcon;
  section: 'MANAGEMENT' | 'MONITORING GUDANG' | 'OPERASIONAL' | 'IMPROVEMENT';
  /** If set, clicking this group navigates directly without accordion children */
  directTab?: SidebarSubItem;
  children?: SidebarSubItem[];
}

export const SIDEBAR_SECTIONS: Array<SidebarGroup['section']> = [
  'MANAGEMENT',
  'MONITORING GUDANG',
  'OPERASIONAL',
  'IMPROVEMENT',
];

export const SIDEBAR_GROUPS: SidebarGroup[] = [
  // =========================================================================
  // 1. MANAGEMENT
  // =========================================================================
  {
    id: 'grp_executive',
    label: 'Executive Dashboard',
    icon: LayoutGrid,
    section: 'MANAGEMENT',
    directTab: {
      id: 'executive_dashboard',
      label: 'Executive Dashboard',
      isComingSoon: true,
      description: 'Ringkasan eksekutif terpadu lintas modul Inventory, Accuracy, Quality, Packaging, Operasional, Safety, dan Improvement.',
      relatedLiveTab: 'weekly_analytics',
      relatedLiveLabel: 'Buka Analisis Mingguan',
    },
  },

  // =========================================================================
  // 2. MONITORING GUDANG
  // =========================================================================
  {
    id: 'grp_inventory',
    label: 'Inventory Management',
    icon: Boxes,
    section: 'MONITORING GUDANG',
    children: [
      {
        id: 'inv_stock_overview',
        label: 'Stock Overview',
        permKey: 'viewCapacity',
      },
      {
        id: 'capacity',
        label: 'Stock vs Capacity',
        permKey: 'viewCapacity',
      },
      {
        id: 'fastslow',
        label: 'Fast & Slow Moving',
        permKey: 'viewFastSlow',
      },
      {
        id: 'unfifo',
        label: 'FIFO & UNFIFO',
        permKey: 'viewUnfifo',
      },
      {
        id: 'loo',
        label: 'Stock vs LOO',
        permKey: 'viewLoo',
      },
      {
        id: 'coilstrip',
        label: 'Coil & Strip',
        permKey: 'viewCoilStrip',
      },
    ],
  },
  {
    id: 'grp_accuracy',
    label: 'Stock Accuracy',
    icon: ClipboardCheck,
    section: 'MONITORING GUDANG',
    children: [
      {
        id: 'acc_summary',
        label: 'Stock Accuracy Summary',
        isComingSoon: true,
        description: 'Ringkasan tren akurasi gabungan antara Stock Opname (STO) dan Audit SLoc Harian per gudang & periode.',
        relatedLiveTab: 'sto',
        relatedLiveLabel: 'Buka Stock Opname (STO)',
      },
      {
        id: 'sto',
        label: 'Stock Opname (STO)',
        permKey: 'viewSTO',
      },
      {
        id: 'audit_sloc',
        label: 'Audit SLoc Harian',
        permKey: 'viewAuditSLoc',
      },
    ],
  },
  {
    id: 'grp_quality',
    label: 'Quality Management',
    icon: ShieldCheck,
    section: 'MONITORING GUDANG',
    children: [
      {
        id: 'qm_storage_defect',
        label: 'Storage Defect',
        isComingSoon: true,
        description: 'Monitoring cacat material yang timbul akibat penyimpanan di area gudang.',
        relatedLiveTab: 'nc',
        relatedLiveLabel: 'Buka Stock NC',
      },
      {
        id: 'qm_defect_karat',
        label: 'Defect Karat',
        isComingSoon: true,
        description: 'Pelacakan khusus temuan karat per gudang, batch, dan durasi simpan.',
        relatedLiveTab: 'nc',
        relatedLiveLabel: 'Buka Stock NC',
      },
      {
        id: 'qm_defect_aging',
        label: 'Defect by Aging',
        isComingSoon: true,
        description: 'Analisa korelasi usia simpan material terhadap tingkat defect gudang.',
        relatedLiveTab: 'nc',
        relatedLiveLabel: 'Buka Stock NC',
      },
      {
        id: 'qm_defect_warehouse',
        label: 'Defect by Warehouse',
        isComingSoon: true,
        description: 'Pemetaan distribusi temuan defect pada masing-masing area gudang.',
        relatedLiveTab: 'nc',
        relatedLiveLabel: 'Buka Stock NC',
      },
      {
        id: 'nc',
        label: 'Stock NC',
        permKey: 'viewNC',
      },
      {
        id: 'qm_ncr_monitoring',
        label: 'NCR Monitoring',
        isComingSoon: true,
        description: 'Pemantauan dokumen Non-Conformance Report (NCR) khusus area Warehouse.',
        note: 'Fokus ke NCR WH saja terkait yang masih OPEN atau sudah CLOSE.',
        relatedLiveTab: 'nc_progress',
        relatedLiveLabel: 'Buka Progress Repair & Sortir',
      },
      {
        id: 'nc_progress',
        label: 'Progress Repair & Sortir',
        permKey: 'viewProgressNC',
      },
      {
        id: 'qm_downgrade_reject',
        label: 'Downgrade & Reject',
        isComingSoon: true,
        description: 'Rekapitulasi material downgrade dan reject hasil proses repair & sortir.',
        relatedLiveTab: 'nc_progress',
        relatedLiveLabel: 'Buka Progress Repair & Sortir',
      },
      {
        id: 'qm_customer_return',
        label: 'Customer Return',
        isComingSoon: true,
        description: 'Monitoring pengembalian barang dari customer beserta akar masalah & tindak lanjut.',
        relatedLiveTab: 'nc',
        relatedLiveLabel: 'Buka Stock NC',
      },
      {
        id: 'qm_customer_complaint',
        label: 'Customer Complaint',
        isComingSoon: true,
        description: 'Log keluhan kualitas dan pengiriman dari customer beserta status penyelesaiannya.',
        relatedLiveTab: 'nc',
        relatedLiveLabel: 'Buka Stock NC',
      },
    ],
  },
  {
    id: 'grp_packaging',
    label: 'Packaging Management',
    icon: Package,
    section: 'MONITORING GUDANG',
    children: [
      {
        id: 'pkg_overview',
        label: 'Packaging Overview',
        isComingSoon: true,
        description: 'Ringkasan status ketersediaan, kerusakan, dan sirkulasi packaging RTP di seluruh gudang.',
        relatedLiveTab: 'incoming_pkg',
        relatedLiveLabel: 'Buka Audit Harian Packaging',
      },
      {
        id: 'incoming_pkg',
        label: 'Audit Harian Packaging',
        permKey: 'viewIncomingPkg',
      },
      {
        id: 'packaging',
        label: 'Data Packaging Rusak',
        permKey: 'viewDamagedPkg',
      },
      {
        id: 'pkg_repair',
        label: 'Packaging Repair',
        isComingSoon: true,
        description: 'Monitoring antrian, progres perbaikan, dan hasil repair unit packaging/box RTP.',
        relatedLiveTab: 'packaging',
        relatedLiveLabel: 'Buka Data Packaging Rusak',
      },
      {
        id: 'pkg_master',
        label: 'Packaging Availability',
        permKey: 'viewIncomingPkg',
      },
    ],
  },

  // =========================================================================
  // 3. OPERASIONAL
  // =========================================================================
  {
    id: 'grp_operational',
    label: 'Operational Performance',
    icon: BarChart3,
    section: 'OPERASIONAL',
    children: [
      {
        id: 'op_inbound_outbound',
        label: 'Inbound & Outbound',
        isComingSoon: true,
        description: 'Pemantauan arus penerimaan (inbound) dan pengiriman (outbound) material harian.',
        relatedLiveTab: 'productivity',
        relatedLiveLabel: 'Buka Productivity',
      },
      {
        id: 'op_supply_wip',
        label: 'Supply WIP',
        isComingSoon: true,
        description: 'Monitoring suplai material Work-In-Process antar lini produksi dan gudang.',
        relatedLiveTab: 'productivity',
        relatedLiveLabel: 'Buka Productivity',
      },
      {
        id: 'op_delivery_achievement',
        label: 'Delivery Achievement',
        isComingSoon: true,
        description: 'Capaian realisasi pengiriman dibandingkan target jadwal harian & bulanan.',
        relatedLiveTab: 'loo',
        relatedLiveLabel: 'Buka Stock vs LOO',
      },
      {
        id: 'op_otd',
        label: 'On-Time Delivery',
        permKey: 'viewLoo',
      },
      {
        id: 'op_retrieval_time',
        label: 'Retrieval Time',
        permKey: 'viewLoo',
      },
      {
        id: 'op_loading_cycle',
        label: 'Loading Cycle Time',
        isComingSoon: true,
        description: 'Monitoring waktu siklus muat truk mulai dari antre, muat, hingga selesai.',
        relatedLiveTab: 'productivity',
        relatedLiveLabel: 'Buka Productivity',
      },
      {
        id: 'op_dock_utilization',
        label: 'Loading Dock Utilization',
        isComingSoon: true,
        description: 'Tingkat utilisasi tiap bay loading dock terhadap kapasitas operasional harian.',
        relatedLiveTab: 'productivity',
        relatedLiveLabel: 'Buka Productivity',
      },
      {
        id: 'op_hectic_time',
        label: 'Hectic Time',
        isComingSoon: true,
        description: 'Identifikasi jam sibuk (peak hours) aktivitas bongkar-muat untuk optimalisasi shift.',
        relatedLiveTab: 'productivity',
        relatedLiveLabel: 'Buka Productivity',
      },
      {
        id: 'op_idle_time',
        label: 'Idle Time',
        isComingSoon: true,
        description: 'Monitoring jam menganggur alat & tenaga kerja untuk efisiensi alokasi operasional.',
        relatedLiveTab: 'productivity',
        relatedLiveLabel: 'Buka Productivity',
      },
      {
        id: 'productivity',
        label: 'Productivity',
        permKey: 'viewProductivity',
      },
      {
        id: 'op_manpower_overtime',
        label: 'Manpower & Overtime',
        permKey: 'viewProductivity',
      },
      {
        id: 'op_skill_matrix',
        label: 'Skill Matrix',
        isComingSoon: true,
        description: 'Pemetaan kompetensi operator forklift, crane, SAP, dan sertifikasi tim gudang.',
        relatedLiveTab: 'productivity',
        relatedLiveLabel: 'Buka Productivity',
      },
    ],
  },
  {
    id: 'grp_safety',
    label: 'Safety & Equipment',
    icon: ShieldAlert,
    section: 'OPERASIONAL',
    children: [
      {
        id: 'se_accident',
        label: 'Accident',
        isComingSoon: true,
        description: 'Pelaporan insiden kecelakaan kerja, investigasi akar masalah, dan zero-accident tracker.',
      },
      {
        id: 'se_near_miss',
        label: 'Near Miss',
        isComingSoon: true,
        description: 'Pencatatan kejadian hampir celaka (near miss) beserta tindakan pencegahan dini.',
      },
      {
        id: 'se_unsafe_action',
        label: 'Unsafe Action & Condition',
        isComingSoon: true,
        description: 'Monitoring temuan perilaku dan kondisi tidak aman (KTA/TTA) di seluruh area gudang.',
      },
      {
        id: 'se_breakdown_downtime',
        label: 'Breakdown & Downtime',
        isComingSoon: true,
        description: 'Log kerusakan dan durasi downtime forklift, overhead crane, serta peralatan gudang.',
      },
      {
        id: 'se_preventive_maint',
        label: 'Preventive Maintenance',
        isComingSoon: true,
        description: 'Jadwal dan kepatuhan perawatan berkala peralatan material handling gudang.',
      },
    ],
  },

  // =========================================================================
  // 4. IMPROVEMENT
  // =========================================================================
  {
    id: 'grp_cost',
    label: 'Cost Reduction',
    icon: TrendingDown,
    section: 'IMPROVEMENT',
    children: [
      {
        id: 'cr_achievement',
        label: 'Cost Reduction Achievement',
        isComingSoon: true,
        description: 'Pencapaian program efisiensi biaya operasional gudang terhadap target tahunan.',
      },
      {
        id: 'cr_copq',
        label: 'Cost of Poor Quality',
        isComingSoon: true,
        description: 'Kalkulasi biaya akibat defect, rework/repair, downgrade, dan klaim kualitas.',
      },
      {
        id: 'cr_estimated_saving',
        label: 'Estimated Saving',
        isComingSoon: true,
        description: 'Proyeksi potensi penghematan biaya dari inisiatif perbaikan yang sedang berjalan.',
      },
      {
        id: 'cr_realized_saving',
        label: 'Realized Saving',
        isComingSoon: true,
        description: 'Realisasi penghematan biaya aktual yang telah terverifikasi secara berkala.',
      },
    ],
  },
  {
    id: 'grp_activity',
    label: 'Activity & Problem',
    icon: ListChecks,
    section: 'IMPROVEMENT',
    children: [
      {
        id: 'ap_activity_plan',
        label: 'Activity Plan',
        isComingSoon: true,
        description: 'Rencana kerja perbaikan gudang, PIC, jadwal target, dan progres eksekusi.',
      },
      {
        id: 'ap_outstanding_problem',
        label: 'Outstanding Problem',
        isComingSoon: true,
        description: 'Daftar masalah operasional terbuka yang memerlukan eskalasi & tindak lanjut.',
      },
      {
        id: 'ap_corrective_action',
        label: 'Corrective Action',
        isComingSoon: true,
        description: 'Pelacakan status implementasi tindakan korektif (CAPA) per temuan masalah.',
      },
      {
        id: 'ap_recurring_problem',
        label: 'Recurring Problem',
        isComingSoon: true,
        description: 'Identifikasi masalah berulang untuk eliminasi akar penyebab secara permanen.',
      },
      {
        id: 'ap_kaizen_pdca',
        label: 'Kaizen & PDCA',
        isComingSoon: true,
        description: 'Dokumentasi inisiatif perbaikan berkelanjutan (Kaizen) berbasis siklus Plan-Do-Check-Act.',
      },
      {
        id: 'ap_effectiveness',
        label: 'Effectiveness Verification',
        isComingSoon: true,
        description: 'Verifikasi efektivitas hasil perbaikan setelah implementasi di lapangan.',
      },
    ],
  },
];

export interface ComingSoonMeta {
  id: TabType;
  label: string;
  groupLabel: string;
  section: SidebarGroup['section'];
  icon: LucideIcon;
  description: string;
  note?: string;
  relatedLiveTab?: TabType;
  relatedLiveLabel?: string;
}

/** Lookup metadata for any Coming Soon tab ID */
export function getComingSoonMeta(tabId: TabType): ComingSoonMeta | null {
  for (const group of SIDEBAR_GROUPS) {
    if (group.directTab && group.directTab.id === tabId && group.directTab.isComingSoon) {
      return {
        id: group.directTab.id,
        label: group.directTab.label,
        groupLabel: group.section,
        section: group.section,
        icon: group.icon,
        description:
          group.directTab.description ||
          'Modul ini sedang dalam tahap perancangan untuk roadmap SPINDO Warehouse 2027.',
        note: group.directTab.note,
        relatedLiveTab: group.directTab.relatedLiveTab,
        relatedLiveLabel: group.directTab.relatedLiveLabel,
      };
    }
    if (group.children) {
      const found = group.children.find((c) => c.id === tabId && c.isComingSoon);
      if (found) {
        return {
          id: found.id,
          label: found.label,
          groupLabel: group.label,
          section: group.section,
          icon: group.icon,
          description:
            found.description ||
            `Modul ${found.label} sedang disiapkan dalam roadmap ${group.label} 2027.`,
          note: found.note,
          relatedLiveTab: found.relatedLiveTab,
          relatedLiveLabel: found.relatedLiveLabel,
        };
      }
    }
  }
  return null;
}

/** Find parent sidebar group ID for a given active tab */
export function findGroupIdForTab(tabId: TabType): string | null {
  for (const group of SIDEBAR_GROUPS) {
    if (group.directTab?.id === tabId) return group.id;
    if (group.children?.some((c) => c.id === tabId)) return group.id;
  }
  return null;
}
