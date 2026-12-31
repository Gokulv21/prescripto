let s=0;function g(i,r=3500){return i.getAttribute("data-metadata-ready")!=="false"?Promise.resolve():new Promise(o=>{let e=!1;const n=()=>{e||(e=!0,d.disconnect(),clearTimeout(p),requestAnimationFrame(()=>requestAnimationFrame(()=>o())))},d=new MutationObserver(()=>{i.getAttribute("data-metadata-ready")!=="false"&&n()});d.observe(i,{attributes:!0,attributeFilter:["data-metadata-ready"]});const p=setTimeout(n,r)})}function h(i){const o=(i.textContent||"").split(/\s+/).map(n=>n.trim()).filter(Boolean).slice(0,5).join(" ").slice(0,88)||"Preparing your document",e=document.createElement("div");return e.setAttribute("role","status"),e.setAttribute("aria-live","polite"),e.style.cssText="position:fixed;inset:0;z-index:2147483000;display:grid;place-items:center;background:rgba(15,23,42,.3);backdrop-filter:blur(7px);font-family:inherit;",e.innerHTML=`<style>
      @keyframes receiptFeed { 0% { transform:translateY(-8px); opacity:.2 } 35% { opacity:1 } 100% { transform:translateY(18px); opacity:1 } }
      @keyframes receiptPulse { 0%,100% { transform:translateY(0) } 50% { transform:translateY(-4px) } }
      @keyframes receiptDots { 0% { opacity:.2 } 50% { opacity:1 } 100% { opacity:.2 } }
    </style>
    <div style="width:min(360px,calc(100vw - 36px));padding:26px 24px 22px;border:1px solid rgba(255,255,255,.75);border-radius:26px;background:rgba(255,255,255,.96);box-shadow:0 24px 80px rgba(15,23,42,.24);text-align:center;color:#172033">
      <div style="height:116px;position:relative;display:flex;justify-content:center;align-items:flex-end;margin-bottom:16px">
        <div style="position:absolute;top:4px;width:76px;height:75px;padding:10px 11px;background:#fff;border:1px solid #dbe2eb;border-radius:10px;box-shadow:0 5px 14px #17203315;animation:receiptFeed 1.25s ease-in-out infinite alternate">
          <i style="display:block;height:5px;width:34px;margin:4px auto 8px;border-radius:9px;background:#f59e0b"></i><i style="display:block;height:4px;margin:5px 0;border-radius:9px;background:#cbd5e1"></i><i style="display:block;height:4px;width:75%;margin:5px 0;border-radius:9px;background:#cbd5e1"></i><i style="display:block;height:4px;margin:5px 0;border-radius:9px;background:#cbd5e1"></i>
        </div>
        <div style="position:relative;width:156px;height:66px;border-radius:15px 15px 20px 20px;background:linear-gradient(135deg,#f8fafc,#e2e8f0);border:1px solid #cbd5e1;box-shadow:0 12px 28px #1720331c;animation:receiptPulse 1.1s ease-in-out infinite">
          <div style="position:absolute;top:11px;left:19px;right:19px;height:8px;border-radius:8px;background:#64748b"></div><div style="position:absolute;top:29px;left:19px;right:19px;height:21px;border-radius:4px;background:#fff;border:1px solid #cbd5e1"></div><div style="position:absolute;bottom:-7px;left:45px;right:45px;height:8px;border-radius:0 0 8px 8px;background:#94a3b8"></div>
        </div>
      </div>
      <div style="font-size:17px;font-weight:800;letter-spacing:-.02em">Printing your document</div>
      <div style="margin:7px auto 0;max-width:280px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#64748b;font-size:12px;font-weight:600">${o.replace(/[&<>"']/g,"")}</div>
      <div style="margin-top:12px;color:#64748b;font-size:11px;font-weight:700">Getting the paper ready<span style="animation:receiptDots .7s infinite"> · · ·</span></div>
    </div>`,document.body.appendChild(e),()=>e.remove()}async function v(i=".print-container"){var f;const r=++s,o=document.querySelector(i);if(!o){console.error("[printPrescription] .print-container not found");return}if(await g(o),r!==s)return;let e=document.getElementById("print-mount");e||(e=document.createElement("div"),e.id="print-mount",e.style.cssText="position:fixed;top:0;left:0;width:100%;opacity:0;z-index:-99999;pointer-events:none;background:white;",document.body.insertBefore(e,document.body.firstChild)),e.innerHTML="";const n=document.createElement("style");n.innerHTML=`
        @media print {
            #print-mount { 
                display: block !important; 
                visibility: visible !important; 
                opacity: 1 !important; 
                position: relative !important;
                z-index: 99999 !important;
            }
        }
    `,e.appendChild(n);const d=document.querySelector(i)||o,p=d.cloneNode(!0);if(p.id="prescription-to-print-cloned",e.appendChild(p),await new Promise(t=>setTimeout(t,150)),r!==s)return;const y=Array.from(e.querySelectorAll("img"));if(await Promise.all(y.map(t=>t.complete?Promise.resolve():new Promise(l=>{const a=()=>l();t.onload=a,t.onerror=a,setTimeout(a,4e3)}))),(f=document.fonts)!=null&&f.ready&&await Promise.race([document.fonts.ready,new Promise(t=>setTimeout(t,350))]),e.offsetHeight,await new Promise(t=>requestAnimationFrame(()=>requestAnimationFrame(()=>setTimeout(t,200)))),r!==s)return;const c=e,u=h(d);if(await new Promise(t=>setTimeout(t,900)),r!==s){u();return}let m=!1;const x=()=>{m||(m=!0,r===s&&c&&c.innerHTML!==""&&(c.innerHTML=""),u())};await new Promise(t=>{let l=!1;const a=()=>{l||(l=!0,t())},b=()=>{x(),a()};window.addEventListener("afterprint",b,{once:!0}),window.print(),setTimeout(()=>{a()},1500),setTimeout(()=>{window.removeEventListener("afterprint",b),x(),a()},3e4)})}export{v as p};
