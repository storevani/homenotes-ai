import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef } from 'react';
import { Annotation, EditorState, Compartment, Transaction, StateEffect, StateField } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, keymap } from '@codemirror/view';
import { findLiteralMatches, type FindRequest } from '../lib/writingNavigation';
import { history, historyKeymap, undo, redo } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { closeBrackets } from '@codemirror/autocomplete';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { livePreview } from '../lib/livePreview';
import { findSearchMatch } from '../lib/search';
import { scrollEdge, writeEdge, type ScrollPort } from '../lib/scrollSync';

export type EditorHandle = {
  focus: () => void;
  undo?: () => void;
  redo?: () => void;
  hasFocus: () => boolean;
  insertAtCursor: (text: string) => void;
  wrapSelection: (before: string, after?: string, placeholder?: string) => void;
  prefixLines: (fn: (line: string, i: number) => string) => void;
  wrapBlock: (before: string, after: string) => void;
};

const externalValue = Annotation.define<boolean>();
const setFindMarks = StateEffect.define<DecorationSet>();
const findMarks = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update: (value, transaction) => {
    let next = value.map(transaction.changes);
    for (const effect of transaction.effects) if (effect.is(setFindMarks)) next = effect.value;
    return next;
  },
  provide: field => EditorView.decorations.from(field),
});

const markdownStyle = HighlightStyle.define([
  { tag: [tags.heading, tags.strong], fontWeight: '700' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: tags.link, color: 'var(--hn-accent-ink)' },
  { tag: [tags.url, tags.processingInstruction, tags.contentSeparator, tags.labelName], color: 'var(--hn-muted)' },
]);

function themeFor(dark: boolean) {
  return EditorView.theme({
    '&': { height: '100%', background: 'transparent', color: 'var(--hn-ink)' },
    '.cm-scroller': { overflow: 'auto' },
    '&.cm-focused': { outline: 'none' },
    '.cm-content': { caretColor: 'var(--hn-accent)' },
    '.cm-cursor': { borderLeftColor: 'var(--hn-accent)' },
    '.cm-selectionBackground': { background: 'color-mix(in srgb, var(--hn-accent) 24%, transparent)' },
  }, { dark });
}

