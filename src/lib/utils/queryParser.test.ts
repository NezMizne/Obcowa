// queryParser.ts（Dataview風検索クエリパーサー）の単体テスト
import { describe, it, expect } from 'vitest';

import { parseDataviewQuery } from './queryParser';

describe('parseDataviewQuery', () => {
    it('空文字列の場合はデフォルトのクエリとソート設定を返す', () => {
        expect(parseDataviewQuery('')).toEqual({
            query: '',
            sortKey: 'updated',
            sortOrder: 'desc',
        });
    });

    it('WHERE句の複数トークンを空白区切りで連結して抽出する', () => {
        expect(parseDataviewQuery('WHERE #todo 設計メモ')).toEqual({
            query: '#todo 設計メモ',
            sortKey: 'updated',
            sortOrder: 'desc',
        });
    });

    it('SORT句のプロパティ（file.ctime / file.mtime / file.name）と順序（ASC / DESC）を解釈する', () => {
        expect(parseDataviewQuery('SORT file.ctime ASC')).toEqual({
            query: '',
            sortKey: 'created',
            sortOrder: 'asc',
        });

        expect(parseDataviewQuery('SORT file.mtime asc')).toEqual({
            query: '',
            sortKey: 'updated',
            sortOrder: 'asc',
        });

        expect(parseDataviewQuery('SORT file.name DESC')).toEqual({
            query: '',
            sortKey: 'name',
            sortOrder: 'desc',
        });
    });

    it('WHERE句とSORT句の組み合わせ（改行・タブ区切りや順序入替）を正しくパースする', () => {
        expect(parseDataviewQuery('WHERE #project/a\tactive\nSORT file.name asc')).toEqual({
            query: '#project/a active',
            sortKey: 'name',
            sortOrder: 'asc',
        });

        expect(parseDataviewQuery('SORT file.ctime desc WHERE #inbox')).toEqual({
            query: '#inbox',
            sortKey: 'created',
            sortOrder: 'desc',
        });
    });

    it('連続して呼び出しても前回のクエリ状態が残らない', () => {
        const first = parseDataviewQuery('WHERE #first SORT file.name ASC');
        const second = parseDataviewQuery('WHERE #second');

        expect(first).toEqual({
            query: '#first',
            sortKey: 'name',
            sortOrder: 'asc',
        });
        expect(second).toEqual({
            query: '#second',
            sortKey: 'updated',
            sortOrder: 'desc',
        });
    });
});
