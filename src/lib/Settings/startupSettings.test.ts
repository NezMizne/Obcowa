// 責務: startupSettings.ts（起動ワークスペース設定の永続化と削除時整合性）の単体テスト
import { describe, it, expect, beforeEach } from 'vitest';
import {
    getStartupMode,
    setStartupMode,
    getStartupWorkspaceId,
    setStartupWorkspaceId,
    getLastWorkspaceId,
    setLastWorkspaceId,
    getStartupSettings,
    handleWorkspaceDeletedFromStartupSettings,
} from './startupSettings';
import { STORAGE_KEYS } from './storageKeys';

describe('startupSettings.ts のテスト', () => {
    beforeEach(() => {
        localStorage.clear();
    });

    it('未設定時のデフォルト値として mode="last", 各ID=null を返すこと', () => {
        expect(getStartupSettings()).toEqual({
            mode: 'last',
            fixedWorkspaceId: null,
            lastWorkspaceId: null,
        });
    });

    it('起動モードが不正値の場合は "last" にフォールバックすること', () => {
        localStorage.setItem(STORAGE_KEYS.STARTUP_MODE, 'invalid-mode');
        expect(getStartupMode()).toBe('last');
    });

    it('起動モード・固定ワークスペースID・最後に開いたワークスペースIDを保存・復元できること', () => {
        setStartupMode('fixed');
        setStartupWorkspaceId('ws-fixed');
        setLastWorkspaceId('ws-last');

        expect(getStartupMode()).toBe('fixed');
        expect(getStartupWorkspaceId()).toBe('ws-fixed');
        expect(getLastWorkspaceId()).toBe('ws-last');
    });

    it('IDに null を渡すと localStorage から削除されること', () => {
        setStartupWorkspaceId('ws-1');
        setLastWorkspaceId('ws-2');

        setStartupWorkspaceId(null);
        setLastWorkspaceId(null);

        expect(getStartupWorkspaceId()).toBeNull();
        expect(getLastWorkspaceId()).toBeNull();
    });

    it('固定先のワークスペースが削除された場合、固定IDがクリアされて起動モードが "last" に戻ること', () => {
        setStartupMode('fixed');
        setStartupWorkspaceId('ws-target');
        setLastWorkspaceId('ws-other');

        handleWorkspaceDeletedFromStartupSettings('ws-target', 'ws-other');

        expect(getStartupMode()).toBe('last');
        expect(getStartupWorkspaceId()).toBeNull();
        expect(getLastWorkspaceId()).toBe('ws-other');
    });

    it('最後に開いたワークスペースが削除された場合、フォールバック先のワークスペースIDに更新されること', () => {
        setStartupMode('last');
        setLastWorkspaceId('ws-target');

        handleWorkspaceDeletedFromStartupSettings('ws-target', 'ws-fallback');

        expect(getLastWorkspaceId()).toBe('ws-fallback');
    });

    it('固定先かつ最後に開いたワークスペースが削除されフォールバック先もない場合、適切にリセットされること', () => {
        setStartupMode('fixed');
        setStartupWorkspaceId('ws-only');
        setLastWorkspaceId('ws-only');

        handleWorkspaceDeletedFromStartupSettings('ws-only', null);

        expect(getStartupMode()).toBe('last');
        expect(getStartupWorkspaceId()).toBeNull();
        expect(getLastWorkspaceId()).toBeNull();
    });

    it('無関係なワークスペースが削除された場合、既存の設定が変更されないこと', () => {
        setStartupMode('fixed');
        setStartupWorkspaceId('ws-fixed');
        setLastWorkspaceId('ws-last');

        handleWorkspaceDeletedFromStartupSettings('ws-unrelated', 'ws-fallback');

        expect(getStartupMode()).toBe('fixed');
        expect(getStartupWorkspaceId()).toBe('ws-fixed');
        expect(getLastWorkspaceId()).toBe('ws-last');
    });
});
