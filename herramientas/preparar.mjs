import { cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

export async function prepare() {
  const pages = [{ path: '/index.html', title: 'Página de inicio' }];
  const folders = await readdir('.', { withFileTypes: true });
  for (const folder of folders) {
    if (!folder.isDirectory() || ['admin', 'panel', 'node_modules'].includes(folder.name) || folder.name.startsWith('.')) continue;
    try {
      const html = await readFile(resolve(folder.name, 'index.html'), 'utf8');
      const title = html.match(/<h1[^>]*>(.*?)<\/h1>/s)?.[1]?.replace(/<[^>]*>/g, '') || folder.name;
      pages.push({ path: '/' + folder.name + '/index.html', title });
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  await mkdir('.public', { recursive: true });
  for (const name of ['assets', 'admin', 'styles.css', 'script.js', 'robots.txt', 'sitemap.xml', ...pages.map(page => page.path.slice(1))]) {
    await cp(name, resolve('.public', name), { recursive: true });
  }
  await writeFile('servidor/pages.json', JSON.stringify(pages, null, 2));
}
if (process.argv[1] === resolve('herramientas/preparar.mjs')) await prepare();
