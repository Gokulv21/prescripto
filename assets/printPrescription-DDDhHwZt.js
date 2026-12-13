let a=0;function y(n,r=3500){return n.getAttribute("data-metadata-ready")!=="false"?Promise.resolve():new Promise(i=>{let e=!1;const o=()=>{e||(e=!0,d.disconnect(),clearTimeout(s),requestAnimationFrame(()=>requestAnimationFrame(()=>i())))},d=new MutationObserver(()=>{n.getAttribute("data-metadata-ready")!=="false"&&o()});d.observe(n,{attributes:!0,attributeFilter:["data-metadata-ready"]});const s=setTimeout(o,r)})}async function w(n=".print-container"){var l;const r=++a,i=document.querySelector(n);if(!i){console.error("[printPrescription] .print-container not found");return}if(await y(i),r!==a)return;let e=document.getElementById("print-mount");e||(e=document.createElement("div"),e.id="print-mount",e.style.cssText="position:fixed;top:0;left:0;width:100%;opacity:0;z-index:-99999;pointer-events:none;background:white;",document.body.insertBefore(e,document.body.firstChild)),e.innerHTML="";const o=document.createElement("style");o.innerHTML=`
        @media print {
            #print-mount { 
                display: block !important; 
                visibility: visible !important; 
                opacity: 1 !important; 
                position: relative !important;
                z-index: 99999 !important;
            }
        }
    `,e.appendChild(o);const s=(document.querySelector(n)||i).cloneNode(!0);if(s.id="prescription-to-print-cloned",e.appendChild(s),await new Promise(t=>setTimeout(t,150)),r!==a)return;const p=Array.from(e.querySelectorAll("img"));if(await Promise.all(p.map(t=>t.complete?Promise.resolve():new Promise(f=>{const c=()=>f();t.onload=c,t.onerror=c,setTimeout(c,4e3)}))),(l=document.fonts)!=null&&l.ready&&await Promise.race([document.fonts.ready,new Promise(t=>setTimeout(t,350))]),await new Promise(t=>setTimeout(t,250)),r!==a)return;window.print();const u=e,m=()=>{r===a&&u&&u.innerHTML!==""&&(u.innerHTML="")};window.addEventListener("afterprint",m,{once:!0}),setTimeout(m,1500)}export{w as p};
