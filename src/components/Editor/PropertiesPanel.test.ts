// 責務: PropertiesPanel.svelte（Obsidian風左アイコン・属性メニュー・削除・領域拡張）の単体テスト
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, fireEvent } from '@testing-library/svelte';
import PropertiesPanel from './PropertiesPanel.svelte';
import { workspacesStore, currentWorkspaceIndex } from '../../lib/stores';
import { createDefaultWorkspace } from '../../lib/workspace/workspaceManager';

describe('PropertiesPanel.svelte のテスト', () => {
    beforeEach(() => {
        const ws = createDefaultWorkspace({
            id: 'ws-1',
            name: 'テストWS',
            category: 'Active',
        });
        workspacesStore.set([ws]);
        currentWorkspaceIndex.set(0);
    });

    const sampleMarkdown = [
        '---',
        'title: テストノート',
        'created: 2026-12-30',
        'count: 42',
        'published: true',
        'aliases:',
        '  - 別名A',
        'tags:',
        '  - work',
        '---',
        '',
        '本文です。',
    ].join('\n');

    it('各プロパティの左に属性アイコンボタンが表示され、従来の右側select・削除ボタンが存在しないこと', () => {
        const { container, getByRole } = render(PropertiesPanel, {
            props: { content: sampleMarkdown, visible: true },
        });

        expect(getByRole('button', { name: 'プロパティ「title」の属性メニューを開く' })).toBeTruthy();
        expect(getByRole('button', { name: 'プロパティ「created」の属性メニューを開く' })).toBeTruthy();
        expect(getByRole('button', { name: 'プロパティ「count」の属性メニューを開く' })).toBeTruthy();
        expect(getByRole('button', { name: 'プロパティ「published」の属性メニューを開く' })).toBeTruthy();
        expect(getByRole('button', { name: 'プロパティ「aliases」の属性メニューを開く' })).toBeTruthy();
        expect(getByRole('button', { name: 'プロパティ「tags」の属性メニューを開く' })).toBeTruthy();

        expect(container.querySelector('.prop-row-actions')).toBeNull();
        expect(container.querySelector('.prop-delete-btn')).toBeNull();
        expect(container.querySelectorAll('.prop-row .prop-type-select').length).toBe(0);
    });

    it('左アイコンを左クリックすると属性変更と削除のメニューが開き、再クリック・外部クリック・Escapeで閉じること', async () => {
        const { getByRole, queryByRole, getByText } = render(PropertiesPanel, {
            props: { content: sampleMarkdown, visible: true },
        });

        const titleIconBtn = getByRole('button', { name: 'プロパティ「title」の属性メニューを開く' });

        await fireEvent.click(titleIconBtn);
        expect(getByRole('menu', { name: 'プロパティ「title」のメニュー' })).toBeTruthy();
        expect(getByText('プロパティの種類')).toBeTruthy();
        expect(getByRole('menuitem', { name: 'テキスト' })).toBeTruthy();
        expect(getByRole('menuitem', { name: 'リスト' })).toBeTruthy();
        expect(getByRole('menuitem', { name: '真偽' })).toBeTruthy();
        expect(getByRole('menuitem', { name: '数値' })).toBeTruthy();
        expect(getByRole('menuitem', { name: '日付' })).toBeTruthy();
        expect(getByRole('menuitem', { name: 'プロパティを削除' })).toBeTruthy();

        // 同じアイコンを再クリックで閉じる
        await fireEvent.click(titleIconBtn);
        expect(queryByRole('menu')).toBeNull();

        // 再び開いてウィンドウクリックで閉じる
        await fireEvent.click(titleIconBtn);
        expect(getByRole('menu')).toBeTruthy();
        await fireEvent.click(document.body);
        expect(queryByRole('menu')).toBeNull();

        // 再び開いて Escape キーで閉じる
        await fireEvent.click(titleIconBtn);
        expect(getByRole('menu')).toBeTruthy();
        await fireEvent.keyDown(window, { key: 'Escape' });
        expect(queryByRole('menu')).toBeNull();
    });

    it('メニューから属性を変更すると change イベントで更新されたコンテンツが通知され、メニューが閉じること', async () => {
        const onChange = vi.fn<(event: CustomEvent<{ content: string }>) => void>();
        const { getByRole, queryByRole } = render(PropertiesPanel, {
            props: {
                content: '---\nscore: 100\n---\n本文',
                visible: true,
            },
            events: {
                change: onChange,
            },
        });

        await fireEvent.click(getByRole('button', { name: 'プロパティ「score」の属性メニューを開く' }));
        await fireEvent.click(getByRole('menuitem', { name: 'テキスト' }));

        expect(queryByRole('menu')).toBeNull();
        expect(onChange).toHaveBeenCalledTimes(1);
        const updated = onChange.mock.calls[0][0].detail.content;
        expect(updated).toContain('score: "100"');
    });

    it('メニューから「プロパティを削除」を実行すると該当プロパティが削除され、メニューが閉じること', async () => {
        const onChange = vi.fn<(event: CustomEvent<{ content: string }>) => void>();
        const { getByRole, queryByRole } = render(PropertiesPanel, {
            props: {
                content: '---\ntitle: A\nauthor: B\n---\n本文',
                visible: true,
            },
            events: {
                change: onChange,
            },
        });

        await fireEvent.click(getByRole('button', { name: 'プロパティ「author」の属性メニューを開く' }));
        await fireEvent.click(getByRole('menuitem', { name: 'プロパティを削除' }));

        expect(queryByRole('menu')).toBeNull();
        expect(onChange).toHaveBeenCalledTimes(1);
        const updated = onChange.mock.calls[0][0].detail.content;
        expect(updated).toContain('title: A');
        expect(updated).not.toContain('author: B');
    });

    it('tags キーと raw プロパティでは属性変更項目を表示せず削除のみ実行できること', async () => {
        const onChange = vi.fn<(event: CustomEvent<{ content: string }>) => void>();
        const rawMarkdown = [
            '---',
            'tags:',
            '  - dev',
            'meta:',
            '  nested: true',
            '---',
            '本文',
        ].join('\n');

        const { getByRole, queryByRole, getByText } = render(PropertiesPanel, {
            props: { content: rawMarkdown, visible: true },
            events: { change: onChange },
        });

        // tags のメニュー
        await fireEvent.click(getByRole('button', { name: 'プロパティ「tags」の属性メニューを開く' }));
        expect(getByText('タグ（種類は固定）')).toBeTruthy();
        expect(queryByRole('menuitem', { name: 'テキスト' })).toBeNull();
        expect(getByRole('menuitem', { name: 'プロパティを削除' })).toBeTruthy();

        // raw のメニューで削除
        await fireEvent.click(getByRole('button', { name: 'プロパティ「meta」の属性メニューを開く' }));
        expect(getByText('未対応形式（読み取り専用）')).toBeTruthy();
        expect(queryByRole('menuitem', { name: 'テキスト' })).toBeNull();
        await fireEvent.click(getByRole('menuitem', { name: 'プロパティを削除' }));

        expect(onChange).toHaveBeenCalledTimes(1);
        const updated = onChange.mock.calls[0][0].detail.content;
        expect(updated).not.toContain('meta:');
        expect(updated).toContain('tags:');
    });

    it('プロパティ名をクリックしてキー名編集ができ、メニューが開いていれば自動で閉じること', async () => {
        const onChange = vi.fn<(event: CustomEvent<{ content: string }>) => void>();
        const { getByRole, queryByRole, container } = render(PropertiesPanel, {
            props: {
                content: '---\nstatus: draft\n---\n本文',
                visible: true,
            },
            events: { change: onChange },
        });

        await fireEvent.click(getByRole('button', { name: 'プロパティ「status」の属性メニューを開く' }));
        expect(getByRole('menu')).toBeTruthy();

        await fireEvent.click(getByRole('button', { name: 'status' }));
        expect(queryByRole('menu')).toBeNull();

        const keyInput = container.querySelector('.prop-key-input') as HTMLInputElement;
        expect(keyInput).toBeTruthy();
        await fireEvent.input(keyInput, { target: { value: 'state' } });
        await fireEvent.keyDown(keyInput, { key: 'Enter' });

        expect(onChange).toHaveBeenCalledTimes(1);
        expect(onChange.mock.calls[0][0].detail.content).toContain('state: draft');
    });
});
