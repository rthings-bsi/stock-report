/* eslint-disable @typescript-eslint/no-require-imports */
import * as path from 'path';
import * as fs from 'fs';
import { randomBytes } from 'crypto';
import bcrypt from 'bcryptjs';

let db: any = null;

// Only initialize SQLite if NOT running on Vercel / read-only serverless environment
if (typeof window === 'undefined' && !process.env.VERCEL && process.env.NEXT_RUNTIME !== 'edge') {
  try {
    let Database;
    try {
      Database = eval("require('better-sqlite3')");
    } catch (e) {
      // Ignore if not present
    }

    if (Database) {
      const dbDir = path.join(process.cwd(), 'data');
      if (!fs.existsSync(dbDir)) {
        try {
          fs.mkdirSync(dbDir, { recursive: true });
        } catch (e) {
          // Read-only filesystem fallback
        }
      }

      const dbPath = path.join(dbDir, 'warehouse.db');
      try {
        db = new Database(dbPath);
        db.pragma('journal_mode = WAL');

        // Initialize schema
        db.exec(`
          CREATE TABLE IF NOT EXISTS warehouse_snapshots (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            snapshot_key TEXT UNIQUE NOT NULL,
            last_updated TEXT NOT NULL,
            pipe_capacities TEXT NOT NULL,
            fast_slow_data TEXT NOT NULL,
            coil_strip_data TEXT NOT NULL,
            nc_warehouse_data TEXT NOT NULL,
            nc_items TEXT NOT NULL,
            loo_st_data TEXT NOT NULL,
            loo_lt_data TEXT NOT NULL,
            unfifo_data TEXT NOT NULL,
            unfifo_coil_data TEXT,
            unfifo_pipe_data TEXT,
            damaged_packaging_data TEXT,
            incoming_packaging_data TEXT,
            nc_progress_data TEXT,
            customer_breakdown TEXT,
            sto_data TEXT,
            audit_sloc_data TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
          );

          CREATE TABLE IF NOT EXISTS upload_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            source TEXT NOT NULL,
            summary TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
          );

          CREATE TABLE IF NOT EXISTS incoming_packaging (
            id TEXT PRIMARY KEY,
            tgl_incoming TEXT NOT NULL,
            customer TEXT NOT NULL,
            type TEXT NOT NULL,
            stock_aktual_internal INTEGER DEFAULT 0,
            out_qty INTEGER DEFAULT 0,
            in_qty INTEGER DEFAULT 0,
            stock_saat_ini INTEGER DEFAULT 0,
            slot TEXT DEFAULT '-',
            kaki TEXT DEFAULT '-',
            dinding TEXT DEFAULT '-',
            rangka TEXT DEFAULT '-',
            keterangan TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
          );

          CREATE TABLE IF NOT EXISTS damaged_packaging (
            id TEXT PRIMARY KEY,
            customer TEXT,
            type TEXT,
            qty INTEGER DEFAULT 0,
            status TEXT,
            keterangan TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
          );

          CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT UNIQUE NOT NULL,
            password TEXT NOT NULL,
            name TEXT NOT NULL,
            role TEXT NOT NULL DEFAULT 'staff',
            department TEXT,
            unit TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
          );

          CREATE TABLE IF NOT EXISTS roles (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            key TEXT UNIQUE NOT NULL,
            name TEXT NOT NULL,
            description TEXT,
            color TEXT DEFAULT 'slate',
            is_system INTEGER DEFAULT 0,
            permissions TEXT NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
          );

          CREATE TABLE IF NOT EXISTS productivity_data (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            data_key TEXT UNIQUE NOT NULL DEFAULT 'current',
            dataset TEXT,
            headcount TEXT,
            last_updated DATETIME DEFAULT CURRENT_TIMESTAMP
          );
        `);

        // Schema migrations for warehouse_snapshots
        try {
          const snapshotCols = new Set(
            (db.pragma('table_info(warehouse_snapshots)') as any[]).map((c) => c.name)
          );
          const requiredCols: [string, string][] = [
            ['unfifo_coil_data', 'TEXT'],
            ['unfifo_pipe_data', 'TEXT'],
            ['damaged_packaging_data', 'TEXT'],
            ['incoming_packaging_data', 'TEXT'],
            ['nc_progress_data', 'TEXT'],
            ['customer_breakdown', 'TEXT'],
            ['sto_data', 'TEXT'],
            ['audit_sloc_data', 'TEXT'],
          ];
          for (const [colName, colType] of requiredCols) {
            if (!snapshotCols.has(colName)) {
              try {
                db.exec(`ALTER TABLE warehouse_snapshots ADD COLUMN ${colName} ${colType};`);
              } catch (alterErr) {
                console.warn(`Migration error adding ${colName}:`, alterErr);
              }
            }
          }
        } catch (migErr) {
          console.warn('Migration check failed:', migErr);
        }

        // Seed productivity_data from existing JSON files if empty
        try {
          const prodCheck = db.prepare("SELECT COUNT(*) as count FROM productivity_data WHERE data_key = 'current'").get() as { count: number };
          if (!prodCheck || prodCheck.count === 0) {
            const prodJsonPath = path.join(dbDir, 'mb51_productivity.json');
            const headJsonPath = path.join(dbDir, 'mb51_headcount.json');
            let initialDataset: string | null = null;
            let initialHeadcount: string | null = null;
            if (fs.existsSync(prodJsonPath)) {
              initialDataset = fs.readFileSync(prodJsonPath, 'utf-8');
            }
            if (fs.existsSync(headJsonPath)) {
              initialHeadcount = fs.readFileSync(headJsonPath, 'utf-8');
            }
            if (initialDataset || initialHeadcount) {
              db.prepare(`
                INSERT INTO productivity_data (data_key, dataset, headcount, last_updated)
                VALUES ('current', ?, ?, CURRENT_TIMESTAMP)
              `).run(initialDataset, initialHeadcount);
            }
          }
        } catch (prodInitErr) {
          console.warn('Productivity table seeding check warning:', prodInitErr);
        }

        // Seed default roles if empty
        const roleCount = db.prepare('SELECT COUNT(*) as count FROM roles').get() as { count: number };
        if (roleCount.count === 0) {
          const insertRole = db.prepare(`
            INSERT INTO roles (key, name, description, color, is_system, permissions)
            VALUES (?, ?, ?, ?, ?, ?)
          `);

          const adminPerms = JSON.stringify({
            viewCapacity: true, viewFastSlow: true, viewCoilStrip: true, viewNC: true,
            viewUnfifo: true, viewLoo: true, viewDamagedPkg: true, viewIncomingPkg: true,
            viewProgressNC: true, viewCapacitySettings: true, viewSTO: true, viewAuditSLoc: true,
            viewUserManagement: true, viewBackupArchive: true, canUploadSAP: true,
            canUploadPipe: true, canUploadCoil: true, canUploadLoo: true, canUploadDamagedPkg: true, canUploadIncomingPkg: true,
            canUploadProgressNC: true, canUploadSTO: true, canUploadAuditSLoc: true, canUploadProductivity: true,
            canEditIncomingPkg: true, canEditDamagedPkg: true, canEditProgressNC: true, canEditSTO: true, canEditAuditSLoc: true,
            canExportExcel: true, canCustomizeLayout: true, canManageCapacity: true,
            canManageUsers: true, canManageBackup: true, canSaveSnapshot: true
          });

          const staffPerms = JSON.stringify({
            viewCapacity: true, viewFastSlow: true, viewCoilStrip: true, viewNC: true,
            viewUnfifo: true, viewLoo: true, viewDamagedPkg: true, viewIncomingPkg: true,
            viewProgressNC: true, viewCapacitySettings: true, viewSTO: true, viewAuditSLoc: true,
            viewUserManagement: false, viewBackupArchive: false, canUploadSAP: false,
            canUploadPipe: false, canUploadCoil: false, canUploadLoo: false, canUploadDamagedPkg: false, canUploadIncomingPkg: false,
            canUploadProgressNC: false, canUploadSTO: false, canUploadAuditSLoc: false, canUploadProductivity: false,
            canEditIncomingPkg: true, canEditDamagedPkg: false, canEditProgressNC: true, canEditSTO: false, canEditAuditSLoc: false,
            canExportExcel: true, canCustomizeLayout: false, canManageCapacity: false,
            canManageUsers: false, canManageBackup: false, canSaveSnapshot: false
          });

          const viewerPerms = JSON.stringify({
            viewCapacity: true, viewFastSlow: true, viewCoilStrip: true, viewNC: true,
            viewUnfifo: true, viewLoo: true, viewDamagedPkg: true, viewIncomingPkg: true,
            viewProgressNC: true, viewCapacitySettings: true, viewSTO: true, viewAuditSLoc: true,
            viewUserManagement: false, viewBackupArchive: false, canUploadSAP: false,
            canUploadPipe: false, canUploadCoil: false, canUploadLoo: false, canUploadDamagedPkg: false, canUploadIncomingPkg: false,
            canUploadProgressNC: false, canUploadSTO: false, canUploadAuditSLoc: false, canUploadProductivity: false,
            canEditIncomingPkg: false, canEditDamagedPkg: false, canEditProgressNC: false, canEditSTO: false, canEditAuditSLoc: false,
            canExportExcel: true, canCustomizeLayout: false, canManageCapacity: false,
            canManageUsers: false, canManageBackup: false, canSaveSnapshot: false
          });

          insertRole.run('admin', 'Administrator', 'Hak akses penuh: kelola seluruh modul, upload SAP, manajemen user & roles, edit semua data.', 'emerald', 1, adminPerms);
          insertRole.run('staff', 'Staff Operasional', 'Akses monitoring warehouse dan pencatatan mutasi operasional RTP Incoming Packaging.', 'sky', 1, staffPerms);
          insertRole.run('viewer', 'Viewer / Auditor', 'Akses pemantauan visual (view-only) tanpa izin modifikasi data atau upload file.', 'slate', 0, viewerPerms);
        }

        // Seed akun awal hanya jika password diberikan lewat environment.
        const adminInitialPassword = process.env.ADMIN_INITIAL_PASSWORD;
        const staffInitialPassword = process.env.STAFF_INITIAL_PASSWORD;
        const userCount = db.prepare('SELECT COUNT(*) as count FROM users').get() as { count: number };
        if (userCount.count === 0) {
          if (!adminInitialPassword || adminInitialPassword.length < 8) {
            console.warn(
              '[SECURITY] Tidak ada user. Set ADMIN_INITIAL_PASSWORD (minimal 8 karakter) untuk membuat admin pertama.'
            );
          } else {
            const insertUser = db.prepare(`
              INSERT INTO users (username, password, name, role, department, unit)
              VALUES (?, ?, ?, ?, ?, ?)
            `);
            insertUser.run(
              'admin',
              bcrypt.hashSync(adminInitialPassword, 12),
              'Administrator Warehouse',
              'admin',
              'Warehouse Section Head',
              'Unit 5 - Spindo'
            );

            if (staffInitialPassword && staffInitialPassword.length >= 8) {
              insertUser.run(
                'staff',
                bcrypt.hashSync(staffInitialPassword, 12),
                'Staff Operasional Warehouse',
                'staff',
                'Warehouse Monitoring Staff',
                'Unit 5 - Spindo'
              );
            }
          }
        }

        // Migrasi password default/plaintext lama agar tidak ada kredensial lemah tersisa.
        try {
          const existingUsers = db
            .prepare('SELECT id, username, password FROM users')
            .all() as Array<{ id: number; username: string; password: string }>;
          const knownWeak = ['123', 'admin', 'password', '123456', '12345678', 'spindo', 'spindo123', 'qwerty'];
          // Hanya kandidat umum yang dicek terhadap hash (mahal). Untuk password
          // plaintext, seluruh daftar di atas tetap dipakai.
          const hashedWeakCandidates = ['123'];

          for (const user of existingUsers) {
            const stored = String(user.password || '');
            const isBcrypt =
              stored.startsWith('$2a$') ||
              stored.startsWith('$2b$') ||
              stored.startsWith('$2y$');

            let isWeak = false;
            if (isBcrypt) {
              for (const candidate of hashedWeakCandidates) {
                try {
                  if (bcrypt.compareSync(candidate, stored)) {
                    isWeak = true;
                    break;
                  }
                } catch {}
              }
            } else {
              isWeak =
                knownWeak.includes(stored.trim().toLowerCase()) || stored.trim().length < 8;
            }

            if (!isWeak) {
              // Password plaintext non-lemah tetap di-hash agar tidak tersimpan terbuka.
              if (!isBcrypt) {
                db.prepare(
                  'UPDATE users SET password = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
                ).run(bcrypt.hashSync(stored, 12), user.id);
              }
              continue;
            }

            let replacement: string | null = null;
            if (
              user.username === 'admin' &&
              adminInitialPassword &&
              adminInitialPassword.length >= 8
            ) {
              replacement = adminInitialPassword;
            } else if (
              user.username === 'staff' &&
              staffInitialPassword &&
              staffInitialPassword.length >= 8
            ) {
              replacement = staffInitialPassword;
            } else {
              replacement = randomBytes(18).toString('base64url');
              console.warn(
                `[SECURITY] Password default terdeteksi untuk user "${user.username}". Akun telah direset ke password acak baru yang aman.`
              );
            }

            db.prepare(
              'UPDATE users SET password = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
            ).run(bcrypt.hashSync(replacement, 12), user.id);
          }
        } catch (migErr) {
          console.warn('Migrasi password user gagal:', migErr);
        }
      } catch (e) {
        console.warn('Could not initialize SQLite instance:', e);
      }
    }
  } catch (err) {
    console.warn('SQLite initialization skipped:', err);
  }
}

export default db;
