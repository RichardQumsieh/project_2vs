/** Builds the self-contained HTML document that renders one chat message with KaTeX (offline). */

import katex from "katex";
import "katex/contrib/mhchem";
import { contentDirection } from "./bidi";
import { KATEX_CSS } from "./katex-assets.generated";
import { parseMathText, type MathSegment } from "./math-text";

export type MathHtmlTheme = {
  ink: string;
  muted: string;
  accent: string;
  errorInk: string;
  fontSize?: number;
  lineHeight?: number;
};

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
}

function renderTex(tex: string, display: boolean, errorInk: string): string {
  try {
    return katex.renderToString(tex, {
      displayMode: display,
      throwOnError: false,
      strict: "ignore",
      trust: false,
      output: "htmlAndMathml",
      errorColor: errorInk,
    });
  } catch {
    return '<code class="tex-error">' + escapeHtml(tex) + "</code>";
  }
}

function segmentHtml(segment: MathSegment, theme: MathHtmlTheme): string {
  if (segment.type === "text") return escapeHtml(segment.text);
  const body = renderTex(segment.tex, segment.type === "display", theme.errorInk);
  const attrs = ' dir="ltr" data-tex="' + escapeHtml(segment.tex) + '" data-raw="' + escapeHtml(segment.raw) + '"';
  return segment.type === "display"
    ? '<div class="math-display"' + attrs + ">" + body + "</div>"
    : '<span class="math-inline"' + attrs + ">" + body + "</span>";
}

const cache = new Map<string, string>();
const CACHE_LIMIT = 120;

