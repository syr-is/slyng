import { describe, expect, it } from "vitest";
import { layOut, MAX_TILES, shapeOf, type Album } from "./album";

const SETS = {
  mixed: [1.5, 0.75, 1.33, 1, 1.78, 0.8, 1.5, 1.33, 0.7, 1.5],
  wide: Array(10).fill(1.78),
  tall: Array(10).fill(0.56),
};
const PHONE = { width: 290, maxHeight: 320 };
const DESKTOP = { width: 512, maxHeight: 320 };

const inPixels = (album: Album) =>
  album.cells.map(({ x, y, w, h }) => ({
    x: x * album.width,
    y: y * album.height,
    w: w * album.width,
    h: h * album.height,
  }));

describe("layOut", () => {
  for (const [name, shapes] of Object.entries(SETS)) {
    for (const [screen, room] of Object.entries({
      phone: PHONE,
      desktop: DESKTOP,
    })) {
      it(`cuts nothing off in a message, ${name} on a ${screen}`, () => {
        for (let n = 1; n <= 10; n++) {
          const album = layOut(shapes.slice(0, n), room);
          expect(album.height).toBeLessThanOrEqual(room.maxHeight + 0.01);
          expect(album.width).toBeLessThanOrEqual(room.width + 0.01);
          inPixels(album).forEach(({ w, h }, i) =>
            expect(w / h).toBeCloseTo(shapes[i], 1),
          );
        }
      });

      it(`keeps every picture large enough to press, ${name} on a ${screen}`, () => {
        for (let n = 1; n <= 10; n++) {
          for (const { w, h } of inPixels(layOut(shapes.slice(0, n), room))) {
            expect(Math.min(w, h), `${n} pictures`).toBeGreaterThanOrEqual(44);
          }
        }
      });
    }
  }

  it("never overlaps or leaves the frame", () => {
    for (let n = 1; n <= 10; n++) {
      const album = layOut(SETS.mixed.slice(0, n), DESKTOP);
      const cells = inPixels(album);
      cells.forEach((a, i) => {
        expect(a.x + a.w).toBeLessThanOrEqual(album.width + 0.01);
        expect(a.y + a.h).toBeLessThanOrEqual(album.height + 0.01);
        for (const b of cells.slice(i + 1)) {
          const apart =
            a.x + a.w <= b.x + 0.01 ||
            b.x + b.w <= a.x + 0.01 ||
            a.y + a.h <= b.y + 0.01 ||
            b.y + b.h <= a.y + 0.01;
          expect(apart, `${n} pictures`).toBe(true);
        }
      });
    }
  });

  it("fills a card from edge to edge, and cuts off less than a third", () => {
    const card = { width: 390, maxHeight: 430, fill: true };
    for (const shapes of Object.values(SETS)) {
      for (let n = 2; n <= 10; n++) {
        const album = layOut(shapes.slice(0, n), card);
        expect(album.width).toBe(390);
        expect(album.height).toBeLessThanOrEqual(430.01);
        inPixels(album).forEach(({ w, h }, i) => {
          expect(w / h / shapes[i], `${n} pictures`).toBeLessThan(1.5);
        });
      }
    }
  });

  it(`shows ${MAX_TILES} at most`, () => {
    expect(layOut([...SETS.mixed, 1, 1], DESKTOP).cells).toHaveLength(
      MAX_TILES,
    );
    expect(layOut([], DESKTOP).cells).toEqual([]);
  });
});

describe("shapeOf", () => {
  it("tames what would be a thin line, and guesses what nobody measured", () => {
    expect(shapeOf({ width: 1600, height: 900 })).toBeCloseTo(1.78);
    expect(shapeOf({ width: 9000, height: 500 })).toBe(2.6);
    expect(shapeOf({ width: 1080, height: 9000 })).toBe(0.45);
    expect(shapeOf({})).toBeCloseTo(4 / 3);
  });
});
