export type UserRole = string;

export interface RolePermissions {
  // Views / Tabs Access
  viewCapacity: boolean;       // Stock Pipa vs Kapasitas
  viewFastSlow: boolean;       // Fast vs Slow Moving
  viewCoilStrip: boolean;      // Coil & Strip
  viewNC: boolean;             // Stock NC
  viewUnfifo: boolean;         // UNFIFO
  viewLoo: boolean;            // Stock Pipa vs LOO
  viewDamagedPkg: boolean;     // Data Packaging Rusak
  viewIncomingPkg: boolean;    // Input & Kelola Incoming Packaging (RTP)
  viewProgressNC?: boolean;    // Progres NC & Repair (MVT 309, 261 REP, 101 OK)
  viewCapacitySettings?: boolean; // Master Kapasitas Gudang (Pipa & Coil)
  viewSTO?: boolean;           // Stock Opname (STO) & Rekonsiliasi Actual-SAP
  viewAuditSLoc?: boolean;     // Audit SLoc Rekonsiliasi 14 Kolom SAP
  viewProductivity?: boolean;  // Produktivitas Tenaga Kerja Gudang (SAP MB51)
  viewWeeklyAnalytics?: boolean;// Analisis Mingguan & Evaluasi Lintas Menu
  viewUserManagement: boolean; // Kelola Pengguna & Roles
  viewBackupArchive?: boolean; // Backup & Arsip Bulanan (Lihat & Download Backup)

  // Upload Raw Data Permissions (Pecahan Upload Data Raw SAP & Packaging)
  canUploadSAP?: boolean;         // Master flag / fallback compatibility
  canUploadPipe: boolean;        // Upload Raw Stock Pipa (zppshstock)
  canUploadCoil: boolean;        // Upload Raw Stock Coil & Strip (Bahan Baku)
  canUploadLoo: boolean;         // Upload Raw Data LOO (Delivery Order)
  canUploadDamagedPkg: boolean;  // Upload Raw Packaging Rusak (RTP NG)
  canUploadIncomingPkg: boolean; // Upload Raw Mutasi & Incoming Packaging (RTP)
  canUploadProgressNC?: boolean;// Upload Raw Transaksi Progres NC (MVT 309/261/101)
  canUploadSTO?: boolean;        // Upload Raw Stock Opname SAP (STO)
  canUploadAuditSLoc?: boolean;  // Upload Raw Audit SLoc SAP Report (14 Kolom)
  canUploadProductivity?: boolean; // Upload Raw SAP MB51 Produktivitas Gudang

  // Action & Operational Permissions
  canEditIncomingPkg: boolean; // Tambah/Edit/Hapus Data RTP
  canEditDamagedPkg: boolean;  // Edit Status Repack Packaging Rusak
  canEditProgressNC?: boolean; // Tambah/Edit/Hapus Data Transaksi Progres NC
  canEditSTO?: boolean;        // Edit / Rekonsiliasi Manual Data STO
  canEditAuditSLoc?: boolean;  // Edit / Rekonsiliasi Manual Data Audit SLoc
  canExportExcel: boolean;     // Download spreadsheet Excel
  canCustomizeLayout: boolean; // Ubah tata letak/sembunyikan card
  canManageCapacity?: boolean; // Atur & simpan limit kapasitas gudang
  canManageUsers: boolean;     // Tambah/Edit/Hapus User & Role
  canManageBackup?: boolean;   // Restore & Hapus Data Bulanan (Backup & Arsip)
  canSaveSnapshot: boolean;    // Simpan snapshot ke database
};
export interface CustomRole {
  id?: number;
  key: string;         // 'admin' | 'staff' | 'supervisor' | etc.
  name: string;        // 'Administrator', 'Staff Operasional', etc.
  description: string; // Deskripsi hak akses peran
  isSystem?: boolean;  // true for admin & staff to prevent deletion of master roles
  color?: string;      // Badge color identifier (emerald, sky, amber, purple, etc.)
  permissions: RolePermissions;
  created_at?: string;
  updated_at?: string;
}

export interface UserSession {
  username: string;
  name: string;
  role: UserRole;
  department: string;
  unit: string;
  permissions?: RolePermissions;
}

export interface StoredAccount {
  id?: number;
  username: string;
  password?: string;
  name: string;
  role: UserRole;
  department: string;
  unit: string;
  created_at?: string;
  updated_at?: string;
}

export const DEFAULT_ADMIN_PERMISSIONS: RolePermissions = {
  viewCapacity: true,
  viewFastSlow: true,
  viewCoilStrip: true,
  viewNC: true,
  viewUnfifo: true,
  viewLoo: true,
  viewDamagedPkg: true,
  viewIncomingPkg: true,
  viewProgressNC: true,
  viewCapacitySettings: true,
  viewSTO: true,
  viewAuditSLoc: true,
  viewProductivity: true,
  viewWeeklyAnalytics: true,
  viewUserManagement: true,
  viewBackupArchive: true,
  canUploadSAP: true,
  canUploadPipe: true,
  canUploadCoil: true,
  canUploadLoo: true,
  canUploadDamagedPkg: true,
  canUploadIncomingPkg: true,
  canUploadProgressNC: true,
  canUploadSTO: true,
  canUploadAuditSLoc: true,
  canUploadProductivity: true,
  canEditIncomingPkg: true,
  canEditDamagedPkg: true,
  canEditProgressNC: true,
  canEditSTO: true,
  canEditAuditSLoc: true,
  canExportExcel: true,
  canCustomizeLayout: true,
  canManageCapacity: true,
  canManageUsers: true,
  canManageBackup: true,
  canSaveSnapshot: true
};

