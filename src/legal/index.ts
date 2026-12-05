/** 개인정보처리방침·이용약관 (8개 언어, 한국어가 기준).
 * 같은 JSON 으로 앱 화면(설정 › 개인정보처리방침, 동의 화면)과 공개 웹페이지(/ai-wep/privacy/)를 만든다.
 * 방침을 크게 바꾸면 server/privacy.py 의 CONSENT_VERSION 을 올린다 → 모두 다시 동의. */
import en from "./en.json";
import es from "./es.json";
import fil from "./fil.json";
import id from "./id.json";
import ko from "./ko.json";
import th from "./th.json";
import uz from "./uz.json";
import vi from "./vi.json";

export type LegalSection = { h?: string; p?: string[]; rows?: string[][] };
export type LegalDoc = {
  privacyTitle: string;
  termsTitle: string;
  note: string;
  effective: string;
  privacy: LegalSection[];
  terms: LegalSection[];
};

const DOCS: Record<string, LegalDoc> = { ko, en, vi, th, fil, uz, id, es };

export function legalDoc(lang: string): LegalDoc {
  return DOCS[lang] ?? DOCS.en;
}

/** 공개 웹페이지 주소 (스토어 등록에도 이 주소) */
export const PRIVACY_URL = "https://gmrfyd912.github.io/ai-wep/privacy/";