/** Full HTML for a message. Cached per text, colours and direction so long chats stay smooth. */
export function buildMathHtml(text: string, theme: MathHtmlTheme, layoutRtl = false): string {
  const fontSize = theme.fontSize ?? 15;
  const lineHeight = theme.lineHeight ?? 20;
  const dir = contentDirection(text.replace(/\$[^$]*\$/g, " "), layoutRtl);
  const key = [text, theme.ink, theme.muted, theme.accent, theme.errorInk, fontSize, lineHeight, dir].join("\u0000");
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const body = parseMathText(text).map((segment) => segmentHtml(segment, theme)).join("");
  const html = "<!DOCTYPE html><html dir=\"" + dir + "\"><head><meta charset=\"utf-8\">\n"
+ "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no\">\n"
+ "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; font-src data:; script-src 'unsafe-inline'; img-src data:;\">\n"
+ "<style>" + KATEX_CSS + "</style>\n<style>\n"
+ "html,body{margin:0;padding:0;background:transparent;-webkit-text-size-adjust:100%;}\n"
+ "body{color:" + theme.ink + ";font-family:-apple-system,Roboto,\"Noto Sans\",\"Noto Naskh Arabic\",\"Noto Sans Arabic\",sans-serif;font-size:" + fontSize + "px;line-height:" + lineHeight + "px;white-space:pre-wrap;overflow-wrap:anywhere;-webkit-tap-highlight-color:transparent;user-select:text;-webkit-user-select:text;}\n"
+ "#c{padding:1px 0;}\n"
+ ".math-inline{display:inline-block;max-width:100%;overflow-x:auto;overflow-y:hidden;vertical-align:middle;unicode-bidi:isolate;white-space:nowrap;padding:1px 0;}\n"
+ ".math-inline .katex{font-size:1.06em;}\n"
+ ".math-display{display:block;overflow-x:auto;overflow-y:hidden;margin:6px 0;padding:2px 0 4px;direction:ltr;text-align:center;-webkit-overflow-scrolling:touch;white-space:normal;}\n"
+ ".math-display .katex-display{margin:0.2em 0;}\n"
+ ".math-display .katex{font-size:1.12em;}\n"
+ ".katex{color:inherit;}\n"
+ ".tex-error{color:" + theme.errorInk + ";font-family:monospace;}\n"
+ ".math-inline.copied,.math-display.copied{outline:1.5px solid " + theme.accent + ";border-radius:6px;}\n"
+ ".more-end{-webkit-mask-image:linear-gradient(to right,#000 calc(100% - 26px),rgba(0,0,0,0.12));mask-image:linear-gradient(to right,#000 calc(100% - 26px),rgba(0,0,0,0.12));}\n"
+ ".more-start{-webkit-mask-image:linear-gradient(to left,#000 calc(100% - 26px),rgba(0,0,0,0.12));mask-image:linear-gradient(to left,#000 calc(100% - 26px),rgba(0,0,0,0.12));}\n"
+ ".more-start.more-end{-webkit-mask-image:linear-gradient(to right,rgba(0,0,0,0.12),#000 26px,#000 calc(100% - 26px),rgba(0,0,0,0.12));mask-image:linear-gradient(to right,rgba(0,0,0,0.12),#000 26px,#000 calc(100% - 26px),rgba(0,0,0,0.12));}\n"
+ "::-webkit-scrollbar{height:3px;}\n"
+ "::-webkit-scrollbar-thumb{background:" + theme.muted + ";border-radius:3px;}\n"
+ "</style></head><body><div id=\"c\">" + body + "</div>\n"
+ "<script>\n"
+ "(function(){\n"
+ "var post=function(m){try{window.ReactNativeWebView.postMessage(JSON.stringify(m));}catch(e){}};\n"
+ "var last=0;\n"
+ "var report=function(){var h=Math.ceil(document.getElementById('c').getBoundingClientRect().height)+2;if(h!==last){last=h;post({type:'height',height:h});}};\n"
+ "if(window.ResizeObserver){new ResizeObserver(report).observe(document.getElementById('c'));}\n"
+ "window.addEventListener('load',report);\n"
+ "if(document.fonts&&document.fonts.ready){document.fonts.ready.then(report);}\n"
+ "setTimeout(report,60);setTimeout(report,300);\n"
+ "var maths=document.querySelectorAll('.math-display,.math-inline');\n"
+ "var markOverflow=function(){for(var k=0;k<maths.length;k++){var el=maths[k];var max=el.scrollWidth-el.clientWidth;var x=Math.abs(el.scrollLeft);el.classList.toggle('more-end',max>2&&x<max-2);el.classList.toggle('more-start',max>2&&x>2);}};\n"
+ "markOverflow();setTimeout(markOverflow,300);if(document.fonts&&document.fonts.ready){document.fonts.ready.then(markOverflow);}\n"
+ "window.addEventListener('resize',markOverflow);\n"
+ "for(var j=0;j<maths.length;j++){maths[j].addEventListener('scroll',markOverflow,{passive:true});}\n"
+ "var timer=null,startX=0,startY=0,target=null;\n"
+ "var clear=function(){if(timer){clearTimeout(timer);timer=null;}};\n"
+ "document.addEventListener('touchstart',function(e){\n"
+ "clear();\n"
+ "var el=e.target&&e.target.closest?e.target.closest('[data-tex]'):null;\n"
+ "if(!el)return;\n"
+ "var t=e.touches[0];startX=t.clientX;startY=t.clientY;target=el;\n"
+ "timer=setTimeout(function(){timer=null;post({type:'copy',tex:target.getAttribute('data-tex'),raw:target.getAttribute('data-raw')});target.classList.add('copied');setTimeout(function(){target&&target.classList.remove('copied');},700);},450);\n"
+ "},{passive:true});\n"
+ "document.addEventListener('touchmove',function(e){var t=e.touches[0];if(Math.abs(t.clientX-startX)>8||Math.abs(t.clientY-startY)>8)clear();},{passive:true});\n"
+ "document.addEventListener('touchend',clear,{passive:true});\n"
+ "document.addEventListener('touchcancel',clear,{passive:true});\n"
+ "document.addEventListener('contextmenu',function(e){var el=e.target&&e.target.closest?e.target.closest('[data-tex]'):null;if(el){e.preventDefault();post({type:'copy',tex:el.getAttribute('data-tex'),raw:el.getAttribute('data-raw')});}});\n"
+ "})();\n"
+ "<\/script></body></html>";
  cache.set(key, html);
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
  return html;
}

export function clearMathHtmlCache() {
  cache.clear();
}
