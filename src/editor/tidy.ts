import type { PageId, Story } from '../shared/format/types.ts';
import { ensurePositions, GRID, NODE_HEIGHT, NODE_WIDTH, pageLinks } from './ops.ts';

/**
 * "Tidy up": a new place on the map for every page.
 *
 * The story runs from the top down. The start page is at the top and every page is below the
 * pages that lead to it, except along ways back ("return to the village"). Pages in one row are
 * ordered so that few arrows cross, and each stands as close as it can to the middle of the
 * pages it is connected with. Groups of pages with no connection to the start come below.
 */

/** From one row to the next: leaves room for the text of an arrow. */
const ROW = 220;
/** From one page to the next in a row. */
const COLUMN = 280;
/** The same for two pages with an arrow between them, whose text needs the room. */
const COLUMN_LINKED = 340;
/** Width kept free in a row that an arrow only passes through. */
const LANE = 120;
/** Between separate groups of pages. */
const GROUP_GAP = 100;

interface Point {
  x: number;
  y: number;
}

/** A page in a row, or a gap that is kept there for a long arrow. */
interface Cell {
  page: PageId | undefined;
  row: number;
  /** Connected cells in the row above and in the row below. */
  up: Cell[];
  down: Cell[];
  /** Connected pages in the same row. */
  beside: Cell[];
  x: number;
}

type Graph = Map<PageId, PageId[]>;

/** New positions for all pages. The start page stays where it is; the others are placed around it. */
export function tidyPositions(story: Story): Map<PageId, Point> {
  const links: Graph = new Map(story.pages.map((page) => [page.id, []]));
  for (const page of story.pages) {
    const targets = new Set(pageLinks(page).map((link) => link.target));
    links.set(page.id, [...targets].filter((id) => id !== page.id && links.has(id)));
  }

  const result = new Map<PageId, Point>();
  // Groups are put next to each other in lines, as words are. The story itself has the first line.
  let line = { x: 0, y: 0, height: 0 };
  let width = 4 * COLUMN;
  for (const [index, group] of connectedGroups(links, story.startPage).entries()) {
    const places = placeGroup(group, links, story.startPage);
    const xs = [...places.values()].map((p) => p.x);
    const left = Math.min(...xs);
    const groupWidth = Math.max(...xs) - left + NODE_WIDTH;
    const groupHeight = Math.max(...[...places.values()].map((p) => p.y)) + NODE_HEIGHT;
    if (index === 1 || (index > 1 && line.x + groupWidth > width)) line = { x: 0, y: line.y + line.height + GROUP_GAP, height: 0 };
    for (const [id, p] of places) result.set(id, { x: line.x + p.x - left, y: line.y + p.y });
    if (index === 0) width = Math.max(width, groupWidth);
    line.x += groupWidth + GROUP_GAP;
    line.height = Math.max(line.height, groupHeight);
  }

  // The start page stays put, so the author does not lose the map from sight.
  const start = result.get(story.startPage);
  const old = story.pages.find((page) => page.id === story.startPage)?.pos;
  const snap = (value: number) => Math.round(value / GRID) * GRID;
  const shift = { x: (old?.x ?? 0) - (start?.x ?? 0), y: (old?.y ?? 0) - (start?.y ?? 0) };
  for (const p of result.values()) {
    p.x = snap(p.x + shift.x);
    p.y = snap(p.y + shift.y);
  }
  return result;
}

/** Moves all pages to their tidy places. Returns whether any page moved. */
export function tidyPages(story: Story): boolean {
  const places = tidyPositions(story);
  let moved = false;
  for (const page of story.pages) {
    const to = places.get(page.id)!;
    if (page.pos?.x === to.x && page.pos.y === to.y) continue;
    page.pos = to;
    moved = true;
  }
  return moved;
}

/** For stories made outside the editor: a map for those that have none, a place for single pages without one. */
export function ensureMap(story: Story): void {
  if (story.pages.every((page) => !page.pos)) tidyPages(story);
  else ensurePositions(story);
}

