// moo ライブラリの TypeScript アンビエント型定義（node_modules/moo/moo.js 準拠）
declare module 'moo' {
    export interface Token {
        type: string;
        value: string;
        text: string;
        offset: number;
        lineBreaks: number;
        line: number;
        col: number;
        toString(): string;
    }

    export interface LexerState {
        line: number;
        col: number;
        state: string;
        stack: string[];
        queuedToken: Token | null;
        queuedText: string;
        queuedThrow: Error | null;
    }

    export interface ErrorRule {
        readonly error: true;
    }

    export interface FallbackRule {
        readonly fallback: true;
    }

    export interface Rule {
        match?: RegExp | string | Array<RegExp | string>;
        lineBreaks?: boolean;
        pop?: number | boolean;
        next?: string;
        push?: string;
        error?: boolean;
        fallback?: boolean;
        value?: (text: string) => string;
        type?: (text: string) => string | undefined;
    }

    export type RuleValue =
        | RegExp
        | string
        | Rule
        | ErrorRule
        | FallbackRule
        | Array<RegExp | string | Rule>;

    export interface RulesObject {
        include?: string | string[];
        [tokenType: string]: RuleValue | undefined;
    }

    export interface ArrayRule extends Rule {
        type: string;
    }

    export interface IncludeRule {
        include: string | string[];
    }

    export type Rules = RulesObject | Array<ArrayRule | IncludeRule>;

    export interface Lexer {
        reset(chunk?: string, state?: LexerState): this;
        next(): Token | undefined;
        save(): LexerState;
        formatError(token: Token | undefined, message?: string): string;
        clone(): Lexer;
        has(tokenType: string): boolean;
        setState(state: string): void;
        popState(): void;
        pushState(state: string): void;
        [Symbol.iterator](): IterableIterator<Token>;
    }

    export function compile(rules: Rules): Lexer;
    export function states(states: Record<string, Rules>, start?: string): Lexer;
    export const error: ErrorRule;
    export const fallback: FallbackRule;
    export function keywords(map: Record<string, string | string[]>): (text: string) => string | undefined;
}
