// Linked images folder (Spine's images path that reloads on change): pick a folder once, and when an artist saves
// a picture there it is redrawn here within a couple of seconds. Uses the browser's folder access (Chrome, Edge);
// elsewhere, dropping the changed files on the window replaces the pictures of the same name.
import { matchImageFiles } from '../model/imagematch';
import { decodeImage, entryFromCanvas } from './images';
import type { Editor } from './state';
import { toast } from './ui';

type FileH = { kind: 'file'; name: string; getFile(): Promise<File> };
type DirH = { kind: 'directory'; name: string; values(): AsyncIterable<FileH | DirH> };

interface Watch { dir: DirH; files: Map<string, FileH>; seen: Map<string, string>; timer: number; busy: boolean }
let watch: Watch | null = null;

export const folderLinkAvailable = () => typeof (window as any).showDirectoryPicker === 'function';
export const linkedFolder = () => watch?.dir.name ?? null;

async function list(dir: DirH, prefix = '', out = new Map<string, FileH>(), depth = 0): Promise<Map<string, FileH>> {
  if (depth > 6 || out.size > 3000) return out;
  for await (const e of dir.values()) {
    if (e.name.startsWith('.')) continue;
    if (e.kind === 'directory') await list(e, `${prefix}${e.name}/`, out, depth + 1);
    else if (/\.(png|jpe?g|webp)$/i.test(e.name)) out.set(prefix + e.name, e);
  }
  return out;
}

/** Reads every picture file, puts in the ones that changed since last look, and adds new ones. */
async function sync(ed: Editor, first: boolean) {
  const w = watch;
  if (!w || w.busy) return;
  w.busy = true;
  try {
    w.files = await list(w.dir);
    const { matched, fresh } = matchImageFiles([...w.files.keys()], [...ed.images.keys()]);
    const changed: string[] = [], added: string[] = [];
    for (const [path, h] of w.files) {
      const name = matched.get(path) ?? fresh.get(path);
      if (!name) continue;
      let f: File;
      try { f = await h.getFile(); } catch { continue; }
      const stamp = `${f.lastModified}:${f.size}`;
      if (w.seen.get(path) === stamp) continue;
      const was = w.seen.has(path);
      w.seen.set(path, stamp);
      // On first link the folder is the source: take every file. Later, only what changed.
      if (!first && !was && matched.has(path)) continue;
      try {
        const old = ed.images.get(name);
        const e = entryFromCanvas(name, await decodeImage(f));
        ed.images.set(name, e);
        (old ? changed : added).push(name);
      } catch { /* a file still being written: next look */ w.seen.delete(path); }
    }
    if (changed.length || added.length) {
      ed.rebuild(); ed.emit('images');
      const say = (l: string[]) => l.length > 3 ? `${l.slice(0, 3).join(', ')} 외 ${l.length - 3}개` : l.join(', ');
      toast([changed.length ? `그림 ${changed.length}개를 새로 그렸어요: ${say(changed)}.` : '', added.length ? `새 그림 ${added.length}개를 이미지 패널에 넣었어요: ${say(added)}.` : ''].filter(Boolean).join(' '));
    } else if (first) toast(`폴더 ${w.dir.name}을(를) 연결했어요. 그림 파일을 고쳐 저장하면 여기서 바로 바뀌어요.`);
  } finally { w.busy = false; }
}

export async function linkImageFolder(ed: Editor) {
  if (!folderLinkAvailable()) { toast('이 브라우저는 폴더 연결을 못 해요 (크롬·엣지에서 돼요). 고친 그림 파일을 창에 끌어다 놓으면 같은 이름 그림이 바뀌어요.'); return; }
  let dir: DirH;
  try { dir = await (window as any).showDirectoryPicker({ id: 'spine-images', mode: 'read' }); } catch { return; }
  unlinkImageFolder(ed, true);
  watch = { dir, files: new Map(), seen: new Map(), timer: 0, busy: false };
  await sync(ed, true);
  const tick = () => { if (watch && !document.hidden) void sync(ed, false); };
  watch.timer = window.setInterval(tick, 1500);
  ed.emit('ui');
}

export function unlinkImageFolder(ed: Editor, quiet = false) {
  if (!watch) return;
  clearInterval(watch.timer);
  const n = watch.dir.name;
  watch = null;
  if (!quiet) { toast(`폴더 ${n} 연결을 끊었어요. 그림은 그대로 남아요.`); ed.emit('ui'); }
}

/** For tests: look at the folder now instead of waiting for the next tick. */
export const syncImageFolder = (ed: Editor) => sync(ed, false);
