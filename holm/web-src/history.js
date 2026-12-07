// Per-tab history of acknowledged annotation actions. A pencil stroke can have many
// checkpoints, but it has one key and is one action. Remote sync never records actions.
export class AnnotationHistory {
  undo = [];
  redo = [];
  record(kind, id, shape, version) {
    if (!shape?.complete || (shape.type === 'draw' && shape.points.length < 2)) return;
    this.redo.length = 0;
    const previous = kind === 'create' && this.undo.findLast(e => e.id === id && e.kind === 'create');
    if (previous) {
      previous.shape = shape; previous.version = version;
    } else {
      this.undo.push({ kind, id, shape, version });
      if (this.undo.length > 50) this.undo.shift();
    }
  }
  invalidate(id) {
    this.undo = this.undo.filter(e => e.id !== id);
    this.redo = this.redo.filter(e => e.id !== id);
  }
  plan(direction, versions, newKey) {
    const entry = this[direction].at(-1);
    if (!entry) return null;
    const remove = (direction === 'undo') === (entry.kind === 'create');
    if (remove && versions.get(entry.id) !== entry.version) return null;
    // Restore a copy under a new key rather than overwriting (or claiming) a peer's object.
    const op = remove ? {op:'remove',key:entry.id,base:entry.version} : {op:'put',key:newKey(),base:0,shape:entry.shape};
    return {direction,entry,op};
  }
  acknowledge({direction,entry,op}, version) {
    this[direction].pop();
    this[direction === 'undo' ? 'redo' : 'undo'].push(entry);
    const old = entry.id;
    for (const e of [...this.undo,...this.redo]) {
      if (e.id === old) { e.id = op.key; e.version = version; }
    }
  }
}
