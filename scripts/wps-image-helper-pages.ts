import type { ServerResponse } from 'node:http'
import type { WpsHelperSettings } from './wps-image-helper-settings'

const escape = (text: string) => text.replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' })[c]!)
const js = (value: string) => JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')

export function sendWpsHelperPage(res: ServerResponse, options: {
  nonce: string; version: string; origin?: string; settings: WpsHelperSettings; startupAvailable: boolean
}) {
  const { nonce, version, origin, settings, startupAvailable } = options
  const content = origin ? `
    <h1>允许网站读取WPS原图</h1><p class="site">${escape(origin)}</p>
    <p>仅在你粘贴时读取WPS本次复制引用的原图，不读取工作簿或任意文件夹。</p>
    <label><input id="remember" type="checkbox">记住此网站</label>
    <p class="hint">勾选后，重开网页或助手无需重复确认；可随时撤销。不勾选则仅本次运行有效，空闲30分钟或最长8小时后失效。</p>
    <button id="grant">授权此网站</button>`
    : `<h1>图片助手</h1><p class="hint">正在本机运行 · ${escape(version)}</p>
    <h2>记住的网站</h2>${settings.trustedOrigins.length ? settings.trustedOrigins.map(site => `
      <div class="trust"><span class="site">${escape(site)}</span><button class="secondary revoke" data-origin="${escape(site)}">撤销网站信任</button></div>`).join('')
      : '<p class="hint">尚未记住网站，请从生产数据页面完成授权。</p>'}
    <label class="startup"><input id="startup" type="checkbox"${settings.startAtLogin ? ' checked' : ''}${startupAvailable ? '' : ' disabled'}>开机启动</label>
    ${startupAvailable ? '' : '<p class="hint">请安装完整图片助手后设置开机启动。</p>'}
    <p class="hint">仅在粘贴时读取原图，不读取工作簿，不持续监视剪贴板。撤销会立即停止该网站读取；退出保留已记住的网站。</p>
    <button class="secondary" id="quit">退出本次运行</button>`
  const script = `
    const nonce=${js(nonce)}, status=document.querySelector('.status');
    let busy=false;
    async function post(route, value) {
      const response=await fetch(route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...value,nonce})});
      const data=await response.json();if(!response.ok)throw new Error(data.error||'操作失败，请重新打开后重试');return data;
    }
    async function act(action) {
      if(busy)return;busy=true;document.querySelectorAll('button,input').forEach(el=>el.disabled=true);
      try {await action();}catch(error){status.textContent=error.message+'。请重新打开此页面后重试。';}
    }
    ${origin ? `
    document.querySelector('#grant').onclick=()=>act(async()=>{
      if(!window.opener)throw new Error('请从生产数据页面重新打开授权');
      const data=await post('/grant',{origin:${js(origin)},remember:document.querySelector('#remember').checked});
      window.opener.postMessage({type:'aibj-wps-authorized',token:data.token},${js(origin)});
      status.textContent='已授权。请返回生产数据，重新复制WPS单元格后粘贴。';
    });` : `
    document.querySelectorAll('.revoke').forEach(button=>button.onclick=()=>act(async()=>{
      await post('/manage/revoke',{origin:button.dataset.origin});location.reload();
    }));
    document.querySelector('#startup').onchange=event=>{const enabled=event.target.checked;act(async()=>{
      await post('/startup',{enabled});location.reload();
    });};
    document.querySelector('#quit').onclick=()=>act(async()=>{
      await post('/quit',{});document.querySelector('main').textContent='图片助手已退出，已记住的网站仍保留。需要时请手动打开助手。';
    });`}
  `
  res.setHeader('Content-Security-Policy', `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`)
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
  res.end(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>图片助手</title>
    <style nonce="${nonce}">
    *{box-sizing:border-box}body{font:15px/1.6 system-ui,sans-serif;margin:0;padding:24px 16px;background:#f5f7f6;color:#213a33}
    main{max-width:360px;margin:0 auto;padding:22px;background:white;border:1px solid #dbe4df;border-radius:12px}
    h1{font-size:22px;line-height:1.3;margin:0 0 8px}h2{font-size:16px;margin:20px 0 8px}p{margin:12px 0}
    .hint{font-size:14px;color:#586861}.site{overflow-wrap:anywhere;min-width:0}.trust{padding:12px 0;border-bottom:1px solid #e4ebe7}
    .trust button{margin-top:8px}.startup{margin-top:20px}label{display:flex;align-items:center;gap:8px}
    input{width:18px;height:18px;flex-shrink:0;accent-color:#14745d}
    button{font:inherit;border:1px solid #14745d;border-radius:7px;padding:8px 12px;color:white;background:#14745d;cursor:pointer}
    button.secondary{background:white;color:#344f45;border-color:#cbd8d0}button:disabled{opacity:.6;cursor:default}
    .status{overflow-wrap:anywhere}a{color:#14745d;font-size:14px}
    @media(max-width:360px){body{padding:12px 8px}main{padding:16px}}
    </style></head><body><main data-nonce="${nonce}">${content}<p class="status" role="status" aria-live="polite"></p>
    <a href="${origin ? '/authorize?origin=' + encodeURIComponent(origin) : '/'}">重新打开此页面</a></main><script nonce="${nonce}">${script}</script></body></html>`)
}
