import { useState } from "react";
import { RefreshControl } from "react-native";
import { useTheme } from "@/theme";

/** Pull down to reload a detail screen: pass each query's refetch. */
export function PullToRefresh({ refetch, ...rest }: { refetch: (() => Promise<unknown>)[] } & Record<string, unknown>) {
  const p = useTheme();
  const [refreshing, setRefreshing] = useState(false);
  return (
    <RefreshControl
      {...rest}
      refreshing={refreshing}
      tintColor={p.accent}
      colors={[p.accent]}
      onRefresh={async () => {
        setRefreshing(true);
        try {
          await Promise.all(refetch.map((f) => f()));
        } finally {
          setRefreshing(false);
        }
      }}
    />
  );
}
