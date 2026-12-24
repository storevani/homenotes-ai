import { syntaxTree } from '@codemirror/language';
import type { EditorState, Extension, Range } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, WidgetType } from '@codemirror/view';

// Renders Markdown inside the editor with decorations only. The document text
// is never rewritten, so notes stay byte-identical for Joplin sync. Lines that
// hold the cursor show their plain Markdown source.

class Checkbox extends WidgetType {
  constructor(readonly checked: boolean) { super(); }
  eq(other: Checkbox) { return other.checked === this.checked; }
  toDOM(view: EditorView) {
    const box = document.createElement('input');
    box.type = 'checkbox'; box.checked = this.checked; box.className = 'hn-live-check';
    box.setAttribute('aria-label', this.checked ? 'Đánh dấu chưa xong' : 'Đánh dấu đã xong');
    box.addEventListener('mousedown', event => event.preventDefault());
    box.addEventListener('click', event => {
      event.preventDefault();
      if (view.state.readOnly) return;
      const from = view.posAtDOM(box);
      const marker = view.state.doc.sliceString(from, from + 3);
      if (!/^\[[ xX]\]$/.test(marker)) return;
      view.dispatch({ changes: { from: from + 1, to: from + 2, insert: marker[1] === ' ' ? 'x' : ' ' }, userEvent: 'input' });
    });
    return box;
  }
  ignoreEvent() { return true; }
}

class Bullet extends WidgetType {
  eq() { return true; }
  toDOM() {
    const dot = document.createElement('span');
    dot.className = 'hn-live-bullet'; dot.textContent = '•';
    return dot;
  }
}

class Picture extends WidgetType {
  constructor(readonly src: string, readonly alt: string) { super(); }
  eq(other: Picture) { return other.src === this.src && other.alt === this.alt; }
  toDOM(view: EditorView) {
    const image = document.createElement('img');
    image.src = this.src; image.alt = this.alt; image.className = 'hn-live-image';
    image.addEventListener('load', () => view.requestMeasure());
    return image;
  }
  ignoreEvent() { return false; }
}

const hide = Decoration.replace({});
const line = (name: string) => Decoration.line({ class: name });
const lines = {
  h1: line('hn-live-h1'), h2: line('hn-live-h2'), h3: line('hn-live-h3'),
  quote: line('hn-live-quote'), code: line('hn-live-codeblock'), table: line('hn-live-table'), rule: line('hn-live-rule'),
};
const marks = {
  code: Decoration.mark({ class: 'hn-live-code' }), link: Decoration.mark({ class: 'hn-live-link' }),
  done: Decoration.mark({ class: 'hn-live-done' }),
};

export function liveDecorations(state: EditorState, ranges: readonly { from: number; to: number }[], editing: boolean): DecorationSet {
  const doc = state.doc, out: Range<Decoration>[] = [];
  const active = new Set<number>();
  if (editing) for (const range of state.selection.ranges) {
    const last = doc.lineAt(range.to).number;
    for (let number = doc.lineAt(range.from).number; number <= last; number++) active.add(number);
  }
  const idle = (from: number, to: number) => {
    const at = doc.lineAt(from);
    return to <= at.to && !active.has(at.number);
  };
  const replace = (from: number, to: number, value = hide) => { if (to > from && idle(from, to)) out.push(value.range(from, to)); };
  const eachLine = (from: number, to: number, visible: { from: number; to: number }, value: Decoration) => {
    let at = doc.lineAt(Math.max(from, visible.from));
    for (;;) {
      out.push(value.range(at.from));
      if (at.to >= Math.min(to, visible.to) || at.number === doc.lines) return;
      at = doc.line(at.number + 1);
    }
  };
  for (const visible of ranges) {
    syntaxTree(state).iterate({ from: visible.from, to: visible.to, enter: node => {
      const { name, from, to } = node;
      const heading = /^(?:ATX|Setext)Heading(\d)$/.exec(name);
      if (heading) { eachLine(from, to, visible, heading[1] === '1' ? lines.h1 : heading[1] === '2' ? lines.h2 : lines.h3); return; }
      switch (name) {
        case 'HeaderMark': {
          if (node.node.parent?.name.startsWith('Setext')) return;
          const space = from === doc.lineAt(from).from ? /^[ \t]*/.exec(doc.sliceString(to, doc.lineAt(to).to))![0].length : 0;
          replace(from, to + space); return;
        }
        case 'EmphasisMark': case 'StrikethroughMark': replace(from, to); return;
        case 'InlineCode': out.push(marks.code.range(from, to)); return;
        case 'CodeMark': if (node.node.parent?.name === 'InlineCode') replace(from, to); return;
        case 'FencedCode': case 'CodeBlock': eachLine(from, to, visible, lines.code); return;
        case 'Table': eachLine(from, to, visible, lines.table); return false;
        case 'Blockquote': eachLine(from, to, visible, lines.quote); return;
        case 'QuoteMark': replace(from, to + (doc.sliceString(to, to + 1) === ' ' ? 1 : 0)); return;
        case 'HorizontalRule': if (idle(from, to)) { out.push(lines.rule.range(doc.lineAt(from).from)); replace(from, to); } return;
        case 'ListMark': {
          if (node.node.parent?.parent?.name !== 'BulletList') return;
          const task = node.node.parent.getChild('Task');
          if (task) replace(from, task.from); else replace(from, to, Decoration.replace({ widget: new Bullet() }));
          return;
        }
        case 'TaskMarker': {
          const checked = doc.sliceString(from + 1, from + 2) !== ' ';
          replace(from, to, Decoration.replace({ widget: new Checkbox(checked) }));
          const parent = node.node.parent;
          if (checked && parent && parent.to > to + 1) out.push(marks.done.range(to + 1, parent.to));
          return;
        }
        case 'Image': {
          const url = node.node.getChild('URL');
          const src = url && doc.sliceString(url.from, url.to);
          // Only the server's own files: a remote image would reveal that the note was opened.
          if (src && /^\/api\/attachments\/\d+\/download$/.test(src)) {
            const alt = /^!\[([^\]]*)\]/.exec(doc.sliceString(from, to))?.[1] ?? '';
            replace(from, to, Decoration.replace({ widget: new Picture(src, alt) }));
          }
          return false;
        }
        case 'Link': {
          const url = node.node.getChild('URL');
          if (!url) return;
          const parts = node.node.getChildren('LinkMark');
          if (parts.length < 2 || parts[1].from <= parts[0].to) return;
          out.push(marks.link.range(parts[0].to, parts[1].from));
          replace(from, parts[0].to); replace(parts[1].from, to);
          return;
        }
      }
    } });
  }
  return Decoration.set(out, true);
}

export const livePreview: Extension = [
  ViewPlugin.fromClass(class {
    decorations: DecorationSet;
    constructor(view: EditorView) { this.decorations = liveDecorations(view.state, view.visibleRanges, view.hasFocus); }
    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged || update.selectionSet || update.focusChanged ||
          syntaxTree(update.startState) !== syntaxTree(update.state)) {
        this.decorations = liveDecorations(update.state, update.view.visibleRanges, update.view.hasFocus);
      }
    }
  }, { decorations: plugin => plugin.decorations }),
  EditorView.editorAttributes.of({ class: 'hn-live' }),
];
