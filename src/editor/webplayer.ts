// 파일 > 웹 페이지로 내보내기: the character as one HTML file that plays in any browser, with its animations, skins
// and event sounds, like the Spine Web Player but with nothing to host or load.
import type { Editor } from './state';
import { canvasToPng } from './images';
import { soundBytes } from './audio';
import { usedImages } from '../io/dd';
import { playerHtml } from '../io/webplayer';
import type { PlayerData } from '../player/main';
import { checkField, dialog, download, h, selectField, textField, toast } from './ui';

const b64 = (bytes: Uint8Array) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };

export interface WebPlayerOptions { title?: string; anim?: string | null; skin?: string | null; bg?: string; sounds?: boolean }

/** Builds the page. Returns the HTML and what was left out. */
export async function webPlayerPage(ed: Editor, o: WebPlayerOptions = {}): Promise<{ html: string; missing: string[] }> {
  const { default: js } = await import('../../player-dist/player.js?raw');
  const images: Record<string, string> = {}, missing: string[] = [];
  for (const n of usedImages(ed.doc)) {
    const e = ed.images.get(n);
    if (!e) { missing.push(n); continue; }
    images[n] = 'data:image/png;base64,' + b64(await canvasToPng(e.canvas));
  }
  const sounds: Record<string, string> = {};
  if (o.sounds !== false) for (const ev of Object.values(ed.doc.events ?? {})) {
    const bytes = ev.audio ? soundBytes(ev.audio) : undefined;
    if (ev.audio && bytes) sounds[ev.audio] = b64(bytes);
  }
  const data: PlayerData = { title: o.title || ed.projectName, doc: ed.doc, images, sounds, anim: o.anim ?? ed.anim, skin: o.skin ?? ed.skin, bg: o.bg ?? 'check' };
  return { html: playerHtml(js, data), missing };
}

export async function webPlayerDialog(ed: Editor) {
  const anims = Object.keys(ed.doc.animations ?? {}), skins = (ed.doc.skins ?? []).map((s) => s.name);
  const st: WebPlayerOptions = { title: ed.projectName, anim: ed.anim ?? anims[0] ?? null, skin: ed.skin ?? skins.find((s) => s !== 'default') ?? null, bg: 'check', sounds: true };
  const hasSounds = Object.values(ed.doc.events ?? {}).some((e) => e.audio && soundBytes(e.audio));
  const body = h('div', { class: 'form' },
    textField('페이지 제목', st.title!, (v) => { st.title = v; }),
    ...(anims.length ? [selectField('처음 재생할 애니메이션', st.anim ?? '', anims.map((a) => [a, a]), (v) => { st.anim = v; })] : []),
    ...(skins.length > 1 ? [selectField('처음 스킨', st.skin ?? 'default', skins.map((s) => [s, s]), (v) => { st.skin = v; })] : []),
    selectField('배경', 'check', [['check', '체크무늬'], ['dark', '어둡게'], ['light', '밝게'], ['none', '투명 (OBS나 다른 웹 페이지 위에)']], (v) => { st.bg = v; }),
    ...(hasSounds ? [checkField('이벤트 소리 넣기', true, (v) => { st.sounds = v; })] : []),
    h('div', { class: 'info' }, '그림과 소리까지 다 들어 있는 HTML 파일 하나가 나와요. 더블클릭하면 브라우저에서 열리고, 메신저로 보내거나 아무 웹 서버에 올려도 그대로 재생돼요. 보는 사람은 애니메이션·스킨·속도·배경을 고르고, 끌어서 옮기고 휠로 확대할 수 있어요.'));
  await dialog('웹 페이지로 내보내기', body, [
    ['내보내기', async () => {
      const { html, missing } = await webPlayerPage(ed, st);
      download(`${(st.title || ed.projectName).replace(/[\\/:*?"<>|]/g, '_')}.html`, html, 'text/html');
      const kb = Math.round(new Blob([html]).size / 1024);
      toast(`웹 페이지(${kb >= 1024 ? (kb / 1024).toFixed(1) + 'MB' : kb + 'KB'})를 내보냈어요.${missing.length ? ` 없는 그림 ${missing.length}개는 빠졌어요.` : ''}`, 4500);
    }],
    ['닫기', () => {}],
  ]);
}
