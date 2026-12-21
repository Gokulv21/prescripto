let s=0;function v(r,i=3500){return r.getAttribute("data-metadata-ready")!=="false"?Promise.resolve():new Promise(o=>{let e=!1;const a=()=>{e||(e=!0,m.disconnect(),clearTimeout(u),requestAnimationFrame(()=>requestAnimationFrame(()=>o())))},m=new MutationObserver(()=>{r.getAttribute("data-metadata-ready")!=="false"&&a()});m.observe(r,{attributes:!0,attributeFilter:["data-metadata-ready"]});const u=setTimeout(a,i)})}async function b(r=".print-container"){var f;const i=++s,o=document.querySelector(r);if(!o){console.error("[printPrescription] .print-container not found");return}if(await v(o),i!==s)return;let e=document.getElementById("print-mount");e||(e=document.createElement("div"),e.id="print-mount",e.style.cssText="position:fixed;top:0;left:0;width:100%;opacity:0;z-index:-99999;pointer-events:none;background:white;",document.body.insertBefore(e,document.body.firstChild)),e.innerHTML="";const a=document.createElement("style");a.innerHTML=`
        @media print {
            #print-mount { 
                display: block !important; 
                visibility: visible !important; 
                opacity: 1 !important; 
                position: relative !important;
                z-index: 99999 !important;
            }
        }
    `,e.appendChild(a);const u=(document.querySelector(r)||o).cloneNode(!0);if(u.id="prescription-to-print-cloned",e.appendChild(u),await new Promise(t=>setTimeout(t,150)),i!==s)return;const y=Array.from(e.querySelectorAll("img"));if(await Promise.all(y.map(t=>t.complete?Promise.resolve():new Promise(d=>{const n=()=>d();t.onload=n,t.onerror=n,setTimeout(n,4e3)}))),(f=document.fonts)!=null&&f.ready&&await Promise.race([document.fonts.ready,new Promise(t=>setTimeout(t,350))]),e.offsetHeight,await new Promise(t=>requestAnimationFrame(()=>requestAnimationFrame(()=>setTimeout(t,200)))),i!==s)return;const c=e;let l=!1;const p=()=>{l||(l=!0,i===s&&c&&c.innerHTML!==""&&(c.innerHTML=""))};await new Promise(t=>{let d=!1;const n=()=>{d||(d=!0,t())},w=()=>{p(),n()};window.addEventListener("afterprint",w,{once:!0}),window.print(),setTimeout(()=>{n()},1500),setTimeout(()=>{window.removeEventListener("afterprint",w),p(),n()},3e4)})}export{b as p};
