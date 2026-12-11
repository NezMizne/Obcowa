// 責務: 起動時に開くワークスペース設定および最後に開いたワークスペースIDの永続化と整合性管理
import { STORAGE_KEYS } from './storageKeys';

export type StartupMode = 'last' | 'fixed';

export interface StartupSettings {
    mode: StartupMode;
    fixedWorkspaceId: string | null;
    lastWorkspaceId: string | null;
}

function getSafeStorage(): Storage | null {
    if (typeof window === 'undefined' || typeof localStorage === 'undefined') {
        return null;
    }
    return localStorage;
}

export function getStartupMode(): StartupMode {
    const storage = getSafeStorage();
    if (!storage) return 'last';

    try {
        const value = storage.getItem(STORAGE_KEYS.STARTUP_MODE);
        return value === 'fixed' ? 'fixed' : 'last';
    } catch (e) {
        console.error('起動モードの読み込みに失敗しました:', e);
        return 'last';
    }
}

export function setStartupMode(mode: StartupMode): void {
    const storage = getSafeStorage();
    if (!storage) return;

    try {
        storage.setItem(STORAGE_KEYS.STARTUP_MODE, mode);
    } catch (e) {
        console.error('起動モードの保存に失敗しました:', e);
    }
}

export function getStartupWorkspaceId(): string | null {
    const storage = getSafeStorage();
    if (!storage) return null;

    try {
        const value = storage.getItem(STORAGE_KEYS.STARTUP_WORKSPACE_ID);
        return value ? value : null;
    } catch (e) {
        console.error('固定ワークスペースIDの読み込みに失敗しました:', e);
        return null;
    }
}

export function setStartupWorkspaceId(workspaceId: string | null): void {
    const storage = getSafeStorage();
    if (!storage) return;

    try {
        if (workspaceId) {
            storage.setItem(STORAGE_KEYS.STARTUP_WORKSPACE_ID, workspaceId);
        } else {
            storage.removeItem(STORAGE_KEYS.STARTUP_WORKSPACE_ID);
        }
    } catch (e) {
        console.error('固定ワークスペースIDの保存に失敗しました:', e);
    }
}

export function getLastWorkspaceId(): string | null {
    const storage = getSafeStorage();
    if (!storage) return null;

    try {
        const value = storage.getItem(STORAGE_KEYS.LAST_WORKSPACE_ID);
        return value ? value : null;
    } catch (e) {
        console.error('最後に開いたワークスペースIDの読み込みに失敗しました:', e);
        return null;
    }
}

export function setLastWorkspaceId(workspaceId: string | null): void {
    const storage = getSafeStorage();
    if (!storage) return;

    try {
        if (workspaceId) {
            storage.setItem(STORAGE_KEYS.LAST_WORKSPACE_ID, workspaceId);
        } else {
            storage.removeItem(STORAGE_KEYS.LAST_WORKSPACE_ID);
        }
    } catch (e) {
        console.error('最後に開いたワークスペースIDの保存に失敗しました:', e);
    }
}

export function getStartupSettings(): StartupSettings {
    return {
        mode: getStartupMode(),
        fixedWorkspaceId: getStartupWorkspaceId(),
        lastWorkspaceId: getLastWorkspaceId(),
    };
}

/**
 * ワークスペース削除時に起動設定・最後に開いたワークスペースIDの整合性を保ちます。
 */
export function handleWorkspaceDeletedFromStartupSettings(
    deletedWorkspaceId: string,
    fallbackWorkspaceId: string | null
): void {
    if (!deletedWorkspaceId) return;

    if (getStartupWorkspaceId() === deletedWorkspaceId) {
        setStartupWorkspaceId(null);
        setStartupMode('last');
    }

    if (getLastWorkspaceId() === deletedWorkspaceId) {
        setLastWorkspaceId(fallbackWorkspaceId);
    }
}