/** Pages that are connected in any way belong together. The group with the start page is first. */
function connectedGroups(links: Graph, start: PageId): PageId[][] {
  const near: Graph = new Map([...links.keys()].map((id) => [id, []]));
  for (const [from, targets] of links) {
    for (const to of targets) {
      near.get(from)!.push(to);
      near.get(to)!.push(from);
    }
  }
  const groups: PageId[][] = [];
  const seen = new Set<PageId>();
  for (const first of near.has(start) ? [start, ...near.keys()] : near.keys()) {
    if (seen.has(first)) continue;
    seen.add(first);
    const group = [first];
    for (const id of group) {
      for (const other of near.get(id)!) {
        if (seen.has(other)) continue;
        seen.add(other);
        group.push(other);
      }
    }
    groups.push(group);
  }
  return groups;
}

function placeGroup(group: PageId[], links: Graph, start: PageId): Map<PageId, Point> {
  const rowOf = assignRows(group, links, start);
  const rows = makeCells(group, links, rowOf);
  orderRows(rows);
  spreadRows(rows);
  const places = new Map<PageId, Point>();
  for (const cell of rows.flat()) if (cell.page !== undefined) places.set(cell.page, { x: cell.x - NODE_WIDTH / 2, y: cell.row * ROW });
  return places;
}

// ---- Rows -------------------------------------------------------------------------

/**
 * The row of each page: one below the lowest page that leads to it. Ways back are left out,
 * or a circle of pages would never end. What counts as a way back is decided by how many
 * choices a page is from the start.
 */
function assignRows(group: PageId[], links: Graph, start: PageId): Map<PageId, number> {
  const steps = new Map<PageId, number>();
  const walk = (from: PageId) => {
    steps.set(from, 0);
    const queue = [from];
    for (const id of queue) {
      for (const to of links.get(id)!) {
        if (steps.has(to)) continue;
        steps.set(to, steps.get(id)! + 1);
        queue.push(to);
      }
    }
  };
  if (group.includes(start)) walk(start);
  const reachable = new Set(steps.keys());
  // Pages nobody can get to yet: begin with those that nothing leads to.
  const hasArrow = new Set(group.flatMap((id) => links.get(id)!));
  for (const id of [...group.filter((g) => !hasArrow.has(g)), ...group]) if (!steps.has(id)) walk(id);

  const circle = circles(group, links);
  const forward: Graph = new Map(
    group.map((id) => [
      id,
      links.get(id)!.filter((to) => to !== start && (circle.get(id) !== circle.get(to) || steps.get(to)! > steps.get(id)!)),
    ]),
  );

  // Without the ways back there are no circles, so the pages can be put in an order where
  // every arrow points forward.
  const order: PageId[] = [];
  const waiting = new Map(group.map((id) => [id, 0]));
  for (const targets of forward.values()) for (const to of targets) waiting.set(to, waiting.get(to)! + 1);
  order.push(...group.filter((id) => waiting.get(id) === 0));
  const rows = new Map(group.map((id) => [id, 0]));
  for (const id of order) {
    for (const to of forward.get(id)!) {
      rows.set(to, Math.max(rows.get(to)!, rows.get(id)! + 1));
      waiting.set(to, waiting.get(to)! - 1);
      if (waiting.get(to) === 0) order.push(to);
    }
  }
  // A page not connected from the start goes right above the page it leads to, not to the top.
  for (const id of order.reverse()) {
    const targets = forward.get(id)!;
    if (!reachable.has(id) && targets.length > 0) rows.set(id, Math.min(...targets.map((to) => rows.get(to)!)) - 1);
  }
  return rows;
}

/** Numbers the circles: two pages have the same number when each can be reached from the other. */
function circles(group: PageId[], links: Graph): Map<PageId, number> {
  // Kosaraju's algorithm, without recursion so that a very long story cannot overflow the stack.
  const back: Graph = new Map(group.map((id) => [id, []]));
  for (const id of group) for (const to of links.get(id)!) back.get(to)!.push(id);
  const finished: PageId[] = [];
  const seen = new Set<PageId>();
  for (const first of group) {
    if (seen.has(first)) continue;
    seen.add(first);
    const stack = [{ id: first, next: 0 }];
    while (stack.length > 0) {
      const top = stack.at(-1)!;
      const to = links.get(top.id)![top.next++];
      if (to === undefined) {
        finished.push(top.id);
        stack.pop();
      } else if (!seen.has(to)) {
        seen.add(to);
        stack.push({ id: to, next: 0 });
      }
    }
  }
  const result = new Map<PageId, number>();
  for (const first of finished.reverse()) {
    if (result.has(first)) continue;
    const number = result.size;
    result.set(first, number);
    const queue = [first];
    for (const id of queue) {
      for (const from of back.get(id)!) {
        if (result.has(from)) continue;
        result.set(from, number);
        queue.push(from);
      }
    }
  }
  return result;
}

/** Fills the rows, in the order the choices are written, and keeps lanes free for long arrows. */
function makeCells(group: PageId[], links: Graph, rowOf: Map<PageId, number>): Cell[][] {
  const rows: Cell[][] = Array.from({ length: Math.max(...rowOf.values()) + 1 }, () => []);
  const cells = new Map<PageId, Cell>();
  const add = (page: PageId | undefined, row: number): Cell => {
    const cell: Cell = { page, row, up: [], down: [], beside: [], x: 0 };
    rows[row]!.push(cell);
    return cell;
  };
  const join = (upper: Cell, lower: Cell) => {
    if (upper.down.includes(lower)) return;
    upper.down.push(lower);
    lower.up.push(upper);
  };
  // Depth first: what follows from the first choice stays together, left of the second one's.
  const stack = [...group].reverse();
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (cells.has(id)) continue;
    cells.set(id, add(id, rowOf.get(id)!));
    stack.push(...[...links.get(id)!].reverse().filter((to) => !cells.has(to)));
  }
  // Arrows that pass through rows on the way to the same page share one lane.
  const lanes = new Map<string, Cell>();
  for (const from of group) {
    for (const to of links.get(from)!) {
      const a = cells.get(from)!;
      const b = cells.get(to)!;
      if (a.row === b.row) {
        if (!a.beside.includes(b)) {
          a.beside.push(b);
          b.beside.push(a);
        }
        continue;
      }
      const step = a.row < b.row ? 1 : -1;
      let previous = a;
      for (let row = a.row + step; row !== b.row; row += step) {
        const key = `${step} ${row} ${to}`;
        let lane = lanes.get(key);
        if (!lane) lanes.set(key, (lane = add(undefined, row)));
        if (step > 0) join(previous, lane);
        else join(lane, previous);
        previous = lane;
      }
      if (step > 0) join(previous, b);
      else join(b, previous);
    }
  }
  return rows;
}

// ---- Order inside the rows --------------------------------------------------------

/** Reorders the cells of each row so that few arrows cross. */
function orderRows(rows: Cell[][]): void {
  const place = new Map<Cell, number>();
  const number = (row: Cell[]) => row.forEach((cell, i) => place.set(cell, i));
  rows.forEach(number);
  const at = (cell: Cell) => place.get(cell)!;

  /** Crossings caused by two neighbours standing in this order. */
  const crossings = (left: Cell, right: Cell) => {
    let count = 0;
    for (const side of ['up', 'down'] as const) {
      for (const l of left[side]) for (const r of right[side]) if (at(l) > at(r)) count++;
    }
    return count;
  };
  /** Arrows inside a row run behind the pages between their ends, so these should be neighbours. */
  const detours = (row: Cell[]) => {
    let sum = 0;
    for (const cell of row) for (const other of cell.beside) if (at(other) > at(cell)) sum += at(other) - at(cell) - 1;
    return sum * 3;
  };
  const total = () => {
    let sum = 0;
    for (const row of rows) {
      sum += detours(row);
      for (let i = 0; i < row.length; i++) {
        for (let j = i + 1; j < row.length; j++) {
          for (const l of row[i]!.down) for (const r of row[j]!.down) if (at(l) > at(r)) sum++;
        }
      }
    }
    return sum;
  };
  const sortBy = (row: Cell[], side: 'up' | 'down') => {
    const middle = new Map(row.map((cell) => [cell, cell[side].length > 0 ? cell[side].reduce((sum, c) => sum + at(c), 0) / cell[side].length : at(cell)]));
    row.sort((a, b) => middle.get(a)! - middle.get(b)! || at(a) - at(b));
    number(row);
  };
  const swapNeighbours = (row: Cell[]) => {
    for (let i = 0; i + 1 < row.length; i++) {
      const [left, right] = [row[i]!, row[i + 1]!];
      const before = crossings(left, right) + detours(row);
      [row[i], row[i + 1]] = [right, left];
      place.set(right, i).set(left, i + 1);
      if (crossings(right, left) + detours(row) < before) continue;
      [row[i], row[i + 1]] = [left, right];
      place.set(left, i).set(right, i + 1);
    }
  };

  let best = { crossed: total(), order: rows.map((row) => [...row]) };
  for (let round = 0; round < 12 && best.crossed > 0; round++) {
    if (round % 2 === 0) for (const row of rows) sortBy(row, 'up');
    else for (const row of [...rows].reverse()) sortBy(row, 'down');
    rows.forEach(swapNeighbours);
    const crossed = total();
    if (crossed < best.crossed) best = { crossed, order: rows.map((row) => [...row]) };
  }
  best.order.forEach((row, i) => (rows[i] = row));
}

// ---- Places inside the rows -------------------------------------------------------

/** The distance two neighbours need, from middle to middle. */
function distance(left: Cell, right: Cell): number {
  if (left.page !== undefined && right.page !== undefined) return left.beside.includes(right) ? COLUMN_LINKED : COLUMN;
  if (left.page === undefined && right.page === undefined) return LANE / 2;
  return (COLUMN + LANE) / 2;
}

/** Gives every cell its `x` (the middle): near what it is connected with, without touching its neighbours. */
function spreadRows(rows: Cell[][]): void {
  for (const row of rows) settle(row, row.map(() => 0));
  for (let round = 0; round < 24; round++) {
    for (const row of round % 2 === 0 ? rows : [...rows].reverse()) {
      settle(
        row,
        row.map((cell) => {
          const near = [...cell.up, ...cell.down];
          return near.length > 0 ? near.reduce((sum, c) => sum + c.x, 0) / near.length : cell.x;
        }),
      );
    }
  }
}

/** Places one row as close as possible to the wanted places, keeping the order and the distances. */
function settle(row: Cell[], wanted: number[]): void {
  // Without the distances, the task is: the nearest numbers that never go down. Neighbours
  // that would go down are joined into a block, which stands at the average of its wishes.
  const offsets: number[] = [];
  row.forEach((cell, i) => offsets.push(i === 0 ? 0 : offsets[i - 1]! + distance(row[i - 1]!, cell)));
  const blocks: { sum: number; size: number }[] = [];
  row.forEach((_, i) => {
    let block = { sum: wanted[i]! - offsets[i]!, size: 1 };
    for (let last = blocks.at(-1); last && last.sum / last.size > block.sum / block.size; last = blocks.at(-1)) {
      blocks.pop();
      block = { sum: last.sum + block.sum, size: last.size + block.size };
    }
    blocks.push(block);
  });
  let i = 0;
  for (const block of blocks) {
    for (let n = 0; n < block.size; n++, i++) row[i]!.x = block.sum / block.size + offsets[i]!;
  }
}
