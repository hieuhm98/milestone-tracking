// Turns an algorithm and its input into the frames the visualizer plays. Pure:
// every frame is a full snapshot, so stepping backwards is just an index.

import type { VizAlgo } from "./interactive";

export type Mark = "compare" | "move" | "done" | "active" | "out";

export interface TreeNode {
  value: number;
  left: number | null;
  right: number | null;
}

export interface Frame {
  note: string;
  array: number[];
  /** Array index (or tree node index) → highlight. */
  marks: Record<number, Mark>;
  tree?: TreeNode[];
  /** Values visited so far (tree traversals) or removed (stack, queue). */
  out?: number[];
}

export const MAX_ITEMS = 12;

export const isTreeAlgo = (algo: VizAlgo) => algo === "bst-insert" || algo.startsWith("tree-");
export const isSearchAlgo = (algo: VizAlgo) => algo.endsWith("-search");
export const isOpsAlgo = (algo: VizAlgo) => algo === "stack" || algo === "queue";

type Say = (vi: string, en: string) => string;

function sortFrames(algo: VizAlgo, input: number[], say: Say): Frame[] {
  const a = [...input];
  const n = a.length;
  const frames: Frame[] = [];
  const done = new Set<number>();

  const snap = (note: string, marks: Record<number, Mark> = {}) => {
    const all: Record<number, Mark> = {};

    done.forEach((i) => (all[i] = "done"));
    frames.push({ note, array: [...a], marks: { ...all, ...marks } });
  };
  const swap = (i: number, j: number) => ([a[i], a[j]] = [a[j], a[i]]);

  snap(say("Mảng ban đầu.", "The starting array."));

  if (algo === "bubble-sort") {
    for (let end = n - 1; end > 0; end--) {
      let swapped = false;

      for (let i = 0; i < end; i++) {
        snap(say(`So sánh ${a[i]} và ${a[i + 1]}.`, `Compare ${a[i]} and ${a[i + 1]}.`), { [i]: "compare", [i + 1]: "compare" });

        if (a[i] > a[i + 1]) {
          swap(i, i + 1);
          swapped = true;
          snap(say("Đổi chỗ: số lớn đi sang phải.", "Swap: the larger one moves right."), { [i]: "move", [i + 1]: "move" });
        }
      }

      done.add(end);

      if (!swapped) {
        snap(say("Cả lượt không đổi chỗ lần nào — mảng đã xếp xong.", "A whole pass with no swap — the array is sorted."));
        break;
      }
    }
  } else if (algo === "selection-sort") {
    for (let i = 0; i < n - 1; i++) {
      let min = i;

      for (let j = i + 1; j < n; j++) {
        snap(say(`Nhỏ nhất đang là ${a[min]}; xét ${a[j]}.`, `Smallest so far is ${a[min]}; look at ${a[j]}.`), { [min]: "active", [j]: "compare" });

        if (a[j] < a[min]) min = j;
      }

      if (min !== i) swap(i, min);

      done.add(i);
      snap(say(`Đưa ${a[i]} về vị trí ${i}.`, `${a[i]} goes to position ${i}.`), { [i]: "move" });
    }
  } else if (algo === "insertion-sort") {
    for (let i = 1; i < n; i++) {
      snap(say(`Lấy ${a[i]} để chèn vào phần bên trái.`, `Take ${a[i]} and insert it into the left part.`), { [i]: "active" });

      for (let j = i; j > 0 && a[j - 1] > a[j]; j--) {
        swap(j - 1, j);
        snap(say(`${a[j]} lớn hơn nên dịch sang phải.`, `${a[j]} is larger, so it shifts right.`), { [j - 1]: "active", [j]: "move" });
      }
    }
  } else if (algo === "merge-sort") {
    const sort = (lo: number, hi: number) => {
      if (hi - lo < 1) return;

      const mid = (lo + hi) >> 1;

      sort(lo, mid);
      sort(mid + 1, hi);

      const merged = a.slice(lo, hi + 1).sort((x, y) => x - y);
      const span: Record<number, Mark> = {};

      for (let i = lo; i <= hi; i++) span[i] = "compare";

      snap(say(`Trộn hai nửa đã xếp: vị trí ${lo}–${mid} và ${mid + 1}–${hi}.`, `Merge two sorted halves: positions ${lo}–${mid} and ${mid + 1}–${hi}.`), span);
      a.splice(lo, merged.length, ...merged);

      for (let i = lo; i <= hi; i++) span[i] = "move";

      snap(say(`Đoạn ${lo}–${hi} đã có thứ tự.`, `Positions ${lo}–${hi} are now in order.`), span);
    };

    sort(0, n - 1);
  } else {
    const sort = (lo: number, hi: number) => {
      if (lo >= hi) {
        if (lo === hi) done.add(lo);

        return;
      }

      const pivot = a[lo];
      let p = lo;

      snap(say(`Chọn chốt (pivot) ${pivot}.`, `Pick ${pivot} as the pivot.`), { [lo]: "active" });

      for (let i = lo + 1; i <= hi; i++) {
        snap(say(`${a[i]} có nhỏ hơn chốt ${pivot} không?`, `Is ${a[i]} smaller than the pivot ${pivot}?`), { [lo]: "active", [i]: "compare" });

        if (a[i] < pivot) {
          p += 1;
          swap(p, i);
          snap(say("Có — chuyển nó về phía nhỏ.", "Yes — move it to the small side."), { [lo]: "active", [p]: "move" });
        }
      }

      swap(lo, p);
      done.add(p);
      snap(say(`Chốt ${pivot} vào đúng chỗ.`, `The pivot ${pivot} lands in its final place.`), { [p]: "done" });
      sort(lo, p - 1);
      sort(p + 1, hi);
    };

    sort(0, n - 1);
  }

  for (let i = 0; i < n; i++) done.add(i);

  snap(say("Xong: mảng đã được sắp xếp.", "Finished: the array is sorted."));

  return frames;
}

function searchFrames(algo: VizAlgo, input: number[], target: number, say: Say): Frame[] {
  const a = algo === "binary-search" ? [...input].sort((x, y) => x - y) : [...input];
  const frames: Frame[] = [];
  const snap = (note: string, marks: Record<number, Mark> = {}) => frames.push({ note, array: a, marks });

  if (algo === "linear-search") {
    snap(say(`Tìm ${target}, xét lần lượt từ trái sang.`, `Look for ${target}, left to right.`));

    for (let i = 0; i < a.length; i++) {
      const marks: Record<number, Mark> = {};

      for (let k = 0; k < i; k++) marks[k] = "out";

      if (a[i] === target) {
        snap(say(`Thấy ${target} ở vị trí ${i} sau ${i + 1} lần so sánh.`, `Found ${target} at index ${i} after ${i + 1} comparisons.`), { ...marks, [i]: "done" });

        return frames;
      }

      snap(say(`${a[i]} không phải ${target}.`, `${a[i]} is not ${target}.`), { ...marks, [i]: "compare" });
    }

    snap(say(`Không có ${target} (đã so sánh ${a.length} lần).`, `${target} is not here (${a.length} comparisons).`));

    return frames;
  }

  let lo = 0;
  let hi = a.length - 1;
  let tries = 0;
  const window = () => {
    const marks: Record<number, Mark> = {};

    a.forEach((_, i) => {
      if (i < lo || i > hi) marks[i] = "out";
    });

    return marks;
  };

  snap(say(`Tìm ${target} trong mảng đã sắp xếp.`, `Look for ${target} in the sorted array.`));

  while (lo <= hi) {
    const mid = (lo + hi) >> 1;

    tries += 1;
    snap(say(`left=${lo}, right=${hi}, mid=${mid} → ${a[mid]}.`, `left=${lo}, right=${hi}, mid=${mid} → ${a[mid]}.`), { ...window(), [mid]: "compare" });

    if (a[mid] === target) {
      snap(say(`Thấy ${target} ở vị trí ${mid} sau ${tries} lần so sánh.`, `Found ${target} at index ${mid} after ${tries} comparisons.`), { ...window(), [mid]: "done" });

      return frames;
    }

    if (a[mid] < target) {
      lo = mid + 1;
      snap(say(`${a[mid]} < ${target}: bỏ nửa trái.`, `${a[mid]} < ${target}: drop the left half.`), window());
    } else {
      hi = mid - 1;
      snap(say(`${a[mid]} > ${target}: bỏ nửa phải.`, `${a[mid]} > ${target}: drop the right half.`), window());
    }
  }

  snap(say(`Không có ${target} (chỉ cần ${tries} lần so sánh).`, `${target} is not here (only ${tries} comparisons).`), window());

  return frames;
}

function opsFrames(algo: VizAlgo, ops: string[], say: Say): Frame[] {
  const items: number[] = [];
  const out: number[] = [];
  const stack = algo === "stack";
  const frames: Frame[] = [];
  const snap = (note: string, marks: Record<number, Mark> = {}) =>
    frames.push({ note, array: [...items], out: [...out], marks });

  snap(stack ? say("Stack rỗng: vào sau, ra trước (LIFO).", "An empty stack: last in, first out (LIFO).") : say("Queue rỗng: vào trước, ra trước (FIFO).", "An empty queue: first in, first out (FIFO)."));

  for (const op of ops) {
    const push = op.match(/^\s*(?:push|enqueue)\s+(-?\d+)\s*$/i);

    if (push) {
      if (items.length >= MAX_ITEMS) continue;

      items.push(Number(push[1]));
      snap(stack ? say(`push ${push[1]}: đặt lên đỉnh.`, `push ${push[1]}: it goes on top.`) : say(`enqueue ${push[1]}: xếp vào cuối hàng.`, `enqueue ${push[1]}: it joins the back.`), { [items.length - 1]: "move" });
    } else if (/^\s*(pop|dequeue)\s*$/i.test(op)) {
      const value = stack ? items.pop() : items.shift();

      if (value === undefined) {
        snap(say("Rỗng — không có gì để lấy ra.", "Empty — nothing to remove."));
        continue;
      }

      out.push(value);
      snap(stack ? say(`pop: lấy ${value} ở đỉnh ra.`, `pop: ${value} leaves from the top.`) : say(`dequeue: ${value} ở đầu hàng đi ra.`, `dequeue: ${value} leaves from the front.`));
    }
  }

  return frames;
}

function treeFrames(algo: VizAlgo, input: number[], say: Say): Frame[] {
  const tree: TreeNode[] = [];
  const frames: Frame[] = [];
  const out: number[] = [];
  const snap = (note: string, marks: Record<number, Mark> = {}) =>
    frames.push({ note, array: [], tree: tree.map((node) => ({ ...node })), out: [...out], marks });
  const building = algo === "bst-insert";

  if (building) snap(say("Cây rỗng.", "An empty tree."));

  for (const value of input) {
    if (tree.some((node) => node.value === value)) {
      if (building) snap(say(`${value} đã có trong cây — bỏ qua.`, `${value} is already in the tree — skip it.`));

      continue;
    }

    const added = tree.push({ value, left: null, right: null }) - 1;

    if (added === 0) {
      if (building) snap(say(`${value} làm gốc.`, `${value} becomes the root.`), { 0: "move" });

      continue;
    }

    let at = 0;

    for (;;) {
      const side = value < tree[at].value ? "left" : "right";
      const next = tree[at][side];

      if (building) {
        // The new node is not linked yet, so it is not drawn while we walk down.
        snap(
          say(`${value} ${side === "left" ? "<" : ">"} ${tree[at].value} → đi ${side === "left" ? "trái" : "phải"}.`, `${value} ${side === "left" ? "<" : ">"} ${tree[at].value} → go ${side}.`),
          { [at]: "compare" }
        );
      }

      if (next === null) {
        tree[at][side] = added;
        break;
      }

      at = next;
    }

    if (building) snap(say(`Gắn ${value} vào chỗ trống.`, `Attach ${value} in the empty spot.`), { [added]: "move" });
  }

  if (building) {
    snap(say("Xong. Để ý: thứ tự chèn quyết định hình dạng cây.", "Done. Note that insertion order decides the tree's shape."));

    return frames;
  }

  const visited: Record<number, Mark> = {};
  const visit = (i: number) => {
    out.push(tree[i].value);
    visited[i] = "done";
    snap(say(`Thăm ${tree[i].value}.`, `Visit ${tree[i].value}.`), { ...visited, [i]: "active" });
  };

  snap(say("Bắt đầu từ gốc.", "Start at the root."));

  if (tree.length === 0) return frames;

  if (algo === "tree-bfs") {
    const queue = [0];

    while (queue.length) {
      const i = queue.shift()!;

      visit(i);

      for (const child of [tree[i].left, tree[i].right]) {
        if (child !== null) queue.push(child);
      }
    }
  } else {
    const walk = (i: number | null) => {
      if (i === null) return;

      if (algo === "tree-preorder") visit(i);

      walk(tree[i].left);

      if (algo === "tree-inorder") visit(i);

      walk(tree[i].right);

      if (algo === "tree-postorder") visit(i);
    };

    walk(0);
  }

  snap(say(`Thứ tự thăm: ${out.join(", ")}.`, `Visit order: ${out.join(", ")}.`), visited);

  return frames;
}

export function buildFrames(
  algo: VizAlgo,
  input: { data: number[]; target: number; ops: string[] },
  lang: "vi" | "en"
): Frame[] {
  const say: Say = (vi, en) => (lang === "en" ? en : vi);
  const data = input.data.slice(0, MAX_ITEMS);

  if (isOpsAlgo(algo)) return opsFrames(algo, input.ops, say);

  if (isTreeAlgo(algo)) return treeFrames(algo, data, say);

  if (isSearchAlgo(algo)) return searchFrames(algo, data, input.target, say);

  return sortFrames(algo, data, say);
}
