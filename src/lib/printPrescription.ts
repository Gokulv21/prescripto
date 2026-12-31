let activePrintJobId = 0;

function waitForMetadataReady(container: Element, timeoutMs = 3500): Promise<void> {
    if (container.getAttribute('data-metadata-ready') !== 'false') {
        return Promise.resolve();
    }

    return new Promise((resolve) => {
        let settled = false;
        const finish = () => {
            if (settled) return;
            settled = true;
            observer.disconnect();
            clearTimeout(timer);
            // Allow two animation frames so React finishes painting updated DOM nodes
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        };

        const observer = new MutationObserver(() => {
            if (container.getAttribute('data-metadata-ready') !== 'false') {
                finish();
            }
        });

        observer.observe(container, {
            attributes: true,
            attributeFilter: ['data-metadata-ready'],
        });

        const timer = setTimeout(finish, timeoutMs);
    });
}

function showPrintAnimation(container: Element): () => void {
    const lines = (container.textContent || '').split(/\s+/).map(value => value.trim()).filter(Boolean);
    const details = lines.slice(0, 5).join(' ').slice(0, 88) || 'Preparing your document';
    const overlay = document.createElement('div');
    overlay.setAttribute('role', 'status');
    overlay.setAttribute('aria-live', 'polite');
    overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483000;display:grid;place-items:center;background:rgba(15,23,42,.3);backdrop-filter:blur(7px);font-family:inherit;';
    overlay.innerHTML = `<style>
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
      <div style="margin:7px auto 0;max-width:280px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#64748b;font-size:12px;font-weight:600">${details.replace(/[&<>"']/g, '')}</div>
      <div style="margin-top:12px;color:#64748b;font-size:11px;font-weight:700">Getting the paper ready<span style="animation:receiptDots .7s infinite"> · · ·</span></div>
    </div>`;
    document.body.appendChild(overlay);
    return () => overlay.remove();
}

/**
 * printPrescription
 * ─────────────────
 * Waits for doctor/clinic metadata to settle, clones the prescription container
 * into an isolated print mount, waits for images/fonts, and triggers window.print().
 */
    export async function printPrescription(selector: string = '.print-container'): Promise<void> {
        const jobId = ++activePrintJobId;

        const container = document.querySelector(selector);
        if (!container) {
            console.error('[printPrescription] .print-container not found');
            return;
        }

        // Ensure doctor profile & clinic branding have rendered into the live DOM before cloning
        await waitForMetadataReady(container);
        if (jobId !== activePrintJobId) return;

        // ── 0. Setup/Reuse Persistent Print Mount ────────────────────────
        let printMount = document.getElementById('print-mount');
        if (!printMount) {
            printMount = document.createElement('div');
            printMount.id = 'print-mount';
            // Ensure it's hidden from screen but visible to print engine
            printMount.style.cssText = 'position:fixed;top:0;left:0;width:100%;opacity:0;z-index:-99999;pointer-events:none;background:white;';
            document.body.insertBefore(printMount, document.body.firstChild);
        }


        // Clear any previous content
        printMount.innerHTML = '';

        // ── 1. Preparation: Clone the container ──────────────────────────
        // Inject a style tag to ensure visibility during print
        const style = document.createElement('style');
        style.innerHTML = `
        @media print {
            #print-mount { 
                display: block !important; 
                visibility: visible !important; 
                opacity: 1 !important; 
                position: relative !important;
                z-index: 99999 !important;
            }
        }
    `;
        printMount.appendChild(style);

        // Deep clone the container (re-query in case React re-rendered nodes)
        const freshContainer = document.querySelector(selector) || container;
        const clone = freshContainer.cloneNode(true) as HTMLElement;
        clone.id = 'prescription-to-print-cloned';
        printMount.appendChild(clone);


        // ── 2. Trigger Print ────────────────────────────────────────────
            await new Promise(r => setTimeout(r, 150));
            if (jobId !== activePrintJobId) return;

            const images = Array.from(printMount.querySelectorAll('img'));
            await Promise.all(images.map(img => {
                if (img.complete) return Promise.resolve();
                return new Promise<void>(resolve => {
                    const done = () => resolve();
                    img.onload = done;
                    img.onerror = done;
                    setTimeout(done, 4000);
                });
            }));

        if (document.fonts?.ready) {
            await Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 350))]);
        }

        // Final buffer for layout/paint engine (ensure clone is painted before print snapshot)
        void printMount.offsetHeight;
        await new Promise<void>(resolve =>
            requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 200)))
        );
        if (jobId !== activePrintJobId) return;

        // ── 3. Print & Safe PHI Cleanup ─────────────────────────────────
        // Register afterprint BEFORE window.print() and NEVER purge synchronously
        // right after window.print() — in async print-preview browsers/PWAs,
        // window.print() can return before the print spooler snapshots #print-mount,
        // which previously caused intermittent blank pages.
        const currentMount = printMount;
        const removePrintAnimation = showPrintAnimation(freshContainer);
        await new Promise(resolve => setTimeout(resolve, 900));
        if (jobId !== activePrintJobId) {
            removePrintAnimation();
            return;
        }
        let cleaned = false;
        const purgeMount = () => {
            if (cleaned) return;
            cleaned = true;
            if (jobId === activePrintJobId && currentMount && currentMount.innerHTML !== '') {
                currentMount.innerHTML = '';
            }
            removePrintAnimation();
        };

        await new Promise<void>((resolve) => {
            let resolved = false;
            const finishResolve = () => {
                if (resolved) return;
                resolved = true;
                resolve();
            };

            const onAfterPrint = () => {
                purgeMount();
                finishResolve();
            };

            window.addEventListener('afterprint', onAfterPrint, { once: true });
            window.print();

            // Desktop browsers block during window.print() and fire afterprint shortly after;
            // allow a 1500ms grace window after window.print() returns before resolving,
            // while keeping a 30s safety cleanup if afterprint never fires.
            setTimeout(() => {
                finishResolve();
            }, 1500);
            setTimeout(() => {
                window.removeEventListener('afterprint', onAfterPrint);
                purgeMount();
                finishResolve();
            }, 30000);
        });
    }
