// 責務: pathUtils.ts（仮想タブ判定・ダッシュボードID/パス組み立て・パス正規化ヘルパー）の単体テスト
import { describe, it, expect } from 'vitest';
import {
    isSpecialPath,
    isDashboardPath,
    getWorkspaceIdFromDashboardPath,
    buildDashboardPath,
    buildDashboardTabId,
    normalizePath,
    isSamePath,
} from './pathUtils';

describe('pathUtils.ts のテスト', () => {
    describe('isSpecialPath', () => {
        it('検索・タスク・ダッシュボードの仮想パスを true と判定すること', () => {
            expect(isSpecialPath('__SEARCH__')).toBe(true);
            expect(isSpecialPath('__TASK__')).toBe(true);
            expect(isSpecialPath('__DASHBOARD__ws-1')).toBe(true);
        });

        it('通常ファイルパスや空・null・undefined は false と判定すること', () => {
            expect(isSpecialPath('/notes/daily.md')).toBe(false);
            expect(isSpecialPath('')).toBe(false);
            expect(isSpecialPath(null)).toBe(false);
            expect(isSpecialPath(undefined)).toBe(false);
        });
    });

    describe('isDashboardPath / getWorkspaceIdFromDashboardPath / buildDashboardPath / buildDashboardTabId', () => {
        it('buildDashboardPath と buildDashboardTabId が規約どおりの文字列を返すこと', () => {
            expect(buildDashboardPath('ws-123')).toBe('__DASHBOARD__ws-123');
            expect(buildDashboardTabId('ws-123')).toBe('dashboard-ws-123');
        });

        it('buildDashboardPath で組み立てたパスから isDashboardPath / getWorkspaceIdFromDashboardPath が正しく動作すること', () => {
            const path = buildDashboardPath('ws-abc');
            expect(isDashboardPath(path)).toBe(true);
            expect(getWorkspaceIdFromDashboardPath(path)).toBe('ws-abc');
        });

        it('ダッシュボード以外のパス・空・null・undefined では false / null を返すこと', () => {
            expect(isDashboardPath('__SEARCH__')).toBe(false);
            expect(isDashboardPath('/notes/a.md')).toBe(false);
            expect(isDashboardPath('')).toBe(false);
            expect(isDashboardPath(null)).toBe(false);
            expect(isDashboardPath(undefined)).toBe(false);

            expect(getWorkspaceIdFromDashboardPath('__SEARCH__')).toBeNull();
            expect(getWorkspaceIdFromDashboardPath('')).toBeNull();
            expect(getWorkspaceIdFromDashboardPath(null)).toBeNull();
            expect(getWorkspaceIdFromDashboardPath(undefined)).toBeNull();
        });
    });

    describe('normalizePath', () => {
        it('バックスラッシュをスラッシュへ変換し、連続・末尾スラッシュを除去して小文字化すること', () => {
            expect(normalizePath('C:\\Users\\Note\\Daily\\')).toBe('c:/users/note/daily');
            expect(normalizePath('C:\\Users\\\\Note//Sub///File.MD')).toBe('c:/users/note/sub/file.md');
            expect(normalizePath('/Users/Note//Folder///')).toBe('/users/note/folder');
            expect(normalizePath('Notes/Sub/File.MD')).toBe('notes/sub/file.md');
            expect(normalizePath('\\\\Server\\Share\\Notes\\\\File.md')).toBe('//server/share/notes/file.md');
        });

        it('空文字・null・undefined の場合は空文字を返すこと', () => {
            expect(normalizePath('')).toBe('');
            expect(normalizePath(null)).toBe('');
            expect(normalizePath(undefined)).toBe('');
        });
    });

    describe('isSamePath', () => {
        it('区切り文字・大文字小文字・連続/末尾スラッシュが異なる同一パスを true と判定すること', () => {
            expect(isSamePath('C:\\Vault\\Notes\\Todo.md', 'c:/vault/notes/todo.md')).toBe(true);
            expect(isSamePath('C:\\Vault\\\\Notes//Todo.md', 'c:/vault/notes/todo.md')).toBe(true);
            expect(isSamePath('/Vault/Folder/', '/vault/folder///')).toBe(true);
        });

        it('異なるパスは false と判定すること', () => {
            expect(isSamePath('/vault/a.md', '/vault/b.md')).toBe(false);
        });

        it('片方または両方が空文字・null・undefined の場合は false と判定すること', () => {
            expect(isSamePath('', '')).toBe(false);
            expect(isSamePath(null, null)).toBe(false);
            expect(isSamePath(undefined, undefined)).toBe(false);
            expect(isSamePath('/vault/a.md', '')).toBe(false);
            expect(isSamePath(null, '/vault/a.md')).toBe(false);
            expect(isSamePath('///', '///')).toBe(false);
        });
    });
});