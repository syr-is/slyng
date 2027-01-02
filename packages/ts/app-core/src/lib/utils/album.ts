/**
 * Where the pictures of one message or post go. The frame follows their shapes, so
 * that little is cut off, instead of the pictures following the frame.
 */

/** Where something is, in parts of the album's own width and height. */
export interface Cell {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Album {
  /** Both in pixels. */
  width: number;
  height: number;
  cells: Cell[];
}

interface Plan {
  height: number;
  cells: Cell[];
}

export const MAX_TILES = 10;
/** Between two pictures, in pixels. */
const GAP = 3;
const PER_ROW = 5;

/** Taken for a picture that nobody measured. It is then cut to fit. */
const UNKNOWN = 4 / 3;

/** Width by height. Panoramas and long screenshots are cut, or they would be a thin line. */
export function shapeOf(item: {
  width?: number | null;
  height?: number | null;
}): number {
  const { width, height } = item;
  return width && height
    ? Math.min(2.6, Math.max(0.45, width / height))
    : UNKNOWN;
}

const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);

/** Every row as high as its pictures need to fill it together. */
function rows(groups: number[][], width: number): Plan {
  const cells: Cell[] = [];
  let y = 0;
  for (const group of groups) {
    const h = (width - GAP * (group.length - 1)) / sum(group);
    let x = 0;
    for (const shape of group) {
      cells.push({ x, y, w: shape * h, h });
      x += shape * h + GAP;
    }
    y += h + GAP;
  }
  return { height: y - GAP, cells };
}

/** The first one large, with the others in a column next to it. */
function beside([first, ...others]: number[], width: number): Plan {
  // Both sides get the same height: w / first = (width - GAP - w) * inverse + gaps.
  const inverse = sum(others.map((shape) => 1 / shape));
  const gaps = GAP * (others.length - 1);
  const w = ((width - GAP) * inverse + gaps) / (1 / first + inverse);
  const height = w / first;
  let y = 0;
  return {
    height,
    cells: [
      { x: 0, y: 0, w, h: height },
      ...others.map((shape) => {
        const cell = {
          x: w + GAP,
          y,
          w: width - GAP - w,
          h: (width - GAP - w) / shape,
        };
        y += cell.h + GAP;
        return cell;
      }),
    ],
  };
}

/** Every way to put them into rows without changing their order. */
function splits(shapes: number[]): number[][][] {
  if (!shapes.length) return [[]];
  const found: number[][][] = [];
  for (let n = 1; n <= Math.min(PER_ROW, shapes.length); n++) {
    for (const rest of splits(shapes.slice(n)))
      found.push([shapes.slice(0, n), ...rest]);
  }
  return found;
}

/**
 * `fill` keeps the whole width, for cards, and cuts a little off when it gets too high.
 * Without it, the album gets narrower instead.
 */
export function layOut(
  shapes: number[],
  {
    width,
    maxHeight,
    fill = false,
  }: { width: number; maxHeight: number; fill?: boolean },
): Album {
  const shown = shapes.slice(0, MAX_TILES);
  if (!shown.length || width <= 0) return { width: 0, height: 0, cells: [] };
  const plans = splits(shown).map((groups) => rows(groups, width));
  if (shown.length === 3 || shown.length === 4)
    plans.push(beside(shown, width));

  const scaled = plans.map((plan) => {
    const shrink = Math.min(1, maxHeight / plan.height);
    const [sx, sy] = fill ? [1, shrink] : [shrink, shrink];
    const areas = plan.cells.map(({ w, h }) => w * sx * h * sy);
    // As large as possible, above all the smallest one, and as little cut off as possible.
    const score =
      (2 * Math.min(...areas) * shown.length + 0.6 * sum(areas)) /
        (width * maxHeight) -
      (fill ? 5 * (1 - shrink) : 0);
    return { plan, sx, sy, score };
  });
  const { plan, sx, sy } = scaled.reduce((a, b) => (b.score > a.score ? b : a));
  return {
    width: width * sx,
    height: plan.height * sy,
    cells: plan.cells.map(({ x, y, w, h }) => ({
      x: x / width,
      y: y / plan.height,
      w: w / width,
      h: h / plan.height,
    })),
  };
}
