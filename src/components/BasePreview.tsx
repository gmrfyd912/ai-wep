import { useMemo } from "react";
import { Image, View } from "react-native";
import Svg, { Polygon } from "react-native-svg";

import { BattleCanvas } from "@/game/BattleCanvas";
import { battleGeom } from "@/game/battleGeom";
import META from "@/game/yardArt.json";
import { YARD_IMAGES } from "@/game/yardImages";
import type { GameBattle, GameWarKind } from "@/lib/api";
import { artName } from "@/screens/GameMap";

/**
 * 상대 기지(해적 기지·다른 조선소)를 전투 지도와 같은 새 그림으로 보여 주는 멈춘 그림.
 * 정찰 창의 작은 지도와 출동 준비 화면에서 씀. ships 를 주면 출발 자리(오른쪽 바다)에 내 전투함도 그림.
 */
export function BasePreview({ width, height, map, base, user, ships }: {
  width: number; height: number;
  map: { w: number; h: number; land: number };
  base: { id?: number; type: string; level: number; x: number; y: number; w: number; h: number }[];
  /** 다른 교육생 조선소 (아니면 해적 기지 그림) */
  user: boolean;
  ships?: GameWarKind[];
}) {
  const battle = useMemo(() => {
    const list = (ships ?? []).slice(0, 6);
    return {
      id: "preview", kind: user ? "raid" : "pirate", tick_sec: 1, stars: 0, pct: 0, ticks: 1,
      map: { w: map.w, h: map.h, land: map.land },
      base: base.map((o, k) => ({ ...o, id: k, max: 1 })),
      ships: list.map((kind, k) => ({ id: `p${k}`, kind, max_hp: 1, hp: 1, out: false, weapons: [] })),
      frames: [{
        s: list.map((_, k) => [map.w - 1.4, map.h / 2 + (k - (list.length - 1) / 2) * 1.6, 1, 0]),
        b: base.map(() => 1), f: [],
      }],
      events: [],
    } as unknown as GameBattle;
  }, [map.w, map.h, map.land, base, user, ships]);
  const geo = useMemo(() => battleGeom(map.w, map.h, width / height), [map.w, map.h, width, height]);
  const W = width / geo.one.width;
  return (
    <View style={{ width, height, borderRadius: 10, overflow: "hidden", backgroundColor: "#2487CC" }} pointerEvents="none">
      <BattleCanvas width={width} height={height} W={W} battle={battle} i={0} cheer={0} tickMs={1000} />
    </View>
  );
}

const SPR = META.sprites as Record<string, { w: number; h: number; pw: number; ph: number; ax: number; ay: number }>;

/**
 * 정찰 창의 작은 기지 그림: 전투 지도와 같은 건물 그림을 멈춘 사진처럼 놓음.
 * (움직임이 없어 그림판을 따로 띄우지 않고 그림 파일을 바로 놓는다. 작은 창에 그림판을 하나 더 띄우지 않으려고)
 */
export function BaseMini({ width, height, map, base, user }: {
  width: number; height: number;
  map: { w: number; h: number; land: number };
  base: { type: string; level: number; x: number; y: number; w: number; h: number }[];
  user: boolean;
}) {
  const geo = useMemo(() => battleGeom(map.w, map.h, width / height), [map.w, map.h, width, height]);
  const W = width / geo.one.width, P = geo.P(W), k = W / META.cellPx;
  const far = (map.w + map.h) * 2;
  const pts = (a: [number, number][]) => a.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
  const list = base
    .map((o) => ({ o, name: !user && o.type === "hq" ? "pirate_hq" : o.type === "hut" ? "pirate_hut" : artName({ ...o, level: Math.max(1, o.level) } as never) }))
    .filter((v): v is { o: (typeof base)[number]; name: string } => !!v.name && !!SPR[v.name] && !!YARD_IMAGES[v.name])
    .sort((a, b) => a.o.x + a.o.w + a.o.y + a.o.h - (b.o.x + b.o.w + b.o.y + b.o.h));
  return (
    <View style={{ width, height, borderRadius: 10, overflow: "hidden", backgroundColor: "#2487CC" }} pointerEvents="none">
      <Svg width={width} height={height} style={{ position: "absolute" }}>
        <Polygon points={pts([P(-far, -far), P(map.land, -far), P(map.land, map.h + far), P(-far, map.h + far)])} fill={user ? "#7DB85A" : "#DCC68C"} />
        <Polygon points={pts([P(0, 0), P(map.land, 0), P(map.land, map.h), P(0, map.h)])} fill={user ? "#CFCABD" : "#E6D29A"} />
        <Polygon points={pts([P(map.land, -far), P(map.land + 0.4, -far), P(map.land + 0.4, map.h + far), P(map.land, map.h + far)])} fill="#FFFFFF" opacity={0.45} />
      </Svg>
      {list.map(({ o, name }, i) => {
        const m = SPR[name], c = P(o.x + o.w / 2, o.y + o.h / 2);
        const cx = m.ax + ((m.w - m.h) * META.cellPx) / 4, cy = m.ay + ((m.w + m.h) * META.cellPx) / 8;
        return <Image key={i} source={YARD_IMAGES[name]} style={{ position: "absolute", left: c[0] - cx * k, top: c[1] - cy * k, width: m.pw * k, height: m.ph * k }} resizeMode="stretch" />;
      })}
    </View>
  );
}
