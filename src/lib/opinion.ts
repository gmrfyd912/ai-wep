/** 종합 결과 평가표 최종 의견 글 → 칸 나누기 (서버 final_report.parse_opinion 과 같은 규칙).
 * "[강점]" 줄과 예전 "강점: …" 모양을 모두 읽고, 줄 앞 •·-·* 는 뗀다. 칸 이름이 하나도 없으면 key "" 칸 하나. */
export type OpinionKey = "summary" | "strengths" | "improve" | "career" | "";
export type OpinionSection = { key: OpinionKey; lines: string[] };

const ALIAS: Record<string, OpinionKey> = {
  요약: "summary", 한줄요약: "summary", 총평: "summary",
  강점: "strengths", 잘한점: "strengths",
  보완할점: "improve", 보완점: "improve", 개선할점: "improve",
  추천진로방향: "career", 추천진로: "career", 진로방향: "career", 진로: "career",
};

export function parseOpinion(text: string): OpinionSection[] {
  const out: OpinionSection[] = [];
  let cur: OpinionSection | null = null;
  for (const raw of (text || "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const m = line.match(/^\[([^\]]{1,12})\]\s*(.*)$/) ?? line.match(/^([가-힣 ]{2,8})\s*[:：]\s*(.*)$/);
    const key = m ? ALIAS[m[1].replace(/\s/g, "")] : undefined;
    let rest: string;
    if (m && key) {
      cur = { key, lines: [] };
      out.push(cur);
      rest = m[2].trim();
    } else {
      rest = line;
      if (!cur) {
        cur = { key: "", lines: [] };
        out.push(cur);
      }
    }
    rest = rest.replace(/^[•\-·*]\s*/, "").trim();
    if (rest) cur.lines.push(rest);
  }
  return out.filter((s) => s.lines.length || s.key);
}

/** 칸 이름이 하나라도 있으면 칸별로 보여 줄 수 있음 */
export const hasSections = (s: OpinionSection[]) => s.some((x) => x.key);
