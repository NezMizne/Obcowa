// 責務: ワークスペースのタブ復元およびセッション状態（タブ・検索ソート）のストア反映
import { get } from 'svelte/store';
import { invokeCommand, type SavedTab, type Workspace } from '../tauri/generated';
import {
    workspacesStore,
    currentWorkspaceIndex,
    openTabs,
    activeTabId,
    searchState,
    createFileTabData,
    createDashboardTabData,
    type TabData,
} from '../stores';
import {
    isSpecialPath,
    isDashboardPath,
    getWorkspaceIdFromDashboardPath,
    buildDashboardPath,
    buildDashboardTabId,
    isSamePath,
} from '../utils/pathUtils';

export type StartupFileMode = 'none' | 'dashboard' | 'file';

export interface ApplyWorkspaceSessionOptions {
    applyStartupFile?: boolean;
}

export type StartupFileTargetResolution =
    | { action: 'none' }
    | { action: 'invalid-file-path' }
    | { action: 'activate-existing'; tabId: string }
    | { action: 'open-dashboard'; workspaceId: string; workspaceName: string }
    | { action: 'open-file'; path: string; title: string };

/**
 * ワークスペースの startup_file_mode を正規化する純粋関数。
 * 未設定（null / undefined）や不正値は 'none' として扱います。
 */
export function normalizeStartupFileMode(mode?: string | null): StartupFileMode {
    if (mode === 'dashboard' || mode === 'file') {
        return mode;
    }
    return 'none';
}

/**
 * ファイルパス（Windows / POSIX 混在可）からファイル名部分を抽出する純粋関数。
 */
export function extractFileNameFromPath(filePath: string): string {
    const trimmed = filePath.trim();
    if (!trimmed) return '';
    const parts = trimmed.split(/[/\\]/).filter(Boolean);
    return parts[parts.length - 1] ?? trimmed;
}

/**
 * 起動時ファイル照合用に、前後空白や区切り文字・大文字小文字の揺れを吸収してパス一致判定する純粋関数。
 */
export function isSameStartupFilePath(
    a?: string | null,
    b?: string | null
): boolean {
    return isSamePath(a?.trim(), b?.trim());
}

/**
 * 指定タブをアクティブ化する際、全タブの編集モードを解除した新しいタブ配列を返す純粋関数。
 */
export function activateTabInList(tabs: TabData[], _targetTabId: string): TabData[] {
    return tabs.map((tab) => ({ ...tab, isEditing: false }));
}

/**
 * 復元済みタブ一覧とワークスペース設定から、起動時ファイル解決アクションを決定する純粋関数。
 */
export function resolveStartupFileTarget(
    ws: Pick<Workspace, 'id' | 'name' | 'startup_file_mode' | 'startup_file_path'>,
    tabs: TabData[]
): StartupFileTargetResolution {
    const mode = normalizeStartupFileMode(ws.startup_file_mode);
    if (mode === 'none') {
        return { action: 'none' };
    }

    if (mode === 'dashboard') {
        const dashboardPath = buildDashboardPath(ws.id);
        const dashboardTabId = buildDashboardTabId(ws.id);
        const existing = tabs.find(
            (tab) => tab.path === dashboardPath || tab.id === dashboardTabId
        );
        if (existing) {
            return { action: 'activate-existing', tabId: existing.id };
        }
        return {
            action: 'open-dashboard',
            workspaceId: ws.id,
            workspaceName: ws.name,
        };
    }

    const targetPath = ws.startup_file_path?.trim() ?? '';
    if (!targetPath) {
        return { action: 'invalid-file-path' };
    }

    const existing = tabs.find(
        (tab) => !isSpecialPath(tab.path) && isSameStartupFilePath(tab.path, targetPath)
    );
    if (existing) {
        return { action: 'activate-existing', tabId: existing.id };
    }

    return {
        action: 'open-file',
        path: targetPath,
        title: extractFileNameFromPath(targetPath),
    };
}

/**
 * 復元されたタブ一覧からアクティブにすべきタブIDを解決する純粋関数。
 * preferredTabId が tabs 内に実在する場合のみ採用し、存在しなければ先頭タブ（空なら null）へフォールバックする。
 */
export function resolveActiveTabId(
    tabs: TabData[],
    preferredTabId?: string | null
): string | null {
    if (tabs.length === 0) return null;
    if (preferredTabId && tabs.some((tab) => tab.id === preferredTabId)) {
        return preferredTabId;
    }
    return tabs[0].id;
}

/**
 * 保存されていたタブ情報を元に、各ファイル/ダッシュボードの内容を読み込んでTabData配列を復元します。
 */
