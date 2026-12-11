/**
 * 관리자 "분석 시간" 화면 문구 (시스템 관리자만 보는 화면). 한국어·영어만 두고 나머지 언어는 영어를 쓴다.
 */
export const atimeKo = {
  atm_title: "분석 시간",
  atm_desc: "사진 분석 단계별 걸린 시간·느린 단계",
  atm_intro: "사진 한 장을 분석하는 데 단계마다 몇 초 걸렸는지 최근 분석 {{n}}건으로 보여 줘요. 평균이 가장 긴 단계에 '가장 느림' 표시가 붙어요.",
  atm_empty: "아직 시간이 적힌 분석이 없어요. 이 기능이 들어간 뒤에 올린 사진부터 쌓여요.",
  atm_period: "{{from}} ~ {{to}}",
  atm_total: "전체",
  atm_colStage: "단계",
  atm_colAvg: "평균",
  atm_colMedian: "가운데",
  atm_colMax: "가장 김",
  atm_slowest: "가장 느림",
  atm_legend: "평균 = 모두 더해 나눈 값 · 가운데 = 줄 세웠을 때 한가운데 값(평소 값) · 가장 김 = 가장 오래 걸린 한 번 · 전체 = [분석 시작]을 누른 때부터 결과가 열릴 때까지",
  atm_slowTitle: "오래 걸린 분석 {{n}}건",
  atm_slowHint: "한 줄을 누르면 그 분석 결과가 열려요.",
  atm_slowRow: "총 {{n}}초",
  atm_slowStage: "{{stage}} {{n}}초",
  atm_queued: "보낼 사진함",
  atm_sec: "{{n}}초",
};

export const atimeEn: typeof atimeKo = {
  atm_title: "Analysis time",
  atm_desc: "Time per photo-analysis step, and the slow step",
  atm_intro: "Shows how many seconds each step took to analyze one photo, from the latest {{n}} analyses. The step with the longest average is marked 'Slowest'.",
  atm_empty: "No analyses with times yet. Times are recorded for photos uploaded after this feature was added.",
  atm_period: "{{from}} – {{to}}",
  atm_total: "Total",
  atm_colStage: "Step",
  atm_colAvg: "Average",
  atm_colMedian: "Median",
  atm_colMax: "Longest",
  atm_slowest: "Slowest",
  atm_legend: "Average = sum divided by count · Median = the middle value when sorted (the usual time) · Longest = the single slowest run · Total = from tapping Start analysis until the result opens",
  atm_slowTitle: "{{n}} slowest analyses",
  atm_slowHint: "Tap a row to open that analysis result.",
  atm_slowRow: "{{n}} s in total",
  atm_slowStage: "{{stage}} {{n}} s",
  atm_queued: "Outbox",
  atm_sec: "{{n}} s",
};