const Editor = forwardRef<EditorHandle, { value: string; onChange: (v: string) => void; dark: boolean; searchRequest?: { query: string; nonce: number } | null; onScrollPort?: (port: ScrollPort | null) => void; visible?: boolean; live?: boolean; readOnly?: boolean; findRequest?: FindRequest | null }>(function Editor({ value, onChange, dark, searchRequest, onScrollPort, visible = true, live = false, readOnly = false, findRequest }, ref) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const themeComp = useRef(new Compartment());
  const readOnlyComp = useRef(new Compartment());
  const liveComp = useRef(new Compartment());
  const onChangeRef = useRef(onChange); onChangeRef.current = onChange;
  // Last doc string the editor itself produced (or was synced to). The
  // external-value effect must only react to changes that did NOT come
  // from this editor — comparing against the live doc while typing fast
  // replaces the doc with a stale React value and corrupts content.
  const lastEmittedRef = useRef(value);

  useLayoutEffect(() => {
    if (!hostRef.current) return;
    const view = new EditorView({
      state: EditorState.create({
        doc: value,
        extensions: [
          markdown({ base: markdownLanguage }),
          history(),
          findMarks,
          keymap.of(historyKeymap),
          syntaxHighlighting(markdownStyle),
          liveComp.current.of(live ? livePreview : []),
          closeBrackets(),
          EditorView.lineWrapping,
          themeComp.current.of(themeFor(dark)),
          readOnlyComp.current.of([EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)]),
          EditorView.updateListener.of(u => {
            if (u.docChanged) {
              const doc = u.state.doc.toString();
              lastEmittedRef.current = doc;
              if (!u.transactions.some(t => t.annotation(externalValue))) onChangeRef.current(doc);
            }
          }),
          keymap.of([{ key: 'Tab', run: (v) => { if (v.state.readOnly) return false; v.dispatch(v.state.replaceSelection('  ')); return true; } }]),
        ],
      }),
      parent: hostRef.current,
    });
    viewRef.current = view;
    // Initial insertion lands at the end. The editor stays mounted across view-mode switches.
    view.dispatch({ selection: { anchor: view.state.doc.length } });
    const element = view.scrollDOM;
    onScrollPort?.({
      element,
      read: () => {
        const y = element.getBoundingClientRect().top - view.documentTop;
        const block = view.lineBlockAtHeight(Math.max(0, y));
        const line = view.state.doc.lineAt(block.from).number;
        const fraction = block.height > 0 ? Math.max(0, Math.min(0.999, (y - block.top) / block.height)) : 0;
        return { line: line + fraction, edge: scrollEdge(element) };
      },
      write: location => {
        if (writeEdge(element, location)) return;
        const line = Math.max(1, Math.min(view.state.doc.lines, Math.floor(location.line)));
        const block = view.lineBlockAt(view.state.doc.line(line).from);
        const y = block.top + Math.max(0, Math.min(1, location.line - line)) * block.height;
        element.scrollTop += view.documentTop + y - element.getBoundingClientRect().top;
      },
      observe: refresh => {
        const observer = new ResizeObserver(refresh);
        observer.observe(element); observer.observe(view.contentDOM);
        return () => observer.disconnect();
      },
    });
    return () => { onScrollPort?.(null); viewRef.current = null; view.destroy(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    viewRef.current?.dispatch({ effects: themeComp.current.reconfigure(themeFor(dark)) });
  }, [dark]);
  useEffect(() => {
    viewRef.current?.dispatch({ effects: readOnlyComp.current.reconfigure([EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)]) });
  }, [readOnly]);

  useEffect(() => {
    viewRef.current?.dispatch({ effects: liveComp.current.reconfigure(live ? livePreview : []) });
  }, [live]);

  // Virtual keyboard (mobile): when the visual viewport shrinks, scroll
  // the cursor back into view. The viewport meta already has
  // interactive-widget=resizes-content, but the editor lives in an inner
  // scroll container the browser does not scroll by itself.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const h = () => {
      const v = viewRef.current;
      if (!v || !v.hasFocus) return;
      try { v.dispatch({ effects: EditorView.scrollIntoView(v.state.selection.main.head, { y: 'center' }) }); } catch {}
    };
    vv.addEventListener('resize', h);
    return () => vv.removeEventListener('resize', h);
  }, []);

  // External edits only (note switch, version restore, preview checklist
  // toggle): replace the doc, preserving the cursor position when possible.
  useLayoutEffect(() => {
    const v = viewRef.current;
    if (v && value !== lastEmittedRef.current) {
      const anchor = Math.min(v.state.selection.main.head, value.length);
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value }, selection: { anchor }, annotations: [externalValue.of(true), Transaction.addToHistory.of(false)] });
      lastEmittedRef.current = value;
    }
  }, [value]);

  useEffect(() => {
    const v = viewRef.current;
    if (!v || !visible || !searchRequest?.query) return;
    const match = findSearchMatch(v.state.doc.toString(), searchRequest.query);
    if (!match) return;
    v.dispatch({
      selection: { anchor: match.from, head: match.to },
      effects: EditorView.scrollIntoView(match.from, { y: 'center' }),
    });
    v.focus();
  }, [searchRequest?.query, searchRequest?.nonce, visible]);

  useEffect(() => {
    const v = viewRef.current;
    if (!v) return;
    const matches = findLiteralMatches(v.state.doc.toString(), findRequest?.query || '');
    const marks = matches.map((m, i) => Decoration.mark({ class: i === findRequest?.index ? 'hn-find-current' : 'hn-find-match' }).range(m.from, m.to));
    v.dispatch({ effects: setFindMarks.of(Decoration.set(marks, true)) });
  }, [value, findRequest?.query, findRequest?.index]);

  useImperativeHandle(ref, () => {
    const scrollCursorIntoView = (v: EditorView) => {
      try { v.dispatch({ effects: EditorView.scrollIntoView(v.state.selection.main.head, { y: 'center' }) }); } catch {}
    };
    return {
    undo: () => { const v = viewRef.current; if (v && !v.state.readOnly) { undo(v); v.focus(); } },
    redo: () => { const v = viewRef.current; if (v && !v.state.readOnly) { redo(v); v.focus(); } },
    hasFocus: () => !!viewRef.current?.hasFocus,
    focus: () => { const v = viewRef.current; if (!v) return; v.focus(); scrollCursorIntoView(v); },
    insertAtCursor: (text: string) => {
      const v = viewRef.current; if (!v || v.state.readOnly) return;
      const { from, to } = v.state.selection.main;
      v.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length } });
      v.focus(); scrollCursorIntoView(v);
    },
    wrapSelection: (before: string, after = before, placeholder = '') => {
      const v = viewRef.current; if (!v || v.state.readOnly) return;
      const { from, to } = v.state.selection.main;
      if (from === to) {
        const ins = before + placeholder + after;
        v.dispatch({ changes: { from, insert: ins }, selection: { anchor: from + before.length, head: from + before.length + placeholder.length } });
      } else {
        const sel = v.state.doc.sliceString(from, to);
        v.dispatch({ changes: { from, to, insert: before + sel + after }, selection: { anchor: from + before.length, head: to + before.length } });
      }
      v.focus(); scrollCursorIntoView(v);
    },
    prefixLines: (fn: (line: string, i: number) => string) => {
      const v = viewRef.current; if (!v || v.state.readOnly) return;
      const doc = v.state.doc;
      const { from, to } = v.state.selection.main;
      const startLine = doc.lineAt(from).number;
      const endLine = doc.lineAt(to).number;
      const changes: { from: number; to: number; insert: string }[] = [];
      for (let ln = startLine, i = 0; ln <= endLine; ln++, i++) {
        const line = doc.line(ln);
        changes.push({ from: line.from, to: line.to, insert: fn(line.text, i) });
      }
      v.dispatch({ changes });
      v.focus(); scrollCursorIntoView(v);
    },
    wrapBlock: (before: string, after: string) => {
      const v = viewRef.current; if (!v || v.state.readOnly) return;
      const { from, to } = v.state.selection.main;
      const sel = v.state.doc.sliceString(from, to);
      const ins = sel ? `${before}\n${sel}\n${after}` : `${before}\n\n${after}`;
      const pos = sel ? from : from + before.length + 1;
      v.dispatch({ changes: { from, to, insert: ins }, selection: { anchor: pos } });
      v.focus(); scrollCursorIntoView(v);
    },
    };
  });

  return <div ref={hostRef} className="h-full overflow-auto bg-surface" />;
});

export default Editor;
