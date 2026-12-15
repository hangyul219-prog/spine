// The exported page keeps its data and script whole, even when names hold text that could end a <script> element.
import { describe, expect, it } from 'vitest';
import { jsonSafe, playerHtml, scriptSafe } from '../src/io/webplayer';

describe('web player page', () => {
  it('puts the data where JSON.parse reads it back exactly, with no way to close the element early', () => {
    const data: any = { title: 'a</script><b>&"', doc: { skeleton: {}, bones: [{ name: '</SCRIPT>' }], animations: { '<!--x': {} } }, images: {} };
    const html = playerHtml('window.ok = "</script>"; // <!-- x', data);
    expect(html.match(/<\/script>/gi)!.length).toBe(2); // only the two real closing tags
    const json = html.split('id="spine-studio-data">')[1].split('</script>')[0];
    expect(JSON.parse(json)).toEqual(data);
    expect(html).toContain('<title>a&lt;/script&gt;&lt;b&gt;&amp;&quot;</title>');
    expect(jsonSafe('<')).toBe('"\\u003c"');
    // The script still means the same: the escaped slash and bang are plain characters inside a string.
    expect(new Function(`${scriptSafe('var s = "</script><!--";')} return s;`)()).toBe('</script><!--');
  });
});
