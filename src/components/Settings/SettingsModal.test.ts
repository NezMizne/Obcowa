// 責務: SettingsModal.svelte（起動時に開くファイル設定 UI とストア/保存連携）の単体テスト
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, fireEvent } from '@testing-library/svelte';
import { invoke } from '@tauri-apps/api/core';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { get } from 'svelte/store';
import SettingsModal from './SettingsModal.svelte';
import { workspacesStore, currentWorkspaceIndex, editorFont, registeredTags } from '../../lib/stores';
import { createDefaultWorkspace } from '../../lib/workspace/workspaceManager';

vi.mock('@tauri-apps/plugin-dialog', () => ({
    open: vi.fn(() => Promise.resolve(null)),
}));

describe('SettingsModal.svelte のテスト', () => {
    beforeEach(() => {
        localStorage.clear();
        vi.mocked(invoke).mockReset();
        vi.mocked(invoke).mockResolvedValue([]);
        vi.mocked(openDialog).mockReset();
        vi.mocked(openDialog).mockResolvedValue(null);

        const ws = createDefaultWorkspace({
            id: 'ws-1',
            name: '仕事',
            category: 'Active',
        });
        workspacesStore.set([ws]);
        currentWorkspaceIndex.set(0);
        editorFont.set('sans-serif');
        registeredTags.set([]);
    });

    it('起動時に開くファイルセクションのラジオボタン・無効化状態・未選択時表示が正しく描画されること', () => {
        const { getByText, getByLabelText } = render(SettingsModal);

        expect(getByText('起動時に開くファイル (現在のワークスペース)')).toBeTruthy();

        const noneRadio = getByLabelText('デフォルト（指定なし）') as HTMLInputElement;
        const dashRadio = getByLabelText('Obcowaのダッシュボード') as HTMLInputElement;
        const fileRadio = getByLabelText('指定したファイル') as HTMLInputElement;
        const selectBtn = getByText('ファイルを選択') as HTMLButtonElement;
        const clearBtn = getByText('クリア') as HTMLButtonElement;

        expect(noneRadio.checked).toBe(true);
        expect(dashRadio.checked).toBe(false);
        expect(fileRadio.checked).toBe(false);
        expect(selectBtn.disabled).toBe(true);
        expect(clearBtn.disabled).toBe(true);
        expect(getByText('ファイルが選択されていません')).toBeTruthy();
    });

    it('ラジオ切替・ファイル選択・クリア操作で workspacesStore と requestSaveWorkspaces() が更新されること', async () => {
        vi.mocked(openDialog).mockResolvedValue('C:\\Vault\\Start.md');

        const { getByText, getByLabelText, queryByText } = render(SettingsModal);

        const dashRadio = getByLabelText('Obcowaのダッシュボード') as HTMLInputElement;
        const fileRadio = getByLabelText('指定したファイル') as HTMLInputElement;
        const selectBtn = getByText('ファイルを選択') as HTMLButtonElement;
        const clearBtn = getByText('クリア') as HTMLButtonElement;

        await fireEvent.click(dashRadio);
        expect(get(workspacesStore)[0].startup_file_mode).toBe('dashboard');
        expect(selectBtn.disabled).toBe(true);
        expect(clearBtn.disabled).toBe(true);

        await fireEvent.click(fileRadio);
        expect(get(workspacesStore)[0].startup_file_mode).toBe('file');
        expect(selectBtn.disabled).toBe(false);
        expect(clearBtn.disabled).toBe(true);
        expect(getByText('※ ファイルが未選択のため、起動時は前回開いていたタブのみ復元されます。')).toBeTruthy();

        await fireEvent.click(selectBtn);
        await vi.waitFor(() => {
            expect(get(workspacesStore)[0].startup_file_path).toBe('C:\\Vault\\Start.md');
        });
        expect(getByText('C:\\Vault\\Start.md')).toBeTruthy();
        expect(queryByText('※ ファイルが未選択のため、起動時は前回開いていたタブのみ復元されます。')).toBeNull();
        expect(clearBtn.disabled).toBe(false);

        await fireEvent.click(clearBtn);
        expect(get(workspacesStore)[0].startup_file_path).toBeNull();
        expect(getByText('ファイルが選択されていません')).toBeTruthy();
        expect(clearBtn.disabled).toBe(true);

        await vi.waitFor(() => {
            expect(invoke).toHaveBeenCalledWith('save_workspaces', expect.anything());
        });
    });
});
