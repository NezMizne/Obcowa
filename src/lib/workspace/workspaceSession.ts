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
import { isSpecialPath, isDashboardPath, getWorkspaceIdFromDashboardPath } from '../utils/pathUtils';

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

/**
 * 指定ワークスペースのタブ状態と検索ソート設定をグローバルストアへ適用します。
 * 切り替え・削除・同期フォールバック時は既存タブをリセットした上で復元を行います。
 */
export async function applyWorkspaceSession(ws: Workspace | undefined): Promise<void> {
    openTabs.set([]);
    activeTabId.set(null);

    if (!ws) return;

    searchState.update((s) => ({
        ...s,
        sortKey: ws.search_sort_by || 'updated',
        sortOrder: ws.search_sort_order || 'desc',
    }));

    if (ws.saved_tabs && ws.saved_tabs.length > 0) {
        const restoredTabs = await restoreTabs(ws.saved_tabs);
        // 非同期復元中に別のワークスペースへ切り替わった場合は上書きしない
        const activeWs = get(workspacesStore)[get(currentWorkspaceIndex)];
        if (activeWs && activeWs.id !== ws.id) return;

        openTabs.set(restoredTabs);
        activeTabId.set(resolveActiveTabId(restoredTabs, ws.active_tab_id));
    }
}
