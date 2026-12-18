// 責務: アプリ起動時におけるワークスペースの読み込み、タブ復元、初期バックグラウンド同期
import { invokeCommand, type VirtualNode, type Workspace } from '../tauri/generated';
import { workspacesStore, currentWorkspaceIndex } from '../stores';
import { refreshTree } from './treeUtils';
import { createDefaultWorkspace } from './workspaceManager';
import { applyWorkspaceSession, restoreTabs } from './workspaceSession';
import { getStartupSettings, setLastWorkspaceId, type StartupMode } from '../settings/startupSettings';

export { restoreTabs };

export interface ResolveInitialWorkspaceOptions {
  searchQuery: string;
  startupMode: StartupMode;
  fixedWorkspaceId: string | null;
  lastWorkspaceId: string | null;
}

/**
 * URLパラメータ(?wsId=)と起動設定、ワークスペース一覧から初期表示するインデックスを決定する純粋関数
 */
export function resolveInitialWorkspaceIndex(
  workspaces: Workspace[],
  options: ResolveInitialWorkspaceOptions
): number {
  if (workspaces.length === 0) return 0;

  // 1. URLパラメータ(?wsId=<id>)が有効な Active ワークスペースIDであれば最優先
  const params = new URLSearchParams(options.searchQuery);
  const wsIdParam = params.get('wsId')?.trim();
  if (wsIdParam) {
    const idIndex = workspaces.findIndex(
      (w) => w.id === wsIdParam && w.category === 'Active'
    );
    if (idIndex !== -1) {
      return idIndex;
    }
  }

  // 2. 起動設定に基づくID解決（Active なワークスペースのみ対象）
  if (options.startupMode === 'fixed' && options.fixedWorkspaceId) {
    const fixedIndex = workspaces.findIndex(
      (w) => w.id === options.fixedWorkspaceId && w.category === 'Active'
    );
    if (fixedIndex !== -1) return fixedIndex;
  } else if (options.startupMode === 'last' && options.lastWorkspaceId) {
    const lastIndex = workspaces.findIndex(
      (w) => w.id === options.lastWorkspaceId && w.category === 'Active'
    );
    if (lastIndex !== -1) return lastIndex;
  }

  // 3. フォールバック: 最初の Active ワークスペース、それも無ければ 0
  const firstActive = workspaces.findIndex((w) => w.category === 'Active');
  return firstActive !== -1 ? firstActive : 0;
}

/**
 * 起動時のワークスペース読み込み、タブの即時復元、バックグラウンドでのツリー更新を行います。
 */
export async function initializeWorkspaceSession(searchQuery: string): Promise<void> {
  let loadedWorkspaces = await invokeCommand('load_workspaces');

  // 初期ワークスペースのフォールバック
  if (loadedWorkspaces.length === 0) {
    loadedWorkspaces = [
      createDefaultWorkspace({
        id: Date.now().toString(),
        name: '作業中',
        category: 'Active',
      })
    ];
  }

  // URLパラメータ(?wsId=...)または起動設定から初期インデックスを決定
  const startupSettings = getStartupSettings();
  const startWsIndex = resolveInitialWorkspaceIndex(loadedWorkspaces, {
    searchQuery,
    startupMode: startupSettings.mode,
    fixedWorkspaceId: startupSettings.fixedWorkspaceId,
    lastWorkspaceId: startupSettings.lastWorkspaceId,
  });

  // グローバルストアに初期データをセット
  workspacesStore.set(loadedWorkspaces);
  currentWorkspaceIndex.set(startWsIndex);

  // ツリー最新化を待たずに、保存されていたタブと検索ソート設定を即時復元
  const ws = loadedWorkspaces[startWsIndex];
  if (ws) {
    if (ws.category === 'Active') {
      setLastWorkspaceId(ws.id);
    }

    await applyWorkspaceSession(ws, { applyStartupFile: true });
  }

  // バックグラウンドでツリーを最新化
  (async () => {
    try {
      const refreshedNodesById = new Map<string, VirtualNode[]>();
      for (const targetWs of loadedWorkspaces) {
        const clonedNodes = structuredClone(targetWs.nodes ?? []);
        const refreshedNodes = await refreshTree(clonedNodes, clonedNodes);
        refreshedNodesById.set(targetWs.id, refreshedNodes);
      }

      workspacesStore.update((currentWorkspaces) =>
        currentWorkspaces.map((currentWs) => {
          const refreshedNodes = refreshedNodesById.get(currentWs.id);
          return refreshedNodes !== undefined
            ? { ...currentWs, nodes: refreshedNodes }
            : currentWs;
        })
      );
    } catch (e) {
      console.error("Failed to background refresh tree:", e);
    }
  })();
}