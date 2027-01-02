import Heading from '@tiptap/extension-heading';
import { closeHistory } from '@tiptap/pm/history';
import { Selection, TextSelection, type Transaction } from '@tiptap/pm/state';
import { canSplit } from '@tiptap/pm/transform';

// 鼠标拖选有时会带上分隔符，或刚好停在相邻段落的首尾。
function selectedText(selection: TextSelection): TextSelection | null {
  if (selection.empty) return selection;
  let { $from, $to } = selection;
  const { doc } = $from;
  if ($from.pos === $from.end()) {
    $from = Selection.findFrom(doc.resolve($from.after()), 1, true)?.$from ?? $from;
  }
  if ($to.pos === $to.start()) {
    $to = Selection.findFrom(doc.resolve($to.before()), -1, true)?.$to ?? $to;
  }
  if ($from.nodeAfter?.type.name === 'hardBreak') $from = doc.resolve($from.pos + 1);
  if ($to.nodeBefore?.type.name === 'hardBreak') $to = doc.resolve($to.pos - 1);
  if ($from.pos >= $to.pos) return null;
  return selection.anchor < selection.head ? new TextSelection($from, $to) : new TextSelection($to, $from);
}

// H2 是块格式。只把选区两侧最近的显式换行变成段落边界，保留其余换行和行内标记。
function isolateLines(tr: Transaction): boolean {
  if (!(tr.selection instanceof TextSelection)) return true;
  const selection = selectedText(tr.selection);
  if (!selection) return false;
  const { $from, $to, from, to } = selection;
  const hardBreak = tr.doc.type.schema.nodes.hardBreak;

  let before: number | undefined;
  let after: number | undefined;
  tr.doc.nodesBetween($from.start(), $to.end(), (node, pos) => {
    if (node.type !== hardBreak) return;
    if (pos < from) before = pos;
    if (pos >= to) after ??= pos;
  });
  const breaks = [after, before].filter((pos): pos is number => pos !== undefined);
  if (breaks.some((pos) => !canSplit(tr.doc, pos + 1))) return false;

  // 列表项的首块必须是段落，避免原生命令回退到清除整个列表。
  if (after !== undefined && before === undefined && $from.sameParent($to)) {
    const index = $from.index(-1);
    if (!$from.node(-1).canReplaceWith(index, index + 1, tr.doc.type.schema.nodes.heading)) return false;
  }

  if (!selection.eq(tr.selection)) tr.setSelection(selection);
  // 从后往前拆，先在换行后断开再移除换行，交由事务映射原选区的两个端点。
  for (const pos of breaks) tr.split(pos + 1).delete(pos, pos + 1);
  return true;
}

export const NoteHeading = Heading.extend({
  addCommands() {
    const base = this.parent!();
    return {
      ...base,
      toggleHeading: (attrs) => (props) => {
        const toggle = base.toggleHeading!(attrs);
        if (attrs.level !== 2 || !props.dispatch || !this.options.levels.includes(2)) return toggle(props);
        if (!isolateLines(props.tr)) return false;
        closeHistory(props.tr);
        return props.chain().command(toggle).run();
      },
    };
  },
});
