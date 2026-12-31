import type { PreparationContext } from './batched-segmentation';

// Published indices can differ from those used for saved Position and Jump
// lookup. Keep each index with its list, never with the reader's current page.
const lists = new WeakMap<object, SourcePositionIndex>();

function append<K>(map: Map<K, number[]>, key: K, value: number): void {
  let entries = map.get(key);
  if (!entries) map.set(key, entries = []);
  if (entries.at(-1) !== value) entries.push(value);
}

function ordered(groups: (number[] | undefined)[]): number[] {
  const result = new Set<number>();
  for (const group of groups) if (group) for (const i of group) result.add(i);
  return Array.from(result).sort((a, b) => a - b);
}

function parentPath(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash > path.indexOf('!') + 1 ? path.slice(0, slash) : '';
}

export class SourcePositionIndex {
  readonly starts: Int32Array;
  private readonly pages = new Map<number, Set<number>>();
  private readonly blocks = new Map<number, number[]>();
  private readonly paths = new Map<string, number[]>();
  private readonly descendants = new Map<string, number[]>();
  private readonly uncertain: number[] = [];

  constructor(length: number, readonly pdf: boolean) {
    this.starts = new Int32Array(length);
  }

  page(page: number): number[] {
    // A two-page PDF position stores its continuation under the first
    // page. Zotero 10 can also put a non-adjacent second page there.
    const groups = [this.uncertain];
    for (const p of [page - 1, page]) {
      for (const block of this.pages.get(p) ?? []) {
        const indices = this.blocks.get(block);
        if (indices) groups.push(indices);
      }
    }
    return ordered(groups);
  }

  block(top: number): number[] {
    return ordered([this.blocks.get(top), this.uncertain]);
  }

  epub(path: string): number[] {
    // A containing element and the source block need not be identical.
    // Confirm the direct containing block against the displayed range.
    const groups = [this.descendants.get(path), this.uncertain];
    for (let key = parentPath(path); key; key = parentPath(key)) groups.push(this.paths.get(key));
    return ordered(groups);
  }

  async build(list: any, structure: any, context: PreparationContext) {
    const content = structure?.content;
    const catalog = this.pdf && structure?.catalog?.pages;
    const known = new Set<number>();
    const add = (page: number, block: number) => {
      let ids = this.pages.get(page);
      if (!ids) this.pages.set(page, ids = new Set());
      ids.add(block);
      known.add(block);
    };
    // Match the native mapper's widening of mid-block page boundaries
    // (11.0.1 reader.js 73082–73092). A block can occur on several pages.
    for (let page = 0; page < (catalog?.length ?? 0); page++) {
      const range = catalog[page]?.contentRange;
      const lo = range?.[0]?.[0], hi = range?.[1]?.[0];
      if (Number.isInteger(lo) && lo >= 0 && Number.isInteger(hi)) {
        for (let b = lo; b <= hi && b < content?.length; b++) {
          add(page, b);
          const wait = context.checkpoint();
          if (wait) await wait;
        }
      }
      const wait = context.checkpoint();
      if (wait) await wait;
    }

    let first = 0;
    for (let i = 0; i < list.length; i++) {
      const wait = context.checkpoint();
      if (wait) await wait;
      const segment = list[i];
      if (segment.anchor === 'paragraphStart') first = i;
      this.starts[i] = first;
      const position = segment.position;
      const start = position?.start, lo = start?.[0];
      if (!Number.isInteger(lo) || lo < 0 || lo >= (content?.length ?? 0)) {
        this.uncertain.push(i);
        continue;
      }
      if (this.pdf) {
        const hi = position?.end?.[0];
        if (!Number.isInteger(hi) || hi < lo || hi >= content.length) {
          this.uncertain.push(i);
          continue;
        }
        // Source order can overlap: a continued paragraph can enclose a
        // table, a caption, or another paragraph. Keep every intersection.
        for (let b = lo; b <= hi; b++) {
          append(this.blocks, b, i);
          if (b < hi) {
            const pause = context.checkpoint();
            if (pause) await pause;
          }
        }
      } else {
        append(this.blocks, lo, i);
        let block = content[lo];
        for (let depth = 1; depth < start.length - 2; depth++) block = block?.content?.[start[depth]];
        const selector = block?.anchor?.selectorMap;
        const path = typeof selector === 'string' && selector.replace(/\[[^\]]*\]/g, '');
        if (!path || !path.includes('!')) { this.uncertain.push(i); continue; }
        append(this.paths, path, i);
        for (let key = path; key; key = parentPath(key)) append(this.descendants, key, i);
      }
    }
    // The page-to-block and block-to-Segment relations stay separate.
    // A multi-page table can contribute many sentences on each page.
    if (this.pdf) for (const [b, ids] of this.blocks) {
      const rects = content[b]?.anchor?.pageRects;
      for (let j = 0; j < (rects?.length ?? 0); j++) {
        const page = rects[j]?.[0];
        if (Number.isInteger(page)) add(page, b);
        const wait = context.checkpoint();
        if (wait) await wait;
      }
      if (!known.has(b)) for (const i of ids) this.uncertain.push(i);
      const wait = context.checkpoint();
      if (wait) await wait;
    }
    if (context.alive()) lists.set(list, this);
  }
}

export function positionIndex(list: object): SourcePositionIndex | undefined {
  return lists.get(list);
}

/** Native lists from before installation already carry their positions. */
export function* pdfCandidates(list: ArrayLike<unknown>, page: number): Iterable<number> {
  const index = lists.get(list);
  if (index?.pdf) yield* index.page(page);
  else for (let i = 0; i < list.length; i++) yield i;
}