export async function restoreTabs(savedTabs: SavedTab[]): Promise<TabData[]> {
    const restored: TabData[] = [];

    for (const tab of savedTabs) {
        if (tab.path && isDashboardPath(tab.path)) {
            const workspaceId = getWorkspaceIdFromDashboardPath(tab.path) || '';
            let content = '';
            try {
                content = await invokeCommand('load_dashboard', { workspaceId });
            } catch (e) {
                console.error('Failed to restore dashboard content:', e);
            }

            restored.push(
                createDashboardTabData({
                    workspaceId,
                    id: tab.id,
                    path: tab.path,
                    title: tab.title,
                    content,
                    isEditing: tab.isEditing ?? false,
                })
            );
            continue;
        }

        let content = '';
        if (tab.path && !isSpecialPath(tab.path)) {
            try {
                content = await invokeCommand('read_file_content', { path: tab.path });
            } catch (e) {
                console.error(`Failed to read file content: ${tab.path}`, e);
            }
        }

        restored.push(
            createFileTabData({
                id: tab.id,
                path: tab.path || '',
                title: tab.title,
                content,
                isEditing: tab.isEditing ?? false,
            })
        );
    }

    return restored;
}

async function resolveStartupSessionTabs(
    ws: Workspace,
    restoredTabs: TabData[]
): Promise<{ tabs: TabData[]; activeTabId: string | null }> {
    const fallbackActiveTabId = resolveActiveTabId(restoredTabs, ws.active_tab_id);
    const resolution = resolveStartupFileTarget(ws, restoredTabs);

    if (resolution.action === 'none') {
        return { tabs: restoredTabs, activeTabId: fallbackActiveTabId };
    }

    if (resolution.action === 'invalid-file-path') {
        console.error(`Startup file path is empty for workspace: ${ws.id}`);
        return { tabs: restoredTabs, activeTabId: fallbackActiveTabId };
    }

    if (resolution.action === 'activate-existing') {
        return {
            tabs: activateTabInList(restoredTabs, resolution.tabId),
            activeTabId: resolution.tabId,
        };
    }

    if (resolution.action === 'open-dashboard') {
        try {
            const content = await invokeCommand('load_dashboard', {
                workspaceId: resolution.workspaceId,
            });
            const dashboardTab = createDashboardTabData({
                workspaceId: resolution.workspaceId,
                workspaceName: resolution.workspaceName,
                title: `Dashboard: ${resolution.workspaceName}`,
                content,
                isEditing: false,
            });
            const nextTabs = [...activateTabInList(restoredTabs, dashboardTab.id), dashboardTab];
            return { tabs: nextTabs, activeTabId: dashboardTab.id };
        } catch (e) {
            console.error(`Failed to load startup dashboard for workspace ${ws.id}:`, e);
            return { tabs: restoredTabs, activeTabId: fallbackActiveTabId };
        }
    }

    try {
        const content = await invokeCommand('read_file_content', {
            path: resolution.path,
        });
        const fileTab = createFileTabData({
            path: resolution.path,
            title: resolution.title,
            content,
            isEditing: false,
            isDirty: false,
            lastModified: 0,
        });
        const nextTabs = [...activateTabInList(restoredTabs, fileTab.id), fileTab];
        return { tabs: nextTabs, activeTabId: fileTab.id };
    } catch (e) {
        console.error(`Failed to read startup file: ${resolution.path}`, e);
        return { tabs: restoredTabs, activeTabId: fallbackActiveTabId };
    }
}

/**
 * 指定ワークスペースのタブ状態と検索ソート設定をグローバルストアへ適用します。
 * 切り替え・削除・同期フォールバック時は既存タブをリセットした上で復元を行います。
 * options.applyStartupFile が true の場合のみ、起動時ファイル設定を追加適用します。
 */
export async function applyWorkspaceSession(
    ws: Workspace | undefined,
    options?: ApplyWorkspaceSessionOptions
): Promise<void> {
    openTabs.set([]);
    activeTabId.set(null);

    if (!ws) return;

    searchState.update((s) => ({
        ...s,
        sortKey: ws.search_sort_by || 'updated',
        sortOrder: ws.search_sort_order || 'desc',
    }));

    const restoredTabs =
        ws.saved_tabs && ws.saved_tabs.length > 0
            ? await restoreTabs(ws.saved_tabs)
            : [];

    // 非同期復元中に別のワークスペースへ切り替わった場合は上書きしない
    const activeWs = get(workspacesStore)[get(currentWorkspaceIndex)];
    if (activeWs && activeWs.id !== ws.id) return;

    if (!options?.applyStartupFile) {
        openTabs.set(restoredTabs);
        activeTabId.set(resolveActiveTabId(restoredTabs, ws.active_tab_id));
        return;
    }

    const sessionResult = await resolveStartupSessionTabs(ws, restoredTabs);

    // 起動時ファイルの非同期読み込み中に別のワークスペースへ切り替わった場合も上書きしない
    const activeWsAfterStartup = get(workspacesStore)[get(currentWorkspaceIndex)];
    if (activeWsAfterStartup && activeWsAfterStartup.id !== ws.id) return;

    openTabs.set(sessionResult.tabs);
    activeTabId.set(sessionResult.activeTabId);
}
