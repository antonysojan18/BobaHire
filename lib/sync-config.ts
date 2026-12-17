import { supabase } from '@/lib/supabase';

export interface RoleSheetConfig {
  sheetUrl: string;
  autoSync: boolean;
  lastSyncTime?: string | null;
  lastSyncCount?: number;
}

export interface UniversalSyncSettings {
  isPaused: boolean;
  autoSyncInterval: number; // in seconds
  selectedRole: string;
  sheets: {
    'HR Executive': RoleSheetConfig;
    'Pastry Chef': RoleSheetConfig;
    'Barista': RoleSheetConfig;
    'General Manager': RoleSheetConfig;
    'Cafe Staff': RoleSheetConfig;
    [key: string]: RoleSheetConfig;
  };
  lastGlobalSyncTime?: string | null;
  activeSyncLock?: {
    role: string;
    lockedUntil: number;
  } | null;
}

export const DEFAULT_SYNC_SETTINGS: UniversalSyncSettings = {
  isPaused: false,
  autoSyncInterval: 5,
  selectedRole: 'HR Executive',
  sheets: {
    'HR Executive': {
      sheetUrl: '',
      autoSync: false,
      lastSyncTime: null,
      lastSyncCount: 0,
    },
    'Pastry Chef': {
      sheetUrl: '',
      autoSync: false,
      lastSyncTime: null,
      lastSyncCount: 0,
    },
    'Barista': {
      sheetUrl: '',
      autoSync: false,
      lastSyncTime: null,
      lastSyncCount: 0,
    },
    'General Manager': {
      sheetUrl: '',
      autoSync: false,
      lastSyncTime: null,
      lastSyncCount: 0,
    },
    'Cafe Staff': {
      sheetUrl: '',
      autoSync: false,
      lastSyncTime: null,
      lastSyncCount: 0,
    },
  },
};

export const SYSTEM_CONFIG_EMAIL = '__system_sync_config__@bobahire.internal';
export const SYSTEM_CONFIG_ID = '00000000-0000-4000-8000-000000000001';

/**
 * Normalizes a pasted Google Sheet URL and strips accidental double-pasted URLs
 */
export function cleanSheetUrl(url: string): string {
  const trimmed = String(url || '').trim();
  if (!trimmed) return '';
  const secondHttp = trimmed.indexOf('https://', 8);
  if (secondHttp !== -1) {
    return trimmed.slice(0, secondHttp).trim();
  }
  return trimmed;
}

/**
 * Retrieve universal sync settings from Supabase (shared across all devices)
 */
export async function getUniversalSyncSettings(): Promise<UniversalSyncSettings> {
  try {
    const { data, error } = await supabase
      .from('candidates')
      .select('id, questionnaire_data, created_at')
      .eq('email', SYSTEM_CONFIG_EMAIL)
      .order('created_at', { ascending: false });

    if (error || !data || data.length === 0) {
      return DEFAULT_SYNC_SETTINGS;
    }

    // Prefer deterministic SYSTEM_CONFIG_ID if it exists, otherwise pick the latest row with a sheetUrl or newest row
    const canonicalRow =
      data.find((r) => r.id === SYSTEM_CONFIG_ID) ||
      data.find((r) => {
        const sheets = r.questionnaire_data?.sheets || {};
        return Object.values(sheets).some((s: any) => s?.sheetUrl?.trim());
      }) ||
      data[0];

    const saved = canonicalRow?.questionnaire_data || {};
    const mergedSheets: UniversalSyncSettings['sheets'] = {
      ...DEFAULT_SYNC_SETTINGS.sheets,
      ...(saved.sheets || {}),
    };

    for (const role of Object.keys(mergedSheets)) {
      if (mergedSheets[role]?.sheetUrl) {
        mergedSheets[role] = {
          ...mergedSheets[role],
          sheetUrl: cleanSheetUrl(mergedSheets[role].sheetUrl),
        };
      }
    }

    return {
      isPaused: typeof saved.isPaused === 'boolean' ? saved.isPaused : DEFAULT_SYNC_SETTINGS.isPaused,
      autoSyncInterval: Number(saved.autoSyncInterval) || DEFAULT_SYNC_SETTINGS.autoSyncInterval,
      selectedRole: saved.selectedRole || DEFAULT_SYNC_SETTINGS.selectedRole,
      sheets: mergedSheets,
      lastGlobalSyncTime: saved.lastGlobalSyncTime || null,
      activeSyncLock: saved.activeSyncLock || null,
    };
  } catch (err) {
    console.error('Failed to get universal sync settings:', err);
    return DEFAULT_SYNC_SETTINGS;
  }
}

