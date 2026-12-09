import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

export async function startComponentPreview() {
  const assets = new Set([
    'tokens.css',
    'style.css',
    'comments.css',
    'ui-elements.js',
    'icons.js',
    'comment-elements.js',
  ]);
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url!, 'http://localhost');
      if (assets.has(url.pathname.slice(1))) {
        const file = url.pathname.slice(1);
        const content = await readFile(new URL('../public/' + file, import.meta.url));
        response
          .writeHead(200, { 'Content-Type': file.endsWith('.css') ? 'text/css' : 'text/javascript' })
          .end(content);
      } else if (url.pathname === '/') {
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
          .end(`<!doctype html><html lang="en-US"><head>
<link rel="stylesheet" href="/tokens.css"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/comments.css">
<style>body{display:grid;place-items:center}main{width:320px;padding:16px;background:var(--surface);border-radius:var(--radius-panel)}.preview-icons{display:flex;gap:16px}</style>
</head><body><main id="preview" class="adg-comment-card"></main><script type="module">
import {makeRow} from '/ui-elements.js';
import {editor,closeButton} from '/comment-elements.js';
import {icon} from '/icons.js';
const id=new URL(location.href).searchParams.get('id'), root=document.querySelector('main');
document.documentElement.dataset.theme=matchMedia('(prefers-color-scheme:dark)').matches?'dark':'light';
if(id.startsWith('component.row-')){
 const row=makeRow('app-window','Project Home',3);row.disabled=id.endsWith('disabled');
 if(id.endsWith('selected'))row.setAttribute('aria-current','true');
 row.onclick=()=>row.setAttribute('aria-current',String(row.getAttribute('aria-current')!=='true'));
 root.append(row);
}else if(id.startsWith('component.editor-')){
 const input=editor('Reply…','Reply',async()=>{root.dataset.submitted='true'});root.append(input.form);
}else if(id==='component.close')root.append(closeButton('Close thread',()=>{root.dataset.closed='true'}));
else if(id==='component.icons'){
 root.className='preview-icons';for(const name of ['component','app-window','message-square','panel-right']){
 const node=document.createElement('span');node.innerHTML=icon(name,24);root.append(node);
 }
}else throw Error('Unknown component scene: '+id);
root.dataset.ready='true';
</script></body></html>`);
      } else response.writeHead(404).end();
    } catch (error) {
      response.writeHead(500).end(error instanceof Error ? error.message : String(error));
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('The component fixture did not bind a TCP port.');
  return {
    url: 'http://127.0.0.1:' + address.port + '/',
    close: () =>
      new Promise(resolve => {
        server.closeAllConnections();
        server.close(resolve);
      }),
  };
}
