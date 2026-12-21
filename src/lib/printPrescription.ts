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
        let cleaned = false;
        const purgeMount = () => {
            if (cleaned) return;
            cleaned = true;
            if (jobId === activePrintJobId && currentMount && currentMount.innerHTML !== '') {
                currentMount.innerHTML = '';
            }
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