export const DEFAULT_STAFF_PERMISSIONS: RolePermissions = {
  viewCapacity: true,
  viewFastSlow: true,
  viewCoilStrip: true,
  viewNC: true,
  viewUnfifo: true,
  viewLoo: true,
  viewDamagedPkg: true,
  viewIncomingPkg: true,
  viewProgressNC: true,
  viewCapacitySettings: true,
  viewSTO: true,
  viewAuditSLoc: true,
  viewProductivity: true,
  viewWeeklyAnalytics: true,
  viewUserManagement: false,
  viewBackupArchive: false,
  canUploadSAP: false,
  canUploadPipe: false,
  canUploadCoil: false,
  canUploadLoo: false,
  canUploadDamagedPkg: false,
  canUploadIncomingPkg: false,
  canUploadProgressNC: false,
  canUploadSTO: false,
  canUploadAuditSLoc: false,
  canUploadProductivity: false,
  canEditIncomingPkg: true,
  canEditDamagedPkg: false,
  canEditProgressNC: true,
  canEditSTO: false,
  canEditAuditSLoc: false,
  canExportExcel: true,
  canCustomizeLayout: false,
  canManageCapacity: false,
  canManageUsers: false,
  canManageBackup: false,
  canSaveSnapshot: false
};

export const DEFAULT_VIEWER_PERMISSIONS: RolePermissions = {
  viewCapacity: true,
  viewFastSlow: true,
  viewCoilStrip: true,
  viewNC: true,
  viewUnfifo: true,
  viewLoo: true,
  viewDamagedPkg: true,
  viewIncomingPkg: true,
  viewProgressNC: true,
  viewCapacitySettings: true,
  viewSTO: true,
  viewAuditSLoc: true,
  viewProductivity: true,
  viewWeeklyAnalytics: true,
  viewUserManagement: false,
  viewBackupArchive: false,
  canUploadSAP: false,
  canUploadPipe: false,
  canUploadCoil: false,
  canUploadLoo: false,
  canUploadDamagedPkg: false,
  canUploadIncomingPkg: false,
  canUploadProgressNC: false,
  canUploadSTO: false,
  canUploadAuditSLoc: false,
  canUploadProductivity: false,
  canEditIncomingPkg: false,
  canEditDamagedPkg: false,
  canEditProgressNC: false,
  canEditSTO: false,
  canEditAuditSLoc: false,
  canExportExcel: true,
  canCustomizeLayout: false,
  canManageCapacity: false,
  canManageUsers: false,
  canManageBackup: false,
  canSaveSnapshot: false
};

export const PRESET_ROLES: CustomRole[] = [
  {
    key: 'admin',
    name: 'Administrator',
    description: 'Hak akses tertinggi: kelola seluruh modul, upload SAP, manajemen user & roles, edit semua data.',
    isSystem: true,
    color: 'emerald',
    permissions: DEFAULT_ADMIN_PERMISSIONS
  },
  {
    key: 'staff',
    name: 'Staff Operasional',
    description: 'Akses monitoring warehouse dan pencatatan mutasi operasional RTP Incoming Packaging.',
    isSystem: true,
    color: 'sky',
    permissions: DEFAULT_STAFF_PERMISSIONS
  },
  {
    key: 'viewer',
    name: 'Viewer / Auditor',
    description: 'Akses pemantauan visual (view-only) tanpa izin modifikasi data atau upload file.',
    isSystem: false,
    color: 'slate',
    permissions: DEFAULT_VIEWER_PERMISSIONS
  }
];

/** Evaluasi hak akses menu Backup & Arsip Data beserta kompatibilitas role lama (canManageUsers). */
export function resolveBackupPermissions(
  roleKey: string | undefined,
  perms?: Partial<RolePermissions> | null
): { viewBackupArchive: boolean; canManageBackup: boolean } {
  if (roleKey === 'admin') {
    return { viewBackupArchive: true, canManageBackup: true };
  }
  if (!perms) {
    return { viewBackupArchive: false, canManageBackup: false };
  }
  const canManageBackup =
    perms.canManageBackup !== undefined
      ? Boolean(perms.canManageBackup)
      : Boolean(perms.canManageUsers);
  const viewBackupArchive =
    perms.viewBackupArchive !== undefined || perms.canManageBackup !== undefined
      ? Boolean(perms.viewBackupArchive || perms.canManageBackup)
      : Boolean(perms.canManageUsers);
  return { viewBackupArchive, canManageBackup };
}

/** Evaluasi izin upload data Produktivitas MB51 (termasuk role lama yang sudah diberi izin upload SAP MB51 / Progres NC). */
export function hasProductivityUploadPermission(
  roleKey: string | undefined,
  perms?: Partial<RolePermissions> | null
): boolean {
  if (roleKey === 'admin') return true;
  if (!perms) return false;
  return Boolean(
    perms.canUploadProductivity ||
      perms.canUploadProgressNC ||
      perms.canUploadSAP
  );
}
