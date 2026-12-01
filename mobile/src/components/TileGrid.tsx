import { useState } from "react";
import { StyleSheet, View } from "react-native";
import type { IconName } from "@/components/Icon";
import { Tile, type TileTone } from "@/components/Tile";
import { tourTapped, useTourTarget } from "@/components/Tour";
import { Press, T } from "@/components/ui";
import { font, mix, useTheme } from "@/theme";

/*
 * A group of places to go, as a grid of tiles rather than a long stack of rows: each tile a small
 * card with its coloured icon on top and its name under it. Three across for most groups; a group
 * of four is two by two, one or two items take a column each. With two across there's room for
 * the one-line description too. Used by More and Manage.
 */

export type GridItem = {
  key: string;
  icon: IconName;
  label: string;
  detail?: string;
  badge?: number;
  onPress: () => void;
  /** The guided tour's name for this tile ("more:/feed"), so it can point at it and hear the tap. */
  tourKey?: string;
  /** A tile that picks what shows below the grid (Setup) rather than opening a screen. */
  selected?: boolean;
};

const GAP = 10;

export function columnsFor(n: number) {
  if (n <= 2) return Math.max(n, 1);
  return n === 4 ? 2 : 3;
}

export function TileGrid({ items, tone }: { items: GridItem[]; tone: TileTone }) {
  const [width, setWidth] = useState(0);
  const cols = columnsFor(items.length);
  // A pixel of slack: the measured width can be a fraction short, which pushed the last tile
  // of a row onto a line of its own.
  const tileW = width ? Math.floor((width - GAP * (cols - 1) - 1) / cols) : 0;
  return (
    <View
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      style={{ flexDirection: "row", flexWrap: "wrap", gap: GAP }}
    >
      {tileW > 0 &&
        items.map((item) => (
          <Cell key={item.key} item={item} tone={tone} width={tileW} roomy={cols <= 2} wide={cols === 1} />
        ))}
    </View>
  );
}

function Cell({ item, tone, width, roomy, wide }: { item: GridItem; tone: TileTone; width: number; roomy: boolean; wide: boolean }) {
  const spot = useTourTarget(item.tourKey ?? `grid:${item.key}`);
  return (
    <View ref={spot} collapsable={false} style={{ width }}>
      <GridTile item={item} tone={tone} roomy={roomy} wide={wide} />
    </View>
  );
}

/** A tile: icon on top and name below; or, alone in its group (wide), icon beside the name so a
 *  single item isn't a tall, mostly empty card. */
function GridTile({ item, tone, roomy, wide }: { item: GridItem; tone: TileTone; roomy: boolean; wide: boolean }) {
  const p = useTheme();
  return (
    <Press
      accessibilityRole="button"
      accessibilityLabel={item.badge ? `${item.label}, ${item.badge} waiting` : item.label}
      accessibilityState={item.selected !== undefined ? { selected: item.selected } : undefined}
      scaleTo={0.96}
      onPress={() => {
        if (item.tourKey) tourTapped(item.tourKey);
        item.onPress();
      }}
      style={{
        backgroundColor: item.selected ? mix(p.accent, p.surface, p.mode === "dark" ? 22 : 12) : p.surface,
        borderColor: item.selected ? p.accent : p.line,
        borderWidth: item.selected ? 2 : p.cards.border ? StyleSheet.hairlineWidth * 2 : 0,
        borderRadius: Math.min(p.cards.radius, 18),
        paddingHorizontal: 12,
        paddingTop: wide ? 12 : 14,
        paddingBottom: 12,
        minHeight: wide ? 64 : roomy ? 112 : 104,
        gap: wide ? 12 : 10,
        flexDirection: wide ? "row" : "column",
        alignItems: wide ? "center" : "stretch",
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between" }}>
        <Tile icon={item.icon} tone={tone} size={36} />
        {item.badge ? (
          <View style={{ minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 6, backgroundColor: p.accent, alignItems: "center", justifyContent: "center" }}>
            <T variant="caption" style={{ color: p.onAccent }}>
              {item.badge}
            </T>
          </View>
        ) : null}
      </View>
      <View style={{ gap: 2, flex: wide ? 1 : undefined }}>
        <T variant="calloutStrong" numberOfLines={2} style={{ fontFamily: font.semibold, fontSize: 14, lineHeight: 18 }}>
          {item.label}
        </T>
        {roomy && item.detail ? (
          <T variant="caption" tone="ink3" numberOfLines={2} style={{ fontFamily: font.regular }}>
            {item.detail}
          </T>
        ) : null}
      </View>
    </Press>
  );
}
