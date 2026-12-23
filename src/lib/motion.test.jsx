import { act, render } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { collapseRow, resample, useGlide, useRowFlash } from "./motion";

afterEach(() => { vi.useRealTimers(); document.body.innerHTML = ""; });

test("resample keeps the ends and the shape", () => {
  expect(resample([0, 10], 3)).toEqual([0, 5, 10]);
  expect(resample([0, 5, 10], 2)).toEqual([0, 10]);
  expect(resample([1, 2], 2)).toEqual([1, 2]);
  expect(resample([4, 8], 1)).toEqual([8]);
  expect(resample([], 3)).toEqual([]);
});

test("without GSAP nothing is redrawn and deleting doesn't wait", async () => {
  const draw = vi.fn();
  const Chart = ({ ys }) => { useGlide(ys, draw); return null; };
  const { rerender } = render(<Chart ys={[1, 2]} />);
  rerender(<Chart ys={[3, 4, 5]} />);
  expect(draw).not.toHaveBeenCalled();
  await expect(collapseRow("missing")).resolves.toBeUndefined();
});

test("a saved row is marked briefly even without GSAP, then cleared", () => {
  vi.useFakeTimers();
  let flash;
  const List = () => { flash = useRowFlash(); return <table><tbody><tr data-row={'a"1'}><td>x</td></tr></tbody></table>; };
  const { container } = render(<List />);
  act(() => flash('a"1'));
  expect(container.querySelector("tr")).toHaveClass("row-saved");
  act(() => vi.advanceTimersByTime(2100));
  expect(container.querySelector("tr")).not.toHaveClass("row-saved");
  act(() => flash("not-in-the-list"));
});
