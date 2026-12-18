// One HTML file that plays a character: the player's script and the character's data, nothing loaded from elsewhere.
import type { PlayerData } from '../player/main';

/** Text that is safe inside a <script> element: no "</script" or "<!--" can end or bend it. */
export const scriptSafe = (s: string) => s.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');
/** JSON that is safe inside a <script type="application/json"> element. */
export const jsonSafe = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c');
const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export function playerHtml(playerJs: string, data: PlayerData): string {
  return `<!DOCTYPE html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="generator" content="스파인 스튜디오"><title>${escapeHtml(data.title)}</title></head>
<body>
<script type="application/json" id="spine-studio-data">${jsonSafe(data)}</script>
<script>${scriptSafe(playerJs)}</script>
</body></html>
`;
}
