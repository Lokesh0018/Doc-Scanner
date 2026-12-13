import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type GestureResponderEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { elevation, paper, radius } from '../theme';

type Props<T> = {
  items: T[];
  keyOf: (item: T) => string;
  columns: number;
  cellWidth: number;
  cellHeight: number;
  gap: number;
  header?: React.ReactNode;
  contentPadding: number;
  renderCell: (item: T, displayIndex: number) => React.ReactNode;
  onPressItem: (item: T) => void;
  onReorder: (from: number, to: number) => void;
  /** Announced when a drag starts (accessibility + discoverability). */
  accessibilityHint?: string;
};

type Drag = { key: string; from: number; to: number; x: number; y: number };

const EDGE = 72; // px from viewport edge that triggers auto-scroll
const SCROLL_STEP = 14;

/** Pure: target index for a point inside the grid (clamped to the item range). */
export function indexAt(
  x: number,
  y: number,
  columns: number,
  cellW: number,
  cellH: number,
  gap: number,
  count: number,
): number {
  const col = Math.min(columns - 1, Math.max(0, Math.floor(x / (cellW + gap))));
  const row = Math.max(0, Math.floor(y / (cellH + gap)));
  return Math.min(count - 1, row * columns + col);
}

/** Pure: display order while dragging (item `from` shown at position `to`). */
export function previewOrder<T>(items: T[], from: number, to: number): T[] {
  if (from === to) {
    return items;
  }
  const next = [...items];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

/**
 * Long-press-to-drag grid. Non-gesture alternatives (Move earlier / later) are provided by the
 * caller's action sheet, so reordering never depends on this gesture.
 */
export function ReorderableGrid<T>({
  items,
  keyOf,
  columns,
  cellWidth,
  cellHeight,
  gap,
  header,
  contentPadding,
  renderCell,
  onPressItem,
  onReorder,
}: Props<T>) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const gridRef = useRef<React.ComponentRef<typeof View>>(null);
  const viewportRef = useRef<React.ComponentRef<typeof View>>(null);
  const scrollY = useRef(0);
  const geo = useRef({ gridTop: 0, gridLeft: 0, scrollAtMeasure: 0, vpTop: 0, vpHeight: 0 });
  const grab = useRef({ dx: 0, dy: 0 }); // finger offset inside the lifted cell
  const finger = useRef({ pageX: 0, pageY: 0 });

  const latest = useRef({ items, columns, cellWidth, cellHeight, gap, onReorder });
  latest.current = { items, columns, cellWidth, cellHeight, gap, onReorder };

  const update = (d: Drag | null) => {
    dragRef.current = d;
    setDrag(d);
  };

  /** Converts the current finger position into grid coordinates and a target index. */
  const track = () => {
    const d = dragRef.current;
    if (!d) {
      return;
    }
    const l = latest.current;
    const g = geo.current;
    const scrolled = scrollY.current - g.scrollAtMeasure;
    const gx = finger.current.pageX - g.gridLeft;
    const gy = finger.current.pageY - g.gridTop + scrolled;
    const to = indexAt(gx, gy, l.columns, l.cellWidth, l.cellHeight, l.gap, l.items.length);
    update({ ...d, to, x: gx - grab.current.dx, y: gy - grab.current.dy });
  };

  const finish = () => {
    const d = dragRef.current;
    update(null);
    if (d && d.from !== d.to) {
      latest.current.onReorder(d.from, d.to);
    }
  };

  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponderCapture: () => dragRef.current != null,
        onMoveShouldSetPanResponderCapture: () => dragRef.current != null,
        onPanResponderTerminationRequest: () => false,
        onPanResponderMove: (e: GestureResponderEvent) => {
          finger.current = { pageX: e.nativeEvent.pageX, pageY: e.nativeEvent.pageY };
          track();
        },
        onPanResponderRelease: finish,
        onPanResponderTerminate: finish,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // Auto-scroll while the finger is held near the top/bottom edge.
  useEffect(() => {
    if (!drag) {
      return;
    }
    const id = setInterval(() => {
      const g = geo.current;
      const y = finger.current.pageY;
      let delta = 0;
      if (y < g.vpTop + EDGE) {
        delta = -SCROLL_STEP;
      } else if (y > g.vpTop + g.vpHeight - EDGE) {
        delta = SCROLL_STEP;
      }
      if (delta !== 0) {
        const next = Math.max(0, scrollY.current + delta);
        scrollRef.current?.scrollTo({ y: next, animated: false });
        scrollY.current = next;
        track();
      }
    }, 16);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag != null]);

  const startDrag = (item: T, index: number, e: GestureResponderEvent) => {
    const { pageX, pageY, locationX, locationY } = e.nativeEvent;
    finger.current = { pageX, pageY };
    grab.current = { dx: locationX, dy: locationY };
    gridRef.current?.measureInWindow((gx, gy) => {
      viewportRef.current?.measureInWindow((_vx, vy, _vw, vh) => {
        geo.current = {
          gridTop: gy,
          gridLeft: gx,
          scrollAtMeasure: scrollY.current,
          vpTop: vy,
          vpHeight: vh,
        };
        const col = index % columns;
        const row = Math.floor(index / columns);
        update({
          key: keyOf(item),
          from: index,
          to: index,
          x: col * (cellWidth + gap),
          y: row * (cellHeight + gap),
        });
      });
    });
  };

  const shown = drag ? previewOrder(items, drag.from, drag.to) : items;
  const dragged = drag ? items[drag.from] : null;
  const rows = Math.ceil(items.length / columns);

  return (
    <View style={styles.flex} ref={viewportRef} collapsable={false}>
      <ScrollView
        ref={scrollRef}
        scrollEnabled={!drag}
        onScroll={(e: NativeSyntheticEvent<NativeScrollEvent>) => {
          scrollY.current = e.nativeEvent.contentOffset.y;
        }}
        scrollEventThrottle={16}
        contentContainerStyle={{ padding: contentPadding }}
      >
        {header}
        <View
          ref={gridRef}
          collapsable={false}
          {...responder.panHandlers}
          style={{ height: rows * cellHeight + Math.max(0, rows - 1) * gap }}
        >
          {shown.map((item, i) => {
            const key = keyOf(item);
            const isDragged = drag?.key === key;
            const col = i % columns;
            const row = Math.floor(i / columns);
            return (
              <Pressable
                key={key}
                onPress={() => !dragRef.current && onPressItem(item)}
                onLongPress={e => startDrag(item, items.indexOf(item), e)}
                delayLongPress={280}
                accessibilityRole="button"
                accessibilityHint="Long-press and drag to reorder, or tap for page actions"
                style={[
                  styles.cell,
                  {
                    left: col * (cellWidth + gap),
                    top: row * (cellHeight + gap),
                    width: cellWidth,
                    height: cellHeight,
                  },
                ]}
              >
                {isDragged ? <View style={styles.placeholder} /> : renderCell(item, i)}
              </Pressable>
            );
          })}
          {drag && dragged ? (
            <View
              pointerEvents="none"
              style={[
                styles.ghost,
                { left: drag.x, top: drag.y, width: cellWidth, height: cellHeight },
              ]}
            >
              {renderCell(dragged, drag.to)}
            </View>
          ) : null}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  cell: { position: 'absolute' },
  placeholder: {
    flex: 1,
    borderRadius: radius.sm,
    borderWidth: 2,
    borderStyle: 'dashed',
    borderColor: paper.accent,
    backgroundColor: paper.accentSoft,
  },
  ghost: { position: 'absolute', transform: [{ scale: 1.05 }], ...elevation.e3 },
});
