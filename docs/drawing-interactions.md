# Chronex drawing interactions

This checklist compares Chronex with TradingView’s public help pages and the supplied screenshots. Checked items are implemented. The remaining items are suggestions for drawing zones and long or short positions during replay.

## Start with the gestures

- [x] **1. Hold Shift to move on one axis.** Hold Shift while dragging the body of a drawing. The larger movement determines the axis. Horizontal movement preserves prices and vertical movement preserves times. [TradingView movement controls](https://www.tradingview.com/support/solutions/43000538248-how-to-drag-drawings-horizontally-vertically/)
- [x] **2. Nudge by one bar or tick.** Use Left and Right for one candle, Up and Down for one price tick. The price direction follows the axis even when inverted. Shift+Arrow still controls replay. [TradingView precision movement](https://www.tradingview.com/support/solutions/43000538248-how-to-drag-drawings-horizontally-vertically/)
- [x] **3. Ctrl/⌘-drag to duplicate.** Drag the body of a drawing or selection with Ctrl/⌘ held to place a copy. Hold Ctrl while dragging a handle to switch the magnet temporarily. [TradingView cloning](https://www.tradingview.com/support/solutions/43000537251-how-to-clone-drawings/)
- [x] **4. Select several drawings together.** Ctrl/⌘-click individual drawings or Ctrl/⌘-drag from empty space to add intersecting drawings. Move, duplicate or delete the selection together. Undo reverses a group edit in one step. [TradingView multiple selection](https://www.tradingview.com/support/solutions/43000537219-how-to-select-several-objects/)
- [x] **5. Measure without changing tools.** Hold Shift and click two points, starting in empty chart space. Click again or press Escape to dismiss the measurement. [TradingView quick measure](https://www.tradingview.com/support/solutions/43000537228-how-to-use-measure-tool-quickly/)
- [x] **6. Switch cursor modes.** Open the first menu on the left toolbar for Cross, Dot, Arrow and Eraser. Press Escape to exit Eraser. Erasing respects locks and supports undo. [TradingView cursor types](https://www.tradingview.com/support/solutions/43000472769-i-can-t-see-the-crosshair-line/)

## Make zones and position boxes easier to read

- [x] **7. Put a + beside the crosshair price.** Hover by the price scale and click + to add a horizontal line or copy the price. During replay you can also open an available order ticket at that price. [TradingView price-scale button](https://www.tradingview.com/support/solutions/43000645256-how-to-enable-the-plus-button-on-the-price-scale/)
- [x] **8. Extend a rectangle left or right.** In Rectangle settings under Style, select Extend left, Extend right or both. The original anchors stay editable. [Rectangle settings](https://www.tradingview.com/support/solutions/43000516984-rectangle-drawing-tool/)
- [x] **9. Add a rectangle midpoint.** In Rectangle settings under Style, turn on Middle line. Its color, width and dash pattern are independent of the border. Resizing the box recalculates the halfway price. [Rectangle middle line](https://www.tradingview.com/support/solutions/43000516984-rectangle-drawing-tool/)
- [ ] **10. Control position statistics.** Offer compact labels, a choice of visible figures and an always-visible option. Today the full labels appear when selecting or editing the position. [Position display settings](https://www.tradingview.com/support/solutions/43000517002-long-position-drawing-tool/)
- [ ] **11. Edit target and stop as distances.** Let users switch between exact prices and ticks from entry, with both values updating together. The drawing currently accepts exact prices. [Position inputs](https://www.tradingview.com/support/solutions/43000517002-long-position-drawing-tool/)
- [ ] **12. Style position boundaries and labels separately.** Allow independent line thickness, text size and color, and an axis-label toggle. The two zone fills already have color and opacity controls. [Position styling](https://www.tradingview.com/support/solutions/43000517002-long-position-drawing-tool/)
- [ ] **13. Expose position sizing details.** Add lot size, leverage and quantity precision to the drawing settings alongside account size and risk. Keep drawing estimates distinct from the replay order ticket. [Position input fields](https://www.tradingview.com/support/solutions/43000517002-long-position-drawing-tool/)

## Finish the small editing details

- [ ] **14. Type directly on lines and rays.** Label a level “London high” and let its text follow the line. Rectangle labels already support direct typing. Standalone text still opens an editor and lacks wrapping and border options. [Horizontal ray](https://www.tradingview.com/support/solutions/43000518121-horizontal-ray-drawing-tool/) · [Text tool](https://www.tradingview.com/support/solutions/43000516983-text-drawing-tool/)
- [ ] **15. Show optional trend-line details.** Turn on a midpoint, end arrows, price labels, angle, pips or elapsed bars on an existing line. Chronex puts several measurements on a separate Info Line tool. [Trend-line settings](https://www.tradingview.com/support/solutions/43000518095-trendline-drawing-tool/)
- [ ] **16. Give channels direct settings access.** Double-click the channel to open its properties, then align text to its lines. The current parallel channel has a fill and dashed center but no label. [Channel text settings](https://www.tradingview.com/support/solutions/43000710744-how-to-add-text-to-channel-drawing-tools/)
- [ ] **17. Add quick timeframe visibility.** Put interval visibility in the right-click menu and toolbar. Extend the rectangle’s broad unit checkboxes to other drawings so a lower-timeframe mark can stay off a higher-timeframe chart. [Quick visibility controls](https://www.tradingview.com/support/solutions/43000686263-how-to-quickly-adjust-visibility-of-a-drawing-or-indicator/)
- [ ] **18. Manage overlapping objects.** Add send-to-back and layer ordering, then an Object Tree with groups for related drawings. Right now the drawing menu only offers Bring to front for ordering. [Visual order](https://www.tradingview.com/support/solutions/43000474299-how-can-i-change-the-visual-order-layer-of-indicators-drawings-candles/) · [Drawing groups](https://www.tradingview.com/blog/en/nested-drawings-groups-61714/)
- [ ] **19. Apply templates to several drawings.** Save reusable looks for supply, demand or session zones, then apply one to a selection of rectangles. Chronex currently remembers one default per tool. [TradingView bulk templates](https://www.tradingview.com/blog/en/templates-for-same-type-drawings-33205/)
- [ ] **20. Edit Fibonacci levels on the chart.** Remove one level with Ctrl/⌘ and a middle click. Add Reverse, line extensions, label positioning and optional log-scale calculations. Current levels can be edited in a menu and use linear price differences. [Single-level removal](https://www.tradingview.com/support/solutions/43000543443-how-to-remove-specific-fibonacci-retracement-levels/) · [Fib retracement controls](https://www.tradingview.com/support/solutions/43000518158-fibonacci-retracement-drawing-tool/)

## Three details from this app and the screenshots

These are design suggestions, separate from the documented TradingView features above.

- [ ] **Make tiny rectangles easier to label.** Chronex suppresses the empty text target below 70 px wide or 28 px tall. A small text affordance just outside the box could remain clickable without covering a resize handle.
- [ ] **Show the selected price span.** The position screenshot shows a tinted strip on the price scale. Shade the range between stop and target during selection and resizing, leaving the entry price readable.
- [ ] **Keep position labels off the handles.** When the target or stop sits close to the entry, move the statistics outside the crowded area. Check both long and short positions with the price axis inverted.

## Local verification

The [browser tests](../web/tests/gestures.test.mjs) exercise these interactions on a temporary EUR/USD chart, including saved anchor positions, group undo, rectangle appearance after reload, and replay order tickets.

The main implementation references are [mouse handling](../web/src/drawings/Hand.ts), [keyboard and drawing menus](../web/src/drawings/DrawingLayer.tsx), [rendering and hit testing](../web/src/drawings/Painter.ts), [drawing tools](../web/src/drawings/tools/), [rectangle settings](../web/src/drawings/RectangleSettings.tsx) and [chart price actions](../web/src/chart/Chart.tsx).
