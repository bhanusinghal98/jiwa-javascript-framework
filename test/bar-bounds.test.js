const test = require("node:test");
const assert = require("node:assert/strict");
const { compact, BarBounds } = require("../app/bar-bounds");

const area = { x: -1440, y: 30, width: 1440, height: 850 };

test("the bar is compact and Settings opens around the same center", () => {
  const bar = new BarBounds();
  const initial = bar.place(area, null);
  assert.deepEqual(initial, { x: -840, y: 37, width: 240, height: 42 });
  const settings = bar.place(area, initial, { width: 352, height: 622 });
  assert.deepEqual(settings, { x: -896, y: 37, width: 352, height: 622 });
  assert.deepEqual(bar.place(area, settings, compact), initial);
});

test("a reply or Settings near a display edge never loses the dragged position", () => {
  const bar = new BarBounds();
  const dragged = { x: -240, y: 830, ...compact };
  const reply = bar.place(area, dragged, { width: 352, height: 211 });
  assert.deepEqual(reply, { x: -352, y: 669, width: 352, height: 211 });
  const settings = bar.place(area, reply, { width: 352, height: 622 });
  assert.equal(settings.y, 258);
  assert.deepEqual(bar.place(area, settings, compact), dragged);
});

test("dragging Settings to another screen updates the anchor", () => {
  const bar = new BarBounds();
  const settings = bar.place(area, null, { width: 352, height: 590 });
  const other = { x: 0, y: -900, width: 1600, height: 900 };
  const moved = { ...settings, x: 300, y: -777 };
  assert.deepEqual(bar.place(other, moved, compact), {
    x: 356,
    y: -777,
    ...compact,
  });
});

test("the bar never leaves a small display or takes a broken size", () => {
  const small = { x: 0, y: 22, width: 320, height: 514 };
  const bar = new BarBounds();
  const large = bar.place(small, null, { width: 352, height: 5000 });
  assert.deepEqual(large, { x: 0, y: 29, width: 320, height: 490 });
  const tiny = bar.place(small, null, { width: 1, height: -5 });
  assert.equal(tiny.width, 180);
  assert.equal(tiny.height, 42);
});

const primary = {
  bounds: { x: 0, y: 0, width: 1920, height: 1080 },
  workArea: { x: 0, y: 0, width: 1920, height: 1040 },
};
const secondary = {
  bounds: { x: -1440, y: 0, width: 1440, height: 880 },
  workArea: area,
};

test("display changes don't grow the bar when Windows rounds its bounds", () => {
  const bar = new BarBounds();
  const screen = { getDisplayMatching: () => primary };
  const initial = bar.place(primary.workArea, null);
  // At 175% scaling Electron reports 241 by 44 for a 240 by 42 bar.
  const rounded = { ...initial, width: 241, height: 44 };
  assert.deepEqual(bar.fit(screen, rounded), initial);
  const dragged = { ...rounded, x: 320, y: 120 };
  assert.deepEqual(bar.fit(screen, dragged), { x: 320, y: 120, ...compact });
});

test("a change on the primary display leaves the bar on the other screen", () => {
  const bar = new BarBounds();
  bar.place(primary.workArea, null);
  const dragged = { x: -880, y: 350, ...compact };
  const screen = {
    getPrimaryDisplay: () => primary,
    getDisplayMatching: (bounds) => {
      assert.deepEqual(bounds, dragged);
      return secondary;
    },
  };
  assert.deepEqual(bar.fit(screen, dragged), dragged);
});

test("a smaller work area shifts Settings without forgetting the compact position", () => {
  const bar = new BarBounds();
  const dragged = { x: -360, y: 700, ...compact };
  const settings = bar.place(area, dragged, { width: 352, height: 622 });
  const screen = {
    getDisplayMatching: () => ({
      ...secondary,
      workArea: { ...area, height: 800 },
    }),
  };
  const moved = bar.fit(screen, settings);
  assert.deepEqual(moved, { ...settings, y: 208 });
  assert.deepEqual(bar.fit(screen, moved, compact), dragged);
});

test("a disconnected display resets the bar to the primary only when fully offscreen", () => {
  const bar = new BarBounds();
  const screen = {
    getPrimaryDisplay: () => primary,
    getDisplayMatching: () => primary,
  };
  assert.deepEqual(bar.fit(screen, { x: -100, y: 400, ...compact }), {
    x: 0,
    y: 400,
    ...compact,
  });
  assert.deepEqual(bar.fit(screen, { x: -360, y: 400, ...compact }), {
    x: 840,
    y: 7,
    ...compact,
  });
});
