import React, { Component, ErrorInfo, ReactNode } from "react";
import { AlertTriangle, RefreshCw, LogOut, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";

interface Props {
  children: ReactNode;
  inline?: boolean;
  onReset?: () => void;
}

interface State {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
    errorInfo: null,
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error, errorInfo: null };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("[ErrorBoundary] Uncaught application error:", error, errorInfo);
    const msg = String(error?.message || '').toLowerCase();
    const isChunkErr =
      msg.includes('dynamically imported') ||
      msg.includes('module script failed') ||
      msg.includes('loading chunk') ||
      msg.includes('load failed') ||
      msg.includes('failed to fetch');
    if (isChunkErr && typeof window !== 'undefined') {
      try {
        const last = parseInt(sessionStorage.getItem('prescripto_eb_chunk_reload') || '0', 10);
        if (!last || Date.now() - last > 60000) {
          sessionStorage.setItem('prescripto_eb_chunk_reload', String(Date.now()));
          window.location.reload();
          return;
        }
      } catch {}
    }
    this.setState({ errorInfo });
  }

  private handleTryAgain = () => {
    this.setState({ hasError: false, error: null, errorInfo: null });
    this.props.onReset?.();
  };

  private handleReload = () => {
    window.location.reload();
  };

  private handleClearAndRestart = () => {
    try {
      sessionStorage.clear();
      // Preserve unsaved consultation drafts, active draft pointer, canvas tool prefs, theme & quick actions
      const preservePrefixes = [
        'draft_',
        'active_consultation_id',
        'prescripto_canvas_prefs_',
        'prescripto-theme',
        'prescripto_quick_actions_',
      ];
      const keysToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && !preservePrefixes.some((p) => k.startsWith(p))) {
          keysToRemove.push(k);
        }
      }
      keysToRemove.forEach((k) => localStorage.removeItem(k));
      if ('caches' in window) {
        caches.keys().then((names) => {
          names.forEach((name) => caches.delete(name));
        });
      }
    } catch (e) {
      console.warn("Storage clear error:", e);
    }
    window.location.href = window.location.origin + window.location.pathname;
  };

  public render() {
    if (this.state.hasError) {
      const containerClass = this.props.inline
        ? "min-h-[60vh] flex items-center justify-center p-4 sm:p-6 font-jakarta-sans"
        : "min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6 font-jakarta-sans";
      return (
        <div className={containerClass}>
          <div className="max-w-md w-full bg-white/90 dark:bg-slate-900/90 backdrop-blur-xl border border-slate-200 dark:border-slate-800 rounded-3xl p-8 shadow-2xl space-y-6 text-center">
            <div className="w-16 h-16 rounded-2xl bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 mx-auto flex items-center justify-center shadow-inner">
              <AlertTriangle className="w-8 h-8" />
            </div>

            <div className="space-y-2">
              <h2 className="text-2xl font-black tracking-tight text-slate-900 dark:text-white">
                Something went wrong
              </h2>
              <p className="text-sm text-slate-500 font-medium">
                {this.props.inline
                  ? "This view hit an unexpected issue. Your drafts are safe — you can retry or switch to another page."
                  : "Prescripto encountered an unexpected issue. Your unsaved drafts are safely preserved."}
              </p>
            </div>

            {this.state.error?.message && (
              <div className="p-4 bg-slate-50 dark:bg-slate-800/50 rounded-2xl border border-slate-100 dark:border-slate-800 text-left overflow-x-auto max-h-32">
                <p className="text-xs font-mono text-slate-600 dark:text-slate-300">
                  {this.state.error.message}
                </p>
              </div>
            )}

            <div className="flex flex-col gap-2.5 pt-2">
              <Button
                onClick={this.handleTryAgain}
                className="w-full h-12 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold gap-2 shadow-lg shadow-blue-500/20"
              >
                <RotateCcw className="w-4 h-4" /> Try Again
              </Button>

              <Button
                variant="outline"
                onClick={this.handleReload}
                className="w-full h-11 rounded-xl border-slate-200 dark:border-slate-800 font-bold gap-2 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <RefreshCw className="w-4 h-4" /> Reload Page
              </Button>

              <Button
                variant="ghost"
                onClick={this.handleClearAndRestart}
                className="w-full h-10 rounded-xl font-bold gap-2 text-xs text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <LogOut className="w-3.5 h-3.5" /> Clear Cache & Restart (Keeps Drafts)
              </Button>
            </div>

            <p className="text-[10px] uppercase tracking-widest font-black text-slate-400">
              Prescripto Auto-Recovery Sentinel
            </p>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
