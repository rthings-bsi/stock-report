/**
 * Parser & Helper untuk Data Stock Opname (STO) Rekonsiliasi Actual vs SAP
 * Sesuai format ekspor laporan SAP STO (MI04 / MI07 / ZSTO / MB52).
 */

import {
  StockOpnameItem,
  StockOpnameSummary,
  StockOpnameResumeRow,
  StockOpnameResumeTable,
  StockOpnameGudangRecap,
  StockOpnameSLocRecap,
  StockOpnamePeriodMetrics,
  StockOpnamePeriodSummary,
  STODifferenceStatus,
  STOMaterialType,
  STOScope,
  ALL_SPINDO_GUDANGS,
} from '@/types/warehouse';

/**
 * Pembersih angka SAP:
 * - Menangani minus di belakang ("5-", "0,77-", "45-", "2,295-")
 * - Menangani format desimal koma dan pemisah ribuan titik ("2.452", "176,544", "1.234,56")
 */
export function parseSapNumber(val: unknown): number {
  if (typeof val === 'number') return isNaN(val) ? 0 : val;
  if (val === null || val === undefined) return 0;
  let s = String(val).trim();
  if (!s || s === '-' || s === '0' || s === '0,00' || s === '0.00') return 0;

  // 1. Cek tanda minus di belakang (format klasik SAP) atau depan
  let isNegative = false;
  if (s.endsWith('-')) {
    isNegative = true;
    s = s.slice(0, -1).trim();
  } else if (s.startsWith('-')) {
    isNegative = true;
    s = s.slice(1).trim();
  }

  // Bersihkan karakter non-angka kecuali titik dan koma
  s = s.replace(/[^\d.,]/g, '');
  if (!s) return 0;

  // 2. Format SAP Indonesia / Jerman:
  // Kasus a: "1.234,56" -> Titik ribuan, koma desimal
  if (s.includes('.') && s.includes(',')) {
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (s.includes(',')) {
    // "176,544" -> desimal koma
    s = s.replace(',', '.');
  } else if (s.includes('.')) {
    // Bisa desimal atau ribuan: "2.452" (pada SAP jika 3 digit desimal atau integer ribuan)
    const parts = s.split('.');
    if (parts.length > 2) {
      // Lebih dari 1 titik -> titik ribuan
      s = s.replace(/\./g, '');
    } else if (parts.length === 2 && parts[1].length === 3 && parts[0].length <= 3) {
      // e.g. "2.452" batang -> integer ribuan
      // Namun jika ada kemungkinan desimal 3 digit pada kg, cek apakah input dari kolom Qty atau Ton
      // Untuk amannya, kita cek jika parts[0] <= 3 digit dan integer
      s = parts[0] + parts[1];
    }
  }

  const num = parseFloat(s);
  if (isNaN(num)) return 0;
  return isNegative ? -num : num;
}

/**
 * Pembersih angka berat SAP (dengan presisi desimal 3 digit):
 * e.g. "0,77", "11,232", "176,544"
 */
export function parseSapWeight(val: unknown): number {
  if (typeof val === 'number') return isNaN(val) ? 0 : val;
  if (val === null || val === undefined) return 0;
  let s = String(val).trim();
  if (!s || s === '-' || s === '0' || s === '0,00' || s === '0.00') return 0;

  let isNegative = false;
  if (s.endsWith('-')) {
    isNegative = true;
    s = s.slice(0, -1).trim();
  } else if (s.startsWith('-')) {
    isNegative = true;
    s = s.slice(1).trim();
  }

  s = s.replace(/[^\d.,]/g, '');
  if (!s) return 0;

  if (s.includes('.') && s.includes(',')) {
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (s.includes(',')) {
    s = s.replace(',', '.');
  }

  const num = parseFloat(s);
  if (isNaN(num)) return 0;
  return isNegative ? -num : num;
}

const PIPE_CODE_PREFIX_REGEX = /^(?:A2|A4|G1|G5|H1|H2|H3|J1|P3|U1|UA|UB|X[134ABCDFGHIJ]|Y[13ABCDEGH]|Z[15AC])/;

function isSyntheticPipeDescription(desc: string, material: string): boolean {
  if (!desc) return false;
  const d = desc.toUpperCase().trim();
  const m = material.toUpperCase().trim();
  if (!d.startsWith('PIPA SPINDO ')) return false;
  if (!m) return true;
  return d === `PIPA SPINDO ${m}`;
}

/**
 * Klasifikasi material STO menjadi Pipa, Coil, atau Strip
 * berdasarkan deskripsi, prefix kode material standar SPINDO, dan fallback area SLoc (5F-5I).
 */
export function classifySTOMaterial(
  material?: string,
  desc?: string,
  sloc?: string
): STOMaterialType {
  const m = String(material || '').toUpperCase().trim();
  const rawDesc = String(desc || '').toUpperCase().trim();
  const s = String(sloc || '').toUpperCase().trim();
  const ignoreDesc = isSyntheticPipeDescription(rawDesc, m);

  if (!ignoreDesc && rawDesc) {
    const hasPipeWord =
      rawDesc.includes('PIPA') ||
      rawDesc.includes('PIPE') ||
      rawDesc.includes('TUBING') ||
      rawDesc.includes('HOLLOW') ||
      rawDesc.includes('SCH40') ||
      rawDesc.includes('SCH 40') ||
      rawDesc.includes('GALV') ||
      rawDesc.includes('BENTUK');
    const hasStripWord = rawDesc.includes('STRIP') || rawDesc.includes('SLIT');
    const hasCoilWord =
      rawDesc.includes('COIL') ||
      rawDesc.includes('HRC') ||
      rawDesc.includes('CRC') ||
      rawDesc.includes('SKP');

    if (hasPipeWord && !hasCoilWord && !hasStripWord) return 'PIPE';
    if (hasStripWord && !hasPipeWord) return 'STRIP';
    if (hasCoilWord && !hasPipeWord) return 'COIL';
  }

  // Prefix kode material resmi SPINDO (selaras dengan parseMB51 & unfifo_coil)
  if (/^C1[-_0-9]/.test(m) || m.startsWith('C-') || m.startsWith('J1-')) return 'COIL';
  if (/^C[23][-_0-9]/.test(m) || m.startsWith('J2-')) return 'STRIP';
  if (/^(?:R?S[12]?[-_]|S[12][0-9])/.test(m)) return 'STRIP';

  if (PIPE_CODE_PREFIX_REGEX.test(m)) return 'PIPE';

  // Fallback SLoc khusus gudang utama Coil/Strip (Gd.06 - Gd.09 tidak menyimpan pipa)
  if (/(?:^|[\s/_\-])5[FGHI]/.test(s)) return 'COIL';

  return 'PIPE';
}

export function isSubcontSTOItem(
  item: Pick<StockOpnameItem, 'isSubcont' | 'plant' | 'gudang'>
): boolean {
  if (item.isSubcont) return true;
  if (String(item.plant || '').toUpperCase().trim() === 'SUBCONT') return true;
  return /^subcont\b/i.test(String(item.gudang || '').trim());
}

export function isCoilOrStripSTOItem(item: Pick<StockOpnameItem, 'materialType' | 'material' | 'materialDescription' | 'sloc'>): boolean {
  const type = item.materialType ?? classifySTOMaterial(item.material, item.materialDescription, item.sloc);
  return type === 'COIL' || type === 'STRIP';
}

function formatSubcontGudang(subcontName: string): string {
  return /^subcont\b/i.test(subcontName) ? subcontName : `Subcont - ${subcontName}`;
}

export function matchesStoScopes(
  item: Pick<StockOpnameItem, 'isSubcont' | 'plant' | 'gudang' | 'materialType' | 'material' | 'materialDescription' | 'sloc'>,
  scopes: STOScope[]
): boolean {
  if (!scopes || scopes.length === 0 || scopes.includes('all')) return true;
  const isSub = isSubcontSTOItem(item);
  const isCS = isCoilOrStripSTOItem(item);
  for (const scope of scopes) {
    if (scope === 'main' && !isSub) return true;
    if (scope === 'subcont' && isSub) return true;
    if (scope === 'subcont_coil' && isSub && isCS) return true;
    if (scope === 'subcont_pipe' && isSub && !isCS) return true;
  }
  return false;
}

function isSubcontHeaderRow(headers: string[]): boolean {
  const joined = headers.join(' ');
  return (
    joined.includes('subcont') &&
    (joined.includes('pack list') ||
      joined.includes('pcs sap') ||
      joined.includes('kg sap') ||
      joined.includes('coil manufacture'))
  );
}

function isSubcontPipeHeaderRow(headers: string[]): boolean {
  const joined = headers.join(' ');
  return (
    joined.includes('subcont') &&
    (joined.includes('pcs lt') ||
      joined.includes('qty wip lt') ||
      joined.includes('konversi ke lt') ||
      (joined.includes('kode material') && joined.includes('pjg st')))
  );
}

function parseKeteranganDiff(rawVal: unknown, fallbackDiff: number): number {
  const s = String(rawVal ?? '').trim();
  const u = s.toUpperCase();
  if (!u || u === '-' || u === '0' || u.includes('OK') || u.includes('SESUAI') || u.includes('MATCH') || u.includes('COCOK')) {
    return 0;
  }
  if (/\d/.test(s)) {
    return parseSapNumber(s);
  }
  return fallbackDiff;
}

/**
 * Parser file spreadsheet STO Subcont (Coil & Strip)
 * Format kolom:
 * NO | COIL MANUFACTURE | MATERIAL NUMBER | KODE MATERIAL | SPEC | TEBAL | LEBAR | BATCH | PACK LIST | PCS SAP | KG SAP | Actual | Subcont
 */
export function parseStockOpnameSubcontFile(rawRows: unknown[][]): StockOpnameItem[] {
  if (!Array.isArray(rawRows) || rawRows.length === 0) return [];

  let headerIndex = -1;
  let headers: string[] = [];
  for (let i = 0; i < Math.min(rawRows.length, 20); i++) {
    const row = rawRows[i];
    if (!Array.isArray(row)) continue;
    const norm = row.map((c) => String(c || '').toLowerCase().trim());
    if (isSubcontHeaderRow(norm)) {
      headerIndex = i;
      headers = norm;
      break;
    }
  }

  let colNo = -1;
  let colManuf = -1;
  let colMaterialNum = -1;
  let colKodeMat = -1;
  let colSpec = -1;
  let colTebal = -1;
  let colLebar = -1;
  let colBatch = -1;
  let colPackList = -1;
  let colPcsSap = -1;
  let colKgSap = -1;
  let colActual = -1;
  let colSubcont = -1;

  headers.forEach((h, idx) => {
    if (!h) return;
    if (h === 'no' || h === 'no.') colNo = idx;
    else if (h.includes('manufactur') || h.includes('mill')) colManuf = idx;
    else if (h.includes('material number') || h.includes('material no') || h === 'matnr') colMaterialNum = idx;
    else if (h.includes('kode material') || h.includes('kode mat')) colKodeMat = idx;
    else if (h.includes('spec')) colSpec = idx;
    else if (h.includes('tebal') || h.includes('thick')) colTebal = idx;
    else if (h.includes('lebar') || h.includes('width')) colLebar = idx;
    else if (h.includes('batch') || h.includes('lot')) colBatch = idx;
    else if (h.includes('pack list') || h.includes('packing list') || h.includes('packlist')) colPackList = idx;
    else if (h.includes('pcs sap') || h.includes('qty sap') || h.includes('sap pcs')) colPcsSap = idx;
    else if (h.includes('kg sap') || h.includes('berat sap') || h.includes('sap kg')) colKgSap = idx;
    else if (h.includes('actual') || h.includes('aktual') || h.includes('fisik')) colActual = idx;
    else if (h.includes('subcont') || h.includes('vendor')) colSubcont = idx;
  });

  // Fallback indeks posisi standar sesuai template STO Subcont (0..12)
  const idxNo = colNo >= 0 ? colNo : 0;
  const idxManuf = colManuf >= 0 ? colManuf : 1;
  const idxMaterialNum = colMaterialNum >= 0 ? colMaterialNum : 2;
  const idxKodeMat = colKodeMat >= 0 ? colKodeMat : 3;
  const idxSpec = colSpec >= 0 ? colSpec : 4;
  const idxTebal = colTebal >= 0 ? colTebal : 5;
  const idxLebar = colLebar >= 0 ? colLebar : 6;
  const idxBatch = colBatch >= 0 ? colBatch : 7;
  const idxPackList = colPackList >= 0 ? colPackList : 8;
  const idxPcsSap = colPcsSap >= 0 ? colPcsSap : 9;
  const idxKgSap = colKgSap >= 0 ? colKgSap : 10;
  const idxActual = colActual >= 0 ? colActual : 11;
  const idxSubcont = colSubcont >= 0 ? colSubcont : 12;

  const dataRows = headerIndex >= 0 ? rawRows.slice(headerIndex + 1) : rawRows;
  const result: StockOpnameItem[] = [];

  for (let i = 0; i < dataRows.length; i++) {
    const r = dataRows[i];
    if (!Array.isArray(r) || r.length < 5) continue;

    const cellVal = (idx: number): string =>
      r[idx] !== null && r[idx] !== undefined ? String(r[idx]).trim() : '';

    const rawMaterial = cellVal(idxMaterialNum) || cellVal(idxKodeMat);
    const rawBatch = cellVal(idxBatch);
    const rawNo = cellVal(idxNo).toLowerCase();

    if (!rawMaterial && !rawBatch) continue;
    const lowerMat = rawMaterial.toLowerCase();
    if (
      lowerMat === 'material number' ||
      lowerMat === 'kode material' ||
      lowerMat === 'material' ||
      lowerMat.startsWith('total') ||
      lowerMat.startsWith('grand total') ||
      rawNo.startsWith('total') ||
      rawNo.startsWith('grand total')
    ) {
      continue;
    }

    const manuf = cellVal(idxManuf);
    const spec = cellVal(idxSpec);
    const tebal = parseSapWeight(r[idxTebal]);
    const lebar = parseSapWeight(r[idxLebar]);
    const packList = cellVal(idxPackList);
    const rawSubcont = cellVal(idxSubcont);
    const subcontName = rawSubcont || 'Subcont';
    const gudang = formatSubcontGudang(subcontName);
    const sloc = subcontName.toUpperCase().replace(/\s+/g, ' ');

    const sapInitialQty = parseSapNumber(r[idxPcsSap]);
    const kgSap = parseSapWeight(r[idxKgSap]);
    const qtySTO = parseSapNumber(r[idxActual]);

    const sapFinalQty = sapInitialQty;
    const actualFinalQty = qtySTO;
    const differencesQty = qtySTO - sapInitialQty;
    const differencesFinalQty = actualFinalQty - sapFinalQty;

    // Hitung berat aktual & selisih berdasarkan KG SAP per roll (selaras dengan konvensi SAP: kgDifference = SAP - Actual)
    const unitWeightKg = sapInitialQty > 0 && kgSap > 0 ? kgSap / sapInitialQty : (kgSap > 0 ? kgSap : 0);
    const kgSTO = qtySTO * unitWeightKg;
    const kgDifference = kgSap - kgSTO;

    let status: STODifferenceStatus = 'SESUAI';
    let diffSign = '(0)';
    if (differencesFinalQty < 0) {
      status = 'SELISIH_MINUS';
      diffSign = '(-)';
    } else if (differencesFinalQty > 0) {
      status = 'SELISIH_PLUS';
      diffSign = '(+)';
    }

    let kgDiffFinal = differencesFinalQty === 0 ? 0 : kgSTO - kgSap;
    if (differencesFinalQty < 0 && kgDiffFinal > 0) kgDiffFinal = -kgDiffFinal;
    else if (differencesFinalQty > 0 && kgDiffFinal < 0) kgDiffFinal = Math.abs(kgDiffFinal);
    const tonDiffFinal = kgDiffFinal / 1000;

    const detectedType = classifySTOMaterial(rawMaterial, spec, sloc);
    const materialType: STOMaterialType = detectedType === 'PIPE' ? 'COIL' : detectedType;
    const desc = [spec, manuf].filter(Boolean).join(' - ') || `${materialType === 'STRIP' ? 'Strip' : 'Coil'} Subcont ${rawMaterial}`;
    const ukuran = tebal > 0 || lebar > 0 ? `${tebal || '-'} x ${lebar || '-'}` : '-';

    result.push({
      id: `sto-sub-${sloc}-${rawMaterial}-${rawBatch}-${i}`,
      labelId: packList || cellVal(idxNo) || `SUB-${i + 1}`,
      plant: 'SUBCONT',
      sloc,
      gudang,
      material: rawMaterial.toUpperCase(),
      materialDescription: desc,
      materialType,
      isSubcont: true,
      subcontName,
      ukuran,
      batch: rawBatch.toUpperCase(),
      sapInitialQty,
      uom: 'Roll',
      qtySTO,
      kgSTO,
      additionalSTO: 0,
      kgAdditionalSTO: 0,
      kgDifference,
      differencesQty,
      qtyIn: 0,
      kgIn: 0,
      qtyOut: 0,
      kgOut: 0,
      sapFinalQty,
      actualFinalQty,
      differencesFinalQty,
      diffSign,
      kgDiffFinal,
      tonDiffFinal,
      status,
      remarks: `Subcont: ${subcontName}`,
    });
  }

  return result;
}

/**
 * Parser file spreadsheet STO Pipa Subcont (satuan utama LT, status & selisih mengikuti kolom Keterangan)
 * Format kolom (0..15):
 * KODE MATERIAL | DIA | TEBAL | PANJANG | PJG ST | CUT/PCS | PO | PCS LT | KG | PCS ST | QTY WIP LT | QTY ST | QTY FG ST Konversi Ke LT | TOTAL | Keterangan | Subcont
 */
export function parseStockOpnameSubcontPipeFile(rawRows: unknown[][]): StockOpnameItem[] {
  if (!Array.isArray(rawRows) || rawRows.length === 0) return [];

  let headerIndex = -1;
  let headers: string[] = [];
  for (let i = 0; i < Math.min(rawRows.length, 20); i++) {
    const row = rawRows[i];
    if (!Array.isArray(row)) continue;
    const norm = row.map((c) => String(c || '').toLowerCase().trim());
    if (isSubcontPipeHeaderRow(norm)) {
      headerIndex = i;
      headers = norm;
      break;
    }
  }

  let colMaterial = -1;
  let colDia = -1;
  let colTebal = -1;
  let colPanjang = -1;
  let colPo = -1;
  let colPcsLt = -1;
  let colKg = -1;
  let colPcsSt = -1;
  let colWipLt = -1;
  let colQtySt = -1;
  let colKonvLt = -1;
  let colTotal = -1;
  let colKet = -1;
  let colSubcont = -1;

  headers.forEach((h, idx) => {
    if (!h) return;
    if (h.includes('kode material') || h.includes('material')) colMaterial = idx;
    else if (h === 'dia' || h.includes('diam')) colDia = idx;
    else if (h.includes('tebal') || h.includes('thick')) colTebal = idx;
    else if (h === 'panjang' || h === 'length') colPanjang = idx;
    else if (h === 'po' || h.includes('purchase')) colPo = idx;
    else if (h.includes('pcs lt')) colPcsLt = idx;
    else if (h === 'kg' || h.includes('berat')) colKg = idx;
    else if (h.includes('pcs st')) colPcsSt = idx;
    else if (h.includes('wip lt')) colWipLt = idx;
    else if (h === 'qty st') colQtySt = idx;
    else if (h.includes('konversi')) colKonvLt = idx;
    else if (h === 'total' || h.includes('total lt')) colTotal = idx;
    else if (h.includes('keterangan') || h.includes('remark') || h.includes('status')) colKet = idx;
    else if (h.includes('subcont') || h.includes('vendor')) colSubcont = idx;
  });

  // Fallback indeks posisi standar sesuai template STO Pipa Subcont (0..15)
  const idxMaterial = colMaterial >= 0 ? colMaterial : 0;
  const idxDia = colDia >= 0 ? colDia : 1;
  const idxTebal = colTebal >= 0 ? colTebal : 2;
  const idxPanjang = colPanjang >= 0 ? colPanjang : 3;
  const idxPo = colPo >= 0 ? colPo : 6;
  const idxPcsLt = colPcsLt >= 0 ? colPcsLt : 7;
  const idxKg = colKg >= 0 ? colKg : 8;
  const idxPcsSt = colPcsSt >= 0 ? colPcsSt : 9;
  const idxWipLt = colWipLt >= 0 ? colWipLt : 10;
  const idxQtySt = colQtySt >= 0 ? colQtySt : 11;
  const idxKonvLt = colKonvLt >= 0 ? colKonvLt : 12;
  const idxTotal = colTotal >= 0 ? colTotal : 13;
  const idxKet = colKet >= 0 ? colKet : 14;
  const idxSubcont = colSubcont >= 0 ? colSubcont : 15;

  const dataRows = headerIndex >= 0 ? rawRows.slice(headerIndex + 1) : rawRows;
  const result: StockOpnameItem[] = [];

  for (let i = 0; i < dataRows.length; i++) {
    const r = dataRows[i];
    if (!Array.isArray(r) || r.length < 8) continue;

    const cellVal = (idx: number): string =>
      r[idx] !== null && r[idx] !== undefined ? String(r[idx]).trim() : '';

    const rawMaterial = cellVal(idxMaterial);
    if (!rawMaterial) continue;
    const lowerMat = rawMaterial.toLowerCase();
    if (
      lowerMat === 'kode material' ||
      lowerMat === 'material' ||
      lowerMat.startsWith('total') ||
      lowerMat.startsWith('grand total')
    ) {
      continue;
    }

    const rawDia = cellVal(idxDia);
    const rawTebal = cellVal(idxTebal);
    const rawPanjang = cellVal(idxPanjang);
    const cleanPanjang = rawPanjang ? String(parseInt(rawPanjang, 10) || rawPanjang) : '';
    const rawPo = cellVal(idxPo);
    const rawKet = cellVal(idxKet);
    const rawSubcont = cellVal(idxSubcont);
    const subcontName = rawSubcont || 'Subcont';
    const gudang = formatSubcontGudang(subcontName);
    const sloc = subcontName.toUpperCase().replace(/\s+/g, ' ');

    const sapInitialQty = parseSapWeight(r[idxPcsLt]);
    const kgSap = parseSapWeight(r[idxKg]);
    const qtySTO = parseSapWeight(r[idxTotal]);
    const pcsSt = parseSapNumber(r[idxPcsSt]);
    const wipLt = parseSapWeight(r[idxWipLt]);
    const qtySt = parseSapNumber(r[idxQtySt]);
    const konvLt = parseSapWeight(r[idxKonvLt]);

    const sapFinalQty = sapInitialQty;
    const actualFinalQty = qtySTO;
    const rawDiff = actualFinalQty - sapFinalQty;
    // Sesuai kesepakatan bisnis: status & selisih mengikuti kolom Keterangan ("OK" = 0, "-1" = -1 LT, dst.)
    const differencesFinalQty = parseKeteranganDiff(r[idxKet], rawDiff);
    const differencesQty = differencesFinalQty;

    let status: STODifferenceStatus = 'SESUAI';
    let diffSign = '(0)';
    if (differencesFinalQty < 0) {
      status = 'SELISIH_MINUS';
      diffSign = '(-)';
    } else if (differencesFinalQty > 0) {
      status = 'SELISIH_PLUS';
      diffSign = '(+)';
    }

    const unitWeightKg = sapInitialQty > 0 && kgSap > 0 ? kgSap / sapInitialQty : 0;
    const kgDiffFinal = differencesFinalQty === 0 ? 0 : differencesFinalQty * unitWeightKg;
    // Konvensi SAP: kgDifference = SAP - Actual sehingga getItemWeights menghitung sapTon - actualTon konsisten
    const kgDifference = -kgDiffFinal;
    const kgSTO = differencesFinalQty === 0 ? kgSap : Math.max(0, kgSap - kgDifference);
    const tonDiffFinal = kgDiffFinal / 1000;

    const dimParts = [rawDia.replace(',', '.'), rawTebal.replace(',', '.'), cleanPanjang].filter(Boolean);
    const ukuran = dimParts.length > 0 ? dimParts.join(' x ') : '-';
    const desc = `Pipa Subcont ${subcontName}${ukuran !== '-' ? ` (${ukuran})` : ''}`;
    const poClean = rawPo && rawPo !== '-' ? rawPo.toUpperCase() : '-';

    result.push({
      id: `sto-subp-${sloc}-${rawMaterial}-${poClean}-${i}`,
      labelId: poClean !== '-' ? poClean : `SUBP-${i + 1}`,
      plant: 'SUBCONT',
      sloc,
      gudang,
      material: rawMaterial.toUpperCase(),
      materialDescription: desc,
      materialType: 'PIPE',
      isSubcont: true,
      subcontName,
      useExplicitDiff: true,
      ukuran,
      batch: poClean,
      sapInitialQty,
      uom: 'LT',
      qtySTO,
      kgSTO,
      additionalSTO: 0,
      kgAdditionalSTO: 0,
      kgDifference,
      differencesQty,
      qtyIn: 0,
      kgIn: 0,
      qtyOut: 0,
      kgOut: 0,
      sapFinalQty,
      actualFinalQty,
      differencesFinalQty,
      diffSign,
      kgDiffFinal,
      tonDiffFinal,
      status,
      remarks: `Keterangan: ${rawKet || '-'} | PO: ${poClean} | PCS ST: ${pcsSt} | WIP LT: ${wipLt} | ST: ${qtySt} | Konv LT: ${konvLt} | TOTAL: ${qtySTO}`,
    });
  }

  return result;
}

/**
 * Normalisasi SLoc ke Kode Gudang Spindo (Gd.01 - Gd.14)
 * Untuk area Coil & Strip, 5G dipetakan ke Gd.08 dan 5H dipetakan ke Gd.09.
 */
export function normalizeSLocGudang(sloc: string | undefined, materialType?: STOMaterialType): string {
  if (!sloc) return 'Gd.01';
  const s = String(sloc).toUpperCase().trim();

  // 5A* -> Gd.01 s/d 5N* -> Gd.14 (khusus Coil/Strip: 5G -> Gd.08, 5H -> Gd.09)
  const match5Letter = s.match(/(?:^|[\s/_\-])5([A-N])/);
  if (match5Letter) {
    const letter = match5Letter[1];
    if (materialType === 'COIL' || materialType === 'STRIP') {
      if (letter === 'G') return 'Gd.08';
      if (letter === 'H') return 'Gd.09';
      if (letter === 'I') return 'Gd.09';
    }
    const charCode = letter.charCodeAt(0);
    const whNumber = charCode - 65 + 1; // 'A' = 65 -> 1
    return `Gd.${String(whNumber).padStart(2, '0')}`;
  }

  // Pola GD01, GD.01, GUDANG 1, dsb.
  const matchGd = s.match(/GD\.?\s*(\d{1,2})/i);
  if (matchGd) {
    const num = parseInt(matchGd[1], 10);
    if (num >= 1 && num <= 14) {
      return `Gd.${String(num).padStart(2, '0')}`;
    }
  }

  return 'Gd.01';
}

/**
 * Ekstraksi estimasi ukuran pipa dari kode material / deskripsi
 */
export function extractPipeUkuran(material: string, desc?: string): string {
  if (desc && desc.includes('x')) {
    const matchDesc = desc.match(/(\d+[.,]?\d*)\s*x\s*(\d+[.,]?\d*)\s*(?:x\s*(\d+[.,]?\d*))?/i);
    if (matchDesc) {
      return matchDesc[0].trim();
    }
  }

  if (material) {
    const cleanMat = material.toUpperCase().trim();
    const plusSplit = cleanMat.split('+');
    if (plusSplit.length === 2 && plusSplit[1].length >= 4) {
      const lengthMm = parseInt(plusSplit[1].slice(0, 5), 10);
      if (!isNaN(lengthMm)) {
        return `L: ${(lengthMm / 10).toFixed(1)} cm`;
      }
    }
  }

  return '-';
}

/**
 * Parser file spreadsheet SAP Stock Opname
 */
export function parseStockOpnameFile(rawRows: unknown[][]): StockOpnameItem[] {
  if (!Array.isArray(rawRows) || rawRows.length === 0) return [];

  // Auto-deteksi jika user mengunggah file format STO Subcont (Coil/Strip atau Pipa) ke slot STO utama
  for (let i = 0; i < Math.min(rawRows.length, 20); i++) {
    const row = rawRows[i];
    if (!Array.isArray(row)) continue;
    const norm = row.map((c) => String(c || '').toLowerCase().trim());
    if (isSubcontPipeHeaderRow(norm)) {
      return parseStockOpnameSubcontPipeFile(rawRows);
    }
    if (isSubcontHeaderRow(norm)) {
      return parseStockOpnameSubcontFile(rawRows);
    }
  }

  // Cari baris header (biasanya baris 0 s/d 15)
  let headerIndex = -1;
  for (let i = 0; i < Math.min(rawRows.length, 20); i++) {
    const row = rawRows[i];
    if (Array.isArray(row)) {
      const rowStr = row.map((cell) => String(cell || '').toLowerCase()).join(' ');
      if (
        (rowStr.includes('sloc') || rowStr.includes('storage') || rowStr.includes('gudang') || rowStr.includes('lokasi')) &&
        (rowStr.includes('material') || rowStr.includes('batch') || rowStr.includes('barang') || rowStr.includes('deskripsi') || rowStr.includes('item')) &&
        (rowStr.includes('sap') || rowStr.includes('sto') || rowStr.includes('actual') || rowStr.includes('difference') || rowStr.includes('fisik') || rowStr.includes('selisih') || rowStr.includes('counted') || rowStr.includes('opname'))
      ) {
        headerIndex = i;
        break;
      }
    }
  }

  // Pemetaan kolom dinamis dari baris header jika terdeteksi
  let colPlant = -1;
  let colSloc = -1;
  let colMaterial = -1;
  let colDesc = -1;
  let colBatch = -1;
  let colLabel = -1;
  let colSapInitial = -1;
  let colSapEom = -1;
  let colQtySto = -1;
  let colKgSto = -1;
  let colAddSto = -1;
  let colKgAddSto = -1;
  let colKgDiff = -1;
  let colDiffQty = -1;
  let colQtyIn = -1;
  let colKgIn = -1;
  let colQtyOut = -1;
  let colKgOut = -1;
  let colSapFinal = -1;
  let colActualFinal = -1;
  let colDiffFinal = -1;
  let colRemarks = -1;

  if (headerIndex >= 0 && Array.isArray(rawRows[headerIndex])) {
    const headers = (rawRows[headerIndex] as unknown[]).map((c) => String(c || '').toLowerCase().trim());
    headers.forEach((h, idx) => {
      if (!h) return;
      if (h.includes('plant') || h.includes('pabrik') || h.includes('werks')) colPlant = idx;
      else if (h.includes('sloc') || h.includes('storage') || h.includes('gudang') || h.includes('lokasi')) colSloc = idx;
      else if ((h.includes('material') || h.includes('matnr') || h.includes('kode')) && !h.includes('desc') && !h.includes('nama')) colMaterial = idx;
      else if (h.includes('desc') || h.includes('nama') || h.includes('deskripsi') || h.includes('maktx')) colDesc = idx;
      else if (h.includes('batch') || h.includes('lot') || h.includes('charg')) colBatch = idx;
      else if (h.includes('label') || h.includes('nomor') || h.includes('no.')) colLabel = idx;
      else if (h.includes('sap (initial)') || h.includes('sap initial') || h.includes('sap awal') || h.includes('stok sap') || h.includes('stock sap')) colSapInitial = idx;
      else if (h.includes('eom') || h.includes('berat sap') || h.includes('sap kg')) colSapEom = idx;
      else if (h.includes('qty sto') || h.includes('sto qty') || h.includes('actual qty') || h.includes('qty actual') || h.includes('fisik qty') || h.includes('counted')) colQtySto = idx;
      else if (h.includes('kg sto') || h.includes('sto kg') || h.includes('berat sto') || h.includes('actual kg') || h.includes('berat fisik')) colKgSto = idx;
      else if (h.includes('add') || h.includes('tambahan')) {
        if (h.includes('kg') || h.includes('berat')) colKgAddSto = idx;
        else colAddSto = idx;
      }
      else if (h.includes('kg diff') || h.includes('selisih kg') || h.includes('diff kg')) colKgDiff = idx;
      else if (h.includes('differences (initial)') || h.includes('diff initial') || (h.includes('selisih') && !h.includes('final') && !h.includes('kg'))) colDiffQty = idx;
      else if (h.includes('qty in') || h.includes('in qty') || h === 'in' || h.includes('masuk')) {
        if (h.includes('kg') || h.includes('berat')) colKgIn = idx;
        else colQtyIn = idx;
      }
      else if (h.includes('qty out') || h.includes('out qty') || h === 'out' || h.includes('keluar')) {
        if (h.includes('kg') || h.includes('berat')) colKgOut = idx;
        else colQtyOut = idx;
      }
      else if (h.includes('sap (final)') || h.includes('sap final') || h.includes('final sap') || h.includes('akhir sap')) colSapFinal = idx;
      else if (h.includes('actual (final)') || h.includes('actual final') || h.includes('final actual') || h.includes('akhir fisik')) colActualFinal = idx;
      else if (h.includes('differences (final)') || h.includes('diff final') || h.includes('final diff') || h.includes('selisih final') || h.includes('selisih akhir')) colDiffFinal = idx;
      else if (h.includes('remark') || h.includes('catatan') || h.includes('keterangan') || h.includes('alasan')) colRemarks = idx;
    });
  }

  // Fallback ke indeks kolom standar SAP jika pemetaan header tidak menemukan kolom
  const idxPlant = colPlant >= 0 ? colPlant : 1;
  const idxSloc = colSloc >= 0 ? colSloc : 2;
  const idxMaterial = colMaterial >= 0 ? colMaterial : 3;
  const idxBatch = colBatch >= 0 ? colBatch : 4;
  const idxLabel = colLabel >= 0 ? colLabel : 0;
  const idxSapInit = colSapInitial >= 0 ? colSapInitial : 5;
  const idxSapEom = colSapEom >= 0 ? colSapEom : 6;
  const idxQtySto = colQtySto >= 0 ? colQtySto : 7;
  const idxKgSto = colKgSto >= 0 ? colKgSto : 8;
  const idxAddSto = colAddSto >= 0 ? colAddSto : 9;
  const idxKgAddSto = colKgAddSto >= 0 ? colKgAddSto : 10;
  const idxKgDiff = colKgDiff >= 0 ? colKgDiff : 11;
  const idxDiffQty = colDiffQty >= 0 ? colDiffQty : 12;
  const idxQtyIn = colQtyIn >= 0 ? colQtyIn : 13;
  const idxKgIn = colKgIn >= 0 ? colKgIn : 14;
  const idxQtyOut = colQtyOut >= 0 ? colQtyOut : 15;
  const idxKgOut = colKgOut >= 0 ? colKgOut : 16;
  const idxSapFinal = colSapFinal >= 0 ? colSapFinal : 17;
  const idxActualFinal = colActualFinal >= 0 ? colActualFinal : 18;
  const idxDiffFinal = colDiffFinal >= 0 ? colDiffFinal : 19;
  const idxDesc = colDesc >= 0 ? colDesc : 21;
  const idxRemarks = colRemarks >= 0 ? colRemarks : 22;

  const dataRows = headerIndex >= 0 ? rawRows.slice(headerIndex + 1) : rawRows;
  const result: StockOpnameItem[] = [];

  for (let i = 0; i < dataRows.length; i++) {
    const r = dataRows[i];
    if (!Array.isArray(r) || r.length < 4) continue;

    // Bersihkan nilai cell
    const cellVal = (idx: number): string => (r[idx] !== null && r[idx] !== undefined ? String(r[idx]).trim() : '');

    // Cek kolom Material & Batch tidak kosong
    const rawMaterial = cellVal(idxMaterial) || cellVal(3) || cellVal(2);
    const rawBatch = cellVal(idxBatch) || cellVal(4) || cellVal(3);
    const rawSloc = cellVal(idxSloc) || cellVal(2) || cellVal(1) || '5A01';
    const rawPlant = cellVal(idxPlant) || cellVal(1) || '1105';
    const rawLabelId = cellVal(idxLabel) || `LBL-${i + 1}`;

    if (!rawMaterial && !rawBatch) continue;
    const lowerMat = rawMaterial.toLowerCase();
    if (lowerMat === 'material' || lowerMat === 'plant' || lowerMat === 'kode material') continue;

    const sapInitialQty = parseSapNumber(r[idxSapInit]);
    const sapEomWeight = parseSapWeight(r[idxSapEom]);
    const qtySTO = parseSapNumber(r[idxQtySto]);
    const kgSTO = parseSapWeight(r[idxKgSto]);
    const additionalSTO = parseSapNumber(r[idxAddSto]);
    const kgAdditionalSTO = parseSapWeight(r[idxKgAddSto]);
    const kgDiff = parseSapWeight(r[idxKgDiff]);
    const differencesQty = parseSapNumber(r[idxDiffQty]);
    const qtyIn = parseSapNumber(r[idxQtyIn]);
    const kgIn = parseSapWeight(r[idxKgIn]);
    const qtyOut = parseSapNumber(r[idxQtyOut]);
    const kgOut = parseSapWeight(r[idxKgOut]);
    const sapFinalQty = r[idxSapFinal] !== undefined ? parseSapNumber(r[idxSapFinal]) : sapInitialQty;
    const actualFinalQty = r[idxActualFinal] !== undefined ? parseSapNumber(r[idxActualFinal]) : qtySTO + additionalSTO;

    // Deviasi Actual vs Stock SAP:
    // Actual > SAP -> Surplus (+)
    // Actual < SAP -> Defisit (-)
    // Actual === SAP -> Sesuai (0)
    const differencesFinalQty = actualFinalQty - sapFinalQty;

    let status: STODifferenceStatus = 'SESUAI';
    let diffSign = '(0)';
    if (differencesFinalQty < 0) {
      status = 'SELISIH_MINUS';
      diffSign = '(-)';
    } else if (differencesFinalQty > 0) {
      status = 'SELISIH_PLUS';
      diffSign = '(+)';
    }

    const rawDesc = cellVal(idxDesc);
    const materialType = classifySTOMaterial(rawMaterial, rawDesc, rawSloc);
    const isCoilStrip = materialType === 'COIL' || materialType === 'STRIP';
    const gudang = normalizeSLocGudang(rawSloc, materialType);
    const uom = sapEomWeight > 0 ? 'Ton' : (isCoilStrip ? 'Roll' : 'Btg');

    // Estimasi KG / Ton selisih final (konsisten: bernilai negatif jika defisit, positif jika surplus)
    let kgDiffFinal = 0;
    if (differencesFinalQty !== 0) {
      if (kgDiff !== 0) {
        // Kolom KG Difference di SAP dihitung SAP - Actual, sehingga dibalik untuk Actual - SAP
        kgDiffFinal = -kgDiff;
      } else if (sapInitialQty !== 0 && sapEomWeight !== 0) {
        kgDiffFinal = (differencesFinalQty / Math.abs(sapInitialQty)) * sapEomWeight;
      } else if (qtySTO > 0 && kgSTO > 0) {
        kgDiffFinal = differencesFinalQty * (kgSTO / qtySTO);
      } else if (qtyIn > 0 && kgIn > 0) {
        kgDiffFinal = differencesFinalQty * (kgIn / qtyIn);
      } else if (qtyOut > 0 && kgOut > 0) {
        kgDiffFinal = differencesFinalQty * (kgOut / qtyOut);
      } else if (!isCoilStrip) {
        kgDiffFinal = differencesFinalQty * 2.5;
      }
    }
    // Pastikan tanda kgDiffFinal selalu konsisten dengan differencesFinalQty
    if (differencesFinalQty < 0 && kgDiffFinal > 0) {
      kgDiffFinal = -kgDiffFinal;
    } else if (differencesFinalQty > 0 && kgDiffFinal < 0) {
      kgDiffFinal = Math.abs(kgDiffFinal);
    } else if (differencesFinalQty === 0) {
      kgDiffFinal = 0;
    }
    const tonDiffFinal = kgDiffFinal / 1000;
    const defaultLabel = materialType === 'COIL' ? 'Coil' : materialType === 'STRIP' ? 'Strip' : 'Pipa';
    const desc = rawDesc || `${defaultLabel} Spindo ${rawMaterial}`;
    const ukuran = isCoilStrip
      ? (desc.match(/(\d+[.,]?\d*)\s*x\s*(\d+[.,]?\d*)/i)?.[0].trim() || '-')
      : extractPipeUkuran(rawMaterial, desc);

    result.push({
      id: `sto-${rawSloc}-${rawMaterial}-${rawBatch}-${i}`,
      labelId: rawLabelId,
      plant: rawPlant,
      sloc: rawSloc.toUpperCase(),
      gudang,
      material: rawMaterial.toUpperCase(),
      materialDescription: desc,
      materialType,
      ukuran,
      batch: rawBatch.toUpperCase(),
      sapInitialQty,
      uom,
      qtySTO,
      kgSTO,
      additionalSTO,
      kgAdditionalSTO,
      kgDifference: kgDiff,
      differencesQty,
      qtyIn,
      kgIn,
      qtyOut,
      kgOut,
      sapFinalQty,
      actualFinalQty,
      differencesFinalQty,
      diffSign,
      kgDiffFinal,
      tonDiffFinal,
      status,
      remarks: cellVal(idxRemarks) || '',
    });
  }

  return result;
}

/**
 * Helper untuk menghitung berat dan tonase item STO secara presisi
 * Menggunakan berat per batang riil dari file (KG STO / Qty STO, KG Difference, atau Mutasi)
 * bukan fallback statis 0.05 Ton (50 kg) yang mendistorsi gudang pipa kecil.
 */
export function getItemWeights(item: StockOpnameItem): {
  unitWeightKg: number;
  actualWeightKg: number;
  sapWeightKg: number;
  actualTon: number;
  sapTon: number;
  diffTon: number;
} {
  // 1. Dapatkan berat satuan (kg/pcs) dari data yang tersedia
  let unitWeightKg = 0;
  if (item.qtySTO > 0 && item.kgSTO > 0) {
    unitWeightKg = item.kgSTO / item.qtySTO;
  } else if (item.sapInitialQty > 0 && (item.kgSTO + item.kgDifference) > 0) {
    unitWeightKg = (item.kgSTO + item.kgDifference) / item.sapInitialQty;
  } else if (item.differencesQty !== 0 && item.kgDifference !== 0) {
    unitWeightKg = Math.abs(item.kgDifference / item.differencesQty);
  } else if (item.qtyIn > 0 && item.kgIn > 0) {
    unitWeightKg = item.kgIn / item.qtyIn;
  } else if (item.qtyOut > 0 && item.kgOut > 0) {
    unitWeightKg = item.kgOut / item.qtyOut;
  }

  // 2. Hitung berat Actual (KG)
  let actualWeightKg = 0;
  if (item.kgSTO > 0 || item.kgAdditionalSTO > 0 || item.kgIn > 0 || item.kgOut > 0) {
    actualWeightKg = (item.kgSTO + item.kgAdditionalSTO) + item.kgIn - item.kgOut;
  } else if (unitWeightKg > 0) {
    actualWeightKg = item.actualFinalQty * unitWeightKg;
  }

  // 3. Hitung berat SAP (KG)
  let sapWeightKg = 0;
  if (item.kgDifference !== 0 || item.kgSTO > 0) {
    const sapInitialKg = (item.kgSTO + item.kgAdditionalSTO) + item.kgDifference;
    sapWeightKg = sapInitialKg + item.kgIn - item.kgOut;
  } else if (unitWeightKg > 0) {
    sapWeightKg = item.sapFinalQty * unitWeightKg;
  }

  // 4. Hitung selisih berat (Actual - SAP)
  let diffWeightKg = 0;
  if (item.differencesFinalQty === 0) {
    diffWeightKg = 0;
    if (actualWeightKg > 0 && sapWeightKg === 0) sapWeightKg = actualWeightKg;
    if (sapWeightKg > 0 && actualWeightKg === 0) actualWeightKg = sapWeightKg;
  } else {
    diffWeightKg = actualWeightKg - sapWeightKg;
  }

  const actualTon = Math.abs(actualWeightKg) / 1000;
  const sapTon = Math.abs(sapWeightKg) / 1000;
  let diffTon = item.tonDiffFinal !== undefined && item.tonDiffFinal !== 0 ? item.tonDiffFinal : (diffWeightKg / 1000);

  // Pastikan diffTon selalu selaras dengan status dan differencesFinalQty
  if (item.differencesFinalQty < 0 && diffTon > 0) {
    diffTon = -diffTon;
  } else if (item.differencesFinalQty > 0 && diffTon < 0) {
    diffTon = Math.abs(diffTon);
  } else if (item.differencesFinalQty === 0) {
    diffTon = 0;
  }

  return { unitWeightKg, actualWeightKg, sapWeightKg, actualTon, sapTon, diffTon };
}

/**
 * Normalisasi item STO agar selalu memenuhi aturan deviasi fisik vs sistem SAP:
 * 1. differencesFinalQty = actualFinalQty - sapFinalQty
 * 2. status:
 *    - actualFinalQty < sapFinalQty -> 'SELISIH_MINUS' (Defisit / Kurang)
 *    - actualFinalQty > sapFinalQty -> 'SELISIH_PLUS' (Surplus / Lebih)
 *    - actualFinalQty === sapFinalQty -> 'SESUAI' (Cocok / Nol)
 * 3. diffSign: '(-)' jika minus, '(+)' jika plus, '(0)' jika sesuai
 * 4. Tanda kgDiffFinal & tonDiffFinal selaras dengan differencesFinalQty
 */
export function normalizeStockOpnameItem(item: StockOpnameItem): StockOpnameItem {
  const actualFinalQty = item.actualFinalQty !== undefined ? item.actualFinalQty : (item.qtySTO + item.additionalSTO);
  const sapFinalQty = item.sapFinalQty !== undefined ? item.sapFinalQty : item.sapInitialQty;
  const differencesFinalQty =
    item.useExplicitDiff && item.differencesFinalQty !== undefined
      ? item.differencesFinalQty
      : actualFinalQty - sapFinalQty;

  let status: STODifferenceStatus = 'SESUAI';
  let diffSign = '(0)';
  if (differencesFinalQty < 0) {
    status = 'SELISIH_MINUS';
    diffSign = '(-)';
  } else if (differencesFinalQty > 0) {
    status = 'SELISIH_PLUS';
    diffSign = '(+)';
  }

  let kgDiffFinal = item.kgDiffFinal;
  if (differencesFinalQty === 0) {
    kgDiffFinal = 0;
  } else if (kgDiffFinal === 0 && item.kgDifference !== 0) {
    kgDiffFinal = -item.kgDifference;
  }

  if (differencesFinalQty < 0 && kgDiffFinal > 0) {
    kgDiffFinal = -kgDiffFinal;
  } else if (differencesFinalQty > 0 && kgDiffFinal < 0) {
    kgDiffFinal = Math.abs(kgDiffFinal);
  } else if (differencesFinalQty === 0) {
    kgDiffFinal = 0;
  }

  const tonDiffFinal = kgDiffFinal / 1000;
  const isSubcont = isSubcontSTOItem(item);
  const detectedType = item.materialType ?? classifySTOMaterial(item.material, item.materialDescription, item.sloc);
  const materialType: STOMaterialType =
    isSubcont && !item.materialType && item.uom !== 'LT' && detectedType === 'PIPE'
      ? 'COIL'
      : detectedType;
  const isCoilStrip = materialType === 'COIL' || materialType === 'STRIP';
  const gudang = isSubcont
    ? item.gudang
    : isCoilStrip
    ? normalizeSLocGudang(item.sloc, materialType)
    : item.gudang;
  const materialDescription =
    isCoilStrip && isSyntheticPipeDescription(item.materialDescription || '', item.material)
      ? `${materialType === 'COIL' ? 'Coil' : 'Strip'} Spindo ${item.material}`
      : item.materialDescription;
  const uom = isCoilStrip && item.uom === 'Btg' ? 'Roll' : item.uom;
  const ukuran =
    isCoilStrip && /^L:\s*[\d.]+\s*cm$/i.test(String(item.ukuran || '').trim())
      ? '-'
      : item.ukuran;

  return {
    ...item,
    gudang,
    materialDescription,
    materialType,
    isSubcont: isSubcont ? true : item.isSubcont,
    uom,
    ukuran,
    actualFinalQty,
    sapFinalQty,
    differencesFinalQty,
    diffSign,
    status,
    kgDiffFinal,
    tonDiffFinal,
  };
}

/**
 * Hitung ringkasan statistik KPI Stock Opname
 */
export function calculateSTOSummary(items: StockOpnameItem[]): StockOpnameSummary {
  const totalItems = items.length;
  let matchingItems = 0;
  let minusItems = 0;
  let plusItems = 0;
  let totalSapQty = 0;
  let totalActualQty = 0;
  let totalSapTon = 0;
  let totalActualTon = 0;
  let totalMinusTon = 0;
  let totalPlusTon = 0;

  for (const item of items) {
    totalSapQty += item.sapFinalQty;
    totalActualQty += item.actualFinalQty;

    const weights = getItemWeights(item);
    totalSapTon += weights.sapTon;
    totalActualTon += weights.actualTon;

    if (item.status === 'SESUAI') {
      matchingItems++;
    } else if (item.status === 'SELISIH_MINUS') {
      minusItems++;
      totalMinusTon += Math.abs(weights.diffTon);
    } else if (item.status === 'SELISIH_PLUS') {
      plusItems++;
      totalPlusTon += Math.abs(weights.diffTon);
    }
  }

  const accuracyRate = totalItems > 0 ? (matchingItems / totalItems) * 100 : 0;
  const netVarianceQty = totalActualQty - totalSapQty;
  const netVarianceTon = totalActualTon - totalSapTon;

  return {
    totalItems,
    matchingItems,
    minusItems,
    plusItems,
    accuracyRate,
    totalSapQty,
    totalActualQty,
    netVarianceQty,
    totalSapTon,
    totalActualTon,
    netVarianceTon,
    totalMinusTon,
    totalPlusTon,
  };
}

/**
 * Hitung tabel Resume STO sesuai format laporan resmi SPINDO:
 * 3 baris status (Sel. Minus, Sel. Over, Sesuai) + GRAND TOTAL (selisih absolut) + AKURASI (ITEM, PCS, KG).
 */
export function calculateSTOResumeTable(items: StockOpnameItem[]): StockOpnameResumeTable {
  const minusRow: StockOpnameResumeRow = {
    status: 'SELISIH_MINUS',
    label: 'Sel. Minus',
    itemCount: 0,
    sapQty: 0,
    sapKg: 0,
    stoQty: 0,
    stoKg: 0,
    diffQty: 0,
    diffKg: 0,
  };
  const overRow: StockOpnameResumeRow = {
    status: 'SELISIH_PLUS',
    label: 'Sel. Over',
    itemCount: 0,
    sapQty: 0,
    sapKg: 0,
    stoQty: 0,
    stoKg: 0,
    diffQty: 0,
    diffKg: 0,
  };
  const sesuaiRow: StockOpnameResumeRow = {
    status: 'SESUAI',
    label: 'Sesuai',
    itemCount: 0,
    sapQty: 0,
    sapKg: 0,
    stoQty: 0,
    stoKg: 0,
    diffQty: 0,
    diffKg: 0,
  };

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const sapQty = Number(item.sapFinalQty) || 0;
    const stoQty = Number(item.actualFinalQty) || 0;
    const weights = getItemWeights(item);
    const sapKg = Math.abs(weights.sapWeightKg);
    const stoKg = Math.abs(weights.actualWeightKg);

    const target =
      item.status === 'SELISIH_MINUS'
        ? minusRow
        : item.status === 'SELISIH_PLUS'
        ? overRow
        : sesuaiRow;

    target.itemCount += 1;
    target.sapQty += sapQty;
    target.sapKg += sapKg;
    target.stoQty += stoQty;
    target.stoKg += stoKg;

    if (item.status !== 'SESUAI') {
      const diffQty = Math.abs(
        item.differencesFinalQty !== undefined ? item.differencesFinalQty : stoQty - sapQty
      );
      const diffKg =
        sapKg > 0 || stoKg > 0
          ? Math.abs(stoKg - sapKg)
          : Math.abs(weights.diffTon * 1000);
      target.diffQty += diffQty;
      target.diffKg += diffKg;
    }
  }

  const rows: [StockOpnameResumeRow, StockOpnameResumeRow, StockOpnameResumeRow] = [
    minusRow,
    overRow,
    sesuaiRow,
  ];

  const grandTotal = {
    itemCount: minusRow.itemCount + overRow.itemCount + sesuaiRow.itemCount,
    sapQty: minusRow.sapQty + overRow.sapQty + sesuaiRow.sapQty,
    sapKg: minusRow.sapKg + overRow.sapKg + sesuaiRow.sapKg,
    stoQty: minusRow.stoQty + overRow.stoQty + sesuaiRow.stoQty,
    stoKg: minusRow.stoKg + overRow.stoKg + sesuaiRow.stoKg,
    diffQty: minusRow.diffQty + overRow.diffQty,
    diffKg: minusRow.diffKg + overRow.diffKg,
  };

  const itemPct =
    grandTotal.itemCount > 0 ? (sesuaiRow.itemCount / grandTotal.itemCount) * 100 : 0;
  const qtyPct =
    grandTotal.sapQty > 0
      ? Math.max(0, (1 - grandTotal.diffQty / grandTotal.sapQty) * 100)
      : grandTotal.itemCount > 0 && grandTotal.diffQty === 0
      ? 100
      : 0;
  const kgPct =
    grandTotal.sapKg > 0
      ? Math.max(0, (1 - grandTotal.diffKg / grandTotal.sapKg) * 100)
      : grandTotal.itemCount > 0 && grandTotal.diffKg === 0
      ? 100
      : 0;

  return {
    rows,
    grandTotal,
    accuracy: {
      itemPct,
      qtyPct,
      kgPct,
    },
  };
}

/**
 * Hitung ringkasan STO per Gudang (Gd.01 - Gd.14)
 */
export function calculateSTOGudangRecap(items: StockOpnameItem[]): StockOpnameGudangRecap[] {
  const map = new Map<string, {
    matchingCount: number;
    minusCount: number;
    plusCount: number;
    sapQty: number;
    actualQty: number;
    sapTon: number;
    actualTon: number;
    varianceTon: number;
    matchingTon: number;
    minusTon: number;
    plusTon: number;
    matchingQty: number;
    minusQty: number;
    plusQty: number;
    sapItemCount: number;
    actualItemCount: number;
  }>();

  // Inisialisasi seluruh gudang Spindo
  for (const g of ALL_SPINDO_GUDANGS) {
    map.set(g, {
      matchingCount: 0,
      minusCount: 0,
      plusCount: 0,
      sapQty: 0,
      actualQty: 0,
      sapTon: 0,
      actualTon: 0,
      varianceTon: 0,
      matchingTon: 0,
      minusTon: 0,
      plusTon: 0,
      matchingQty: 0,
      minusQty: 0,
      plusQty: 0,
      sapItemCount: 0,
      actualItemCount: 0,
    });
  }

  for (const item of items) {
    let entry = map.get(item.gudang);
    if (!entry) {
      entry = {
        matchingCount: 0,
        minusCount: 0,
        plusCount: 0,
        sapQty: 0,
        actualQty: 0,
        sapTon: 0,
        actualTon: 0,
        varianceTon: 0,
        matchingTon: 0,
        minusTon: 0,
        plusTon: 0,
        matchingQty: 0,
        minusQty: 0,
        plusQty: 0,
        sapItemCount: 0,
        actualItemCount: 0,
      };
      map.set(item.gudang, entry);
    }

    const weights = getItemWeights(item);
    const diffTon = Math.abs(weights.diffTon);
    const diffQty = Math.abs(item.differencesFinalQty);

    if (item.status === 'SESUAI') {
      entry.matchingCount++;
      entry.matchingQty += item.actualFinalQty;
      entry.matchingTon += weights.actualTon;
    } else if (item.status === 'SELISIH_MINUS') {
      entry.minusCount++;
      entry.minusQty += diffQty;
      entry.minusTon += diffTon;
    } else if (item.status === 'SELISIH_PLUS') {
      entry.plusCount++;
      entry.plusQty += diffQty;
      entry.plusTon += diffTon;
    }

    entry.sapQty += item.sapFinalQty;
    entry.actualQty += item.actualFinalQty;

    if (item.sapFinalQty !== 0 || item.sapInitialQty > 0) {
      entry.sapItemCount++;
    }
    if (item.actualFinalQty !== 0 || item.qtySTO > 0 || item.additionalSTO > 0) {
      entry.actualItemCount++;
    }

    entry.actualTon += weights.actualTon;
    entry.sapTon += weights.sapTon;
    entry.varianceTon += weights.diffTon;
  }

  const result: StockOpnameGudangRecap[] = [];
  for (const [gudang, val] of map.entries()) {
    const totalCount = val.matchingCount + val.minusCount + val.plusCount;
    result.push({
      gudang,
      itemCount: totalCount,
      matchingCount: val.matchingCount,
      minusCount: val.minusCount,
      plusCount: val.plusCount,
      accuracyRate: totalCount > 0 ? (val.matchingCount / totalCount) * 100 : 100,
      sapQty: val.sapQty,
      actualQty: val.actualQty,
      varianceQty: val.actualQty - val.sapQty,
      sapTon: val.sapTon,
      actualTon: val.actualTon,
      varianceTon: val.varianceTon,
      matchingTon: val.matchingTon,
      minusTon: val.minusTon,
      plusTon: val.plusTon,
      matchingQty: val.matchingQty,
      minusQty: val.minusQty,
      plusQty: val.plusQty,
      sapItemCount: val.sapItemCount,
      actualItemCount: val.actualItemCount,
    });
  }

  return result.sort((a, b) => a.gudang.localeCompare(b.gudang));
}

/**
 * Hitung ringkasan STO per SLoc
 */
export function calculateSTOSLocRecap(items: StockOpnameItem[]): StockOpnameSLocRecap[] {
  const map = new Map<string, {
    gudang: string;
    matchingCount: number;
    minusCount: number;
    plusCount: number;
    varianceQty: number;
    varianceTon: number;
    minusQty: number;
    plusQty: number;
    minusTon: number;
    plusTon: number;
    matchingQty: number;
    matchingTon: number;
    sapQty: number;
    actualQty: number;
    sapTon: number;
    actualTon: number;
    sapItemCount: number;
    actualItemCount: number;
  }>();

  for (const item of items) {
    const key = item.sloc;
    let entry = map.get(key);
    if (!entry) {
      entry = {
        gudang: item.gudang,
        matchingCount: 0,
        minusCount: 0,
        plusCount: 0,
        varianceQty: 0,
        varianceTon: 0,
        minusQty: 0,
        plusQty: 0,
        minusTon: 0,
        plusTon: 0,
        matchingQty: 0,
        matchingTon: 0,
        sapQty: 0,
        actualQty: 0,
        sapTon: 0,
        actualTon: 0,
        sapItemCount: 0,
        actualItemCount: 0,
      };
      map.set(key, entry);
    }

    const weights = getItemWeights(item);
    const diffTon = Math.abs(weights.diffTon);
    const diffQty = Math.abs(item.differencesFinalQty);

    if (item.status === 'SESUAI') {
      entry.matchingCount++;
      entry.matchingQty += item.actualFinalQty;
      entry.matchingTon += weights.actualTon;
    } else if (item.status === 'SELISIH_MINUS') {
      entry.minusCount++;
      entry.minusQty += diffQty;
      entry.minusTon += diffTon;
    } else if (item.status === 'SELISIH_PLUS') {
      entry.plusCount++;
      entry.plusQty += diffQty;
      entry.plusTon += diffTon;
    }

    if (item.sapFinalQty !== 0 || item.sapInitialQty > 0) entry.sapItemCount++;
    if (item.actualFinalQty !== 0 || item.qtySTO > 0 || item.additionalSTO > 0) entry.actualItemCount++;

    entry.varianceQty += item.differencesFinalQty;
    entry.varianceTon += weights.diffTon;
    entry.sapQty += item.sapFinalQty;
    entry.actualQty += item.actualFinalQty;
    entry.actualTon += weights.actualTon;
    entry.sapTon += weights.sapTon;
  }

  const result: StockOpnameSLocRecap[] = [];
  for (const [sloc, val] of map.entries()) {
    const totalCount = val.matchingCount + val.minusCount + val.plusCount;
    result.push({
      sloc,
      gudang: val.gudang,
      itemCount: totalCount,
      matchingCount: val.matchingCount,
      minusCount: val.minusCount,
      plusCount: val.plusCount,
      accuracyRate: totalCount > 0 ? (val.matchingCount / totalCount) * 100 : 100,
      varianceQty: val.varianceQty,
      varianceTon: val.varianceTon,
      minusQty: val.minusQty,
      plusQty: val.plusQty,
      minusTon: val.minusTon,
      plusTon: val.plusTon,
      matchingQty: val.matchingQty,
      matchingTon: val.matchingTon,
      sapQty: val.sapQty,
      actualQty: val.actualQty,
      sapTon: val.sapTon,
      actualTon: val.actualTon,
      sapItemCount: val.sapItemCount,
      actualItemCount: val.actualItemCount,
    });
  }

  // Urutkan berdasarkan total selisih tonase/kuantitas terbesar
  return result.sort((a, b) => (b.minusTon + b.plusTon) - (a.minusTon + a.plusTon) || Math.abs(b.varianceQty) - Math.abs(a.varianceQty));
}

function buildSTOMetrics(subset: StockOpnameItem[]): StockOpnamePeriodMetrics {
  const summary = calculateSTOSummary(subset);
  const gudangs = calculateSTOGudangRecap(subset);

  let sapItems = 0;
  let actualItems = 0;
  for (const g of gudangs) {
    sapItems += g.sapItemCount ?? 0;
    actualItems += g.actualItemCount ?? 0;
  }

  const gudangBreakdown: NonNullable<StockOpnamePeriodMetrics['gudangBreakdown']> = {};
  for (const g of gudangs) {
    gudangBreakdown[g.gudang] = {
      itemCount: g.itemCount,
      matchingCount: g.matchingCount,
      accuracyRate: Number(g.accuracyRate.toFixed(1)),
      sapQty: g.sapQty,
      actualQty: g.actualQty,
      sapTon: Number(g.sapTon.toFixed(2)),
      actualTon: Number(g.actualTon.toFixed(2)),
      varianceTon: Number(g.varianceTon.toFixed(2)),
    };
  }

  return {
    totalItems: summary.totalItems,
    matchingCount: summary.matchingItems,
    minusCount: summary.minusItems,
    plusCount: summary.plusItems,
    accuracyRate: Number(summary.accuracyRate.toFixed(1)),
    sapQty: summary.totalSapQty,
    actualQty: summary.totalActualQty,
    varianceQty: summary.netVarianceQty,
    sapTon: Number(summary.totalSapTon.toFixed(2)),
    actualTon: Number(summary.totalActualTon.toFixed(2)),
    varianceTon: Number(summary.netVarianceTon.toFixed(2)),
    sapItemCount: sapItems,
    actualItemCount: actualItems,
    gudangBreakdown,
  };
}

/**
 * Hitung ringkasan STO per Periode (untuk grafik tren & komparasi antar periode/snapshot)
 */
export function calculateSTOPeriodSummary(
  items: StockOpnameItem[],
  periodKey: string,
  lastUpdated: string,
  customLabel?: string
): StockOpnamePeriodSummary {
  const normalized = items.map(normalizeStockOpnameItem);
  const allMetrics = buildSTOMetrics(normalized);

  const pipeItems: StockOpnameItem[] = [];
  const coilStripItems: StockOpnameItem[] = [];
  const gudangItems: StockOpnameItem[] = [];
  const gudangPipeItems: StockOpnameItem[] = [];
  const gudangCoilItems: StockOpnameItem[] = [];
  const subcontItems: StockOpnameItem[] = [];
  const subcontPipeItems: StockOpnameItem[] = [];
  const subcontCoilItems: StockOpnameItem[] = [];

  for (let i = 0; i < normalized.length; i++) {
    const item = normalized[i];
    const isCoil = isCoilOrStripSTOItem(item);
    const isSub = isSubcontSTOItem(item);

    if (isCoil) coilStripItems.push(item);
    else pipeItems.push(item);

    if (isSub) {
      subcontItems.push(item);
      if (isCoil) subcontCoilItems.push(item);
      else subcontPipeItems.push(item);
    } else {
      gudangItems.push(item);
      if (isCoil) gudangCoilItems.push(item);
      else gudangPipeItems.push(item);
    }
  }

  // Format label periode: "17 Sep 2026", "19 Jul 2026", dst.
  let label = customLabel || '';
  if (!label) {
    const match = periodKey.match(/snap_(\d{4})-(\d{2})-(\d{2})/);
    if (match) {
      const [, yr, mo, da] = match;
      const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
      const monthName = months[parseInt(mo, 10) - 1] || mo;
      label = `${parseInt(da, 10)} ${monthName} ${yr}`;
    } else if (lastUpdated) {
      const parts = lastUpdated.split(/[/, ]/);
      if (parts.length >= 3) {
        const [d, m, y] = parts;
        const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
        const monthName = months[parseInt(m, 10) - 1] || m;
        if (y && monthName) label = `${d} ${monthName} ${y}`;
      }
    }
    if (!label) label = periodKey.replace('snap_', '');
  }

  return {
    periodKey,
    label,
    lastUpdated,
    ...allMetrics,
    byCategory: {
      PIPE: buildSTOMetrics(pipeItems),
      COIL_STRIP: buildSTOMetrics(coilStripItems),
    },
    byScope: {
      gudang: {
        ...buildSTOMetrics(gudangItems),
        byCategory: {
          PIPE: buildSTOMetrics(gudangPipeItems),
          COIL_STRIP: buildSTOMetrics(gudangCoilItems),
        },
      },
      subcont: {
        ...buildSTOMetrics(subcontItems),
        byCategory: {
          PIPE: buildSTOMetrics(subcontPipeItems),
          COIL_STRIP: buildSTOMetrics(subcontCoilItems),
        },
      },
    },
  };
}

/**
 * Data dummy dinonaktifkan (kosong).
 */
export function generateMockStockOpnameData(): StockOpnameItem[] {
  return [];
}