export interface SyncSettingsPayload extends Partial<UniversalSyncSettings> {
  clearRole?: string;
  roleUpdate?: {
    role: string;
    sheetUrl?: string;
    autoSync?: boolean;
    lastSyncTime?: string | null;
    lastSyncCount?: number;
  };
}

/**
 * Update universal sync settings in Supabase so changes reflect identically on all devices
 */
export async function updateUniversalSyncSettings(
  partial: SyncSettingsPayload
): Promise<UniversalSyncSettings> {
  const current = await getUniversalSyncSettings();

  const updatedSheets = { ...current.sheets };

  if (partial.sheets) {
    for (const [r, cfg] of Object.entries(partial.sheets)) {
      updatedSheets[r] = {
        ...(updatedSheets[r] || { autoSync: false, lastSyncTime: null, lastSyncCount: 0 }),
        ...cfg,
        ...(cfg.sheetUrl !== undefined ? { sheetUrl: cleanSheetUrl(cfg.sheetUrl) } : {}),
      };
    }
  }

  if (partial.roleUpdate?.role) {
    const r = partial.roleUpdate.role;
    updatedSheets[r] = {
      ...(updatedSheets[r] || { autoSync: false, lastSyncTime: null, lastSyncCount: 0 }),
      ...(partial.roleUpdate.sheetUrl !== undefined
        ? { sheetUrl: cleanSheetUrl(partial.roleUpdate.sheetUrl) }
        : {}),
      ...(partial.roleUpdate.autoSync !== undefined ? { autoSync: partial.roleUpdate.autoSync } : {}),
      ...(partial.roleUpdate.lastSyncTime !== undefined ? { lastSyncTime: partial.roleUpdate.lastSyncTime } : {}),
      ...(partial.roleUpdate.lastSyncCount !== undefined ? { lastSyncCount: partial.roleUpdate.lastSyncCount } : {}),
    };
  }

  if (partial.clearRole) {
    const r = partial.clearRole;
    updatedSheets[r] = {
      ...(updatedSheets[r] || {}),
      sheetUrl: '',
      autoSync: false,
      lastSyncTime: null,
      lastSyncCount: 0,
    };
  }

  const updated: UniversalSyncSettings = {
    ...current,
    ...(partial.isPaused !== undefined ? { isPaused: partial.isPaused } : {}),
    ...(partial.autoSyncInterval !== undefined ? { autoSyncInterval: partial.autoSyncInterval } : {}),
    ...(partial.selectedRole !== undefined ? { selectedRole: partial.selectedRole } : {}),
    ...(partial.activeSyncLock !== undefined ? { activeSyncLock: partial.activeSyncLock } : {}),
    ...(partial.lastGlobalSyncTime !== undefined ? { lastGlobalSyncTime: partial.lastGlobalSyncTime } : {}),
    sheets: updatedSheets,
  };

  try {
    const { data: existingRows } = await supabase
      .from('candidates')
      .select('id')
      .eq('email', SYSTEM_CONFIG_EMAIL)
      .order('created_at', { ascending: false });

    const targetRow =
      existingRows?.find((r) => r.id === SYSTEM_CONFIG_ID) || existingRows?.[0] || null;

    if (targetRow) {
      const { error: updErr } = await supabase
        .from('candidates')
        .update({
          questionnaire_data: updated,
          status: 'system',
        })
        .eq('id', targetRow.id);

      if (updErr) {
        console.error('Failed to update system config in Supabase:', updErr);
        throw new Error(`Failed to update sync settings in database: ${updErr.message}`);
      }

      // Remove any duplicate system config rows so all devices read the exact same single row
      const extraIds = (existingRows || [])
        .filter((r) => r.id !== targetRow.id)
        .map((r) => r.id);
      if (extraIds.length > 0) {
        await supabase.from('candidates').delete().in('id', extraIds);
      }
    } else {
      const { error: insErr } = await supabase.from('candidates').insert([
        {
          id: SYSTEM_CONFIG_ID,
          name: 'SYSTEM_SYNC_CONFIG',
          email: SYSTEM_CONFIG_EMAIL,
          role: 'SYSTEM',
          status: 'system',
          questionnaire_data: updated,
        },
      ]);
      if (insErr) {
        console.error('Failed to insert system config in Supabase:', insErr);
        throw new Error(`Failed to save sync settings in database: ${insErr.message}`);
      }
    }
  } catch (err) {
    console.error('Failed to update universal sync settings:', err);
    throw err;
  }

  return updated;
}
