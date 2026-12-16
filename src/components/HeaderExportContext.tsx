'use client';

import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react';

export interface HeaderExportAction {
  label?: string;
  title?: string;
  disabled?: boolean;
  loading?: boolean;
  onExport: () => void | Promise<void>;
}

interface HeaderExportContextValue {
  exportAction: HeaderExportAction | null;
  setExportAction: (action: HeaderExportAction | null) => void;
}

const HeaderExportContext = createContext<HeaderExportContextValue | null>(null);

export const HeaderExportProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [exportAction, setExportAction] = useState<HeaderExportAction | null>(null);
  return (
    <HeaderExportContext.Provider value={{ exportAction, setExportAction }}>
      {children}
    </HeaderExportContext.Provider>
  );
};

export function useHeaderExportAction(): HeaderExportAction | null {
  const ctx = useContext(HeaderExportContext);
  return ctx?.exportAction ?? null;
}

/**
 * Daftarkan aksi Export Excel milik menu aktif agar tampil otomatis di header Navbar,
 * dan otomatis dibersihkan saat menu unmount.
 */
export function useRegisterHeaderExport(action: HeaderExportAction | null) {
  const ctx = useContext(HeaderExportContext);
  const onExportRef = useRef(action?.onExport);
  onExportRef.current = action?.onExport;

  const stableOnExport = useCallback(() => {
    return onExportRef.current?.();
  }, []);

  const enabled = Boolean(action);
  const label = action?.label;
  const title = action?.title;
  const disabled = action?.disabled;
  const loading = action?.loading;

  useEffect(() => {
    if (!ctx) return;
    if (!enabled) {
      ctx.setExportAction(null);
      return;
    }
    ctx.setExportAction({
      label,
      title,
      disabled,
      loading,
      onExport: stableOnExport,
    });
  }, [ctx, enabled, label, title, disabled, loading, stableOnExport]);

  useEffect(() => {
    if (!ctx) return;
    return () => {
      ctx.setExportAction(null);
    };
  }, [ctx]);
}
