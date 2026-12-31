'use client';

import React, { createContext, useContext, useState, useEffect, useRef, useCallback, useMemo } from 'react';

export interface HeaderExportAction {
  label?: string;
  title?: string;
  disabled?: boolean;
  loading?: boolean;
  onExport: () => void | Promise<void>;
}

const HeaderExportValueContext = createContext<HeaderExportAction | null>(null);
const HeaderExportSetterContext = createContext<React.Dispatch<React.SetStateAction<HeaderExportAction | null>> | null>(null);

export const HeaderExportProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [exportAction, setExportAction] = useState<HeaderExportAction | null>(null);
  return (
    <HeaderExportSetterContext.Provider value={setExportAction}>
      <HeaderExportValueContext.Provider value={exportAction}>
        {children}
      </HeaderExportValueContext.Provider>
    </HeaderExportSetterContext.Provider>
  );
};

export function useHeaderExportAction(): HeaderExportAction | null {
  return useContext(HeaderExportValueContext);
}

/**
 * Daftarkan aksi Export Excel milik menu aktif agar tampil otomatis di header Navbar,
 * dan otomatis dibersihkan saat menu unmount.
 */
export function useRegisterHeaderExport(action: HeaderExportAction | null) {
  const setExportAction = useContext(HeaderExportSetterContext);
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

  const memoizedAction = useMemo<HeaderExportAction | null>(() => {
    if (!enabled) return null;
    return {
      label,
      title,
      disabled,
      loading,
      onExport: stableOnExport,
    };
  }, [enabled, label, title, disabled, loading, stableOnExport]);

  useEffect(() => {
    if (!setExportAction) return;
    setExportAction(memoizedAction);
  }, [setExportAction, memoizedAction]);

  useEffect(() => {
    if (!setExportAction) return;
    return () => {
      setExportAction(null);
    };
  }, [setExportAction]);
}
