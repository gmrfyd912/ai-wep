// 공개 개인정보처리방침·이용약관 웹페이지를 만든다: _site/privacy/index.html (8개 언어, 위에서 고름)
// 내용은 src/legal/*.json (앱 화면과 같은 글). 실행: node tools/web/build-privacy.mjs <출력 폴더>
import fs from "node:fs";
import path from "node:path";

const out = process.argv[2] || "_site/privacy";
const LANGS = [["ko", "한국어"], ["en", "English"], ["vi", "Tiếng Việt"], ["th", "ภาษาไทย"], ["fil", "Filipino"],
  ["uz", "O'zbekcha"], ["id", "Bahasa Indonesia"], ["es", "Español"]];
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function section(s) {
  let h = s.h ? `<h3>${esc(s.h)}</h3>` : "";
  if (s.rows) {
    const [head, ...body] = s.rows;
    h += `<div class="tw"><table><thead><tr>${head.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>`
      + body.map((r) => `<tr>${r.map((c, i) => `<td data-l="${esc(head[i])}">${esc(c)}</td>`).join("")}</tr>`).join("")
      + "</tbody></table></div>";
  }
  for (const p of s.p || []) h += `<p>${esc(p)}</p>`;
  return h;
}

const blocks = LANGS.map(([code]) => {
  const d = JSON.parse(fs.readFileSync(path.join("src/legal", `${code}.json`), "utf8"));
  return `<article lang="${code}" data-lang="${code}" hidden>
<h1>${esc(d.privacyTitle)}</h1><p class="eff">${esc(d.effective)}</p>${d.note ? `<p class="note">${esc(d.note)}</p>` : ""}
<nav><a href="#terms-${code}">${esc(d.termsTitle)} ↓</a></nav>
${d.privacy.map(section).join("\n")}
<h2 id="terms-${code}">${esc(d.termsTitle)}</h2>
${d.terms.map(section).join("\n")}
</article>`;
}).join("\n");

const html = `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>AI W.E.P 개인정보처리방침 · Privacy policy</title>
<style>
:root{color-scheme:light dark;--bg:light-dark(#fff,#111621);--ink:light-dark(#1b2230,#e6e9ef);--mut:light-dark(#5b6475,#9aa3b5);--line:light-dark(#dfe3ea,#2a3242);--head:light-dark(#1E2A4A,#cfd8ee)}
*{box-sizing:border-box;min-width:0}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.6 system-ui,-apple-system,"Noto Sans KR",sans-serif}
header{background:#1E2A4A;color:#fff;padding:16px max(5vw,16px);display:flex;gap:12px;align-items:center;flex-wrap:wrap}
header b{font-size:18px;flex:1}select{font-size:16px;padding:8px 10px;border-radius:8px;min-height:44px}
main{max-width:860px;margin:0 auto;padding:24px max(5vw,16px) 64px}
h1{font-size:30px;line-height:1.15;margin:8px 0;color:var(--head)}h2{font-size:24px;margin:48px 0 8px;color:var(--head);border-top:2px solid var(--line);padding-top:24px}
h3{font-size:18px;margin:28px 0 6px}.eff,.note{color:var(--mut);margin:4px 0}.note{font-style:italic}nav{margin:12px 0}
a{color:light-dark(#1f5fbf,#8fb6ff)}.tw{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:14px;margin:8px 0}
th,td{border:1px solid var(--line);padding:8px;text-align:start;vertical-align:top}th{background:light-dark(#f1f4f9,#1b2232)}
@media(max-width:640px){thead{display:none}tr{display:block;border:1px solid var(--line);margin:8px 0;padding:6px}td{display:block;border:0;padding:3px 0}td::before{content:attr(data-l) " · ";color:var(--mut);font-size:13px}}
</style></head><body>
<header><b>AI W.E.P</b><label><span hidden>Language</span><select id="lang">${LANGS.map(([c, n]) => `<option value="${c}">${esc(n)}</option>`).join("")}</select></label></header>
<main>${blocks}</main>
<script>{
const sel=document.getElementById('lang');const codes=[...sel.options].map(o=>o.value);
function show(c){if(!codes.includes(c))c='ko';sel.value=c;document.documentElement.lang=c;for(const a of document.querySelectorAll('article'))a.hidden=a.dataset.lang!==c;}
const q=new URLSearchParams(location.search).get('lang');const nav=(navigator.language||'ko').slice(0,2).replace('tl','fil');
show(q||(codes.includes(nav)?nav:'ko'));sel.addEventListener('change',()=>{show(sel.value);history.replaceState(null,'','?lang='+sel.value);});
}</script></body></html>
`;
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, "index.html"), html);
console.log("privacy page:", path.join(out, "index.html"));
