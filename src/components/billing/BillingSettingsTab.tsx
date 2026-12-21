import { useState, useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { HoldToDeleteButton } from '@/components/ui/HoldToDeleteButton';
import { toast } from 'sonner';
import {
  Receipt, Plus, Trash2, Loader2, Save, Lock, AlertTriangle, Sparkles, IndianRupee
} from 'lucide-react';
import {
  fetchClinicBillingSettings,
  saveClinicBillingSettings,
  fetchBillingCatalog,
  addBillingCatalogItem,
  deleteBillingCatalogItem,
  getDefaultBillingSettings,
} from '@/lib/billingService';
import type { BillingCategory, ClinicBillingSettings } from '@/types/billing';

interface BillingSettingsTabProps {
  clinicId?: string;
  userId?: string;
  isClinicOwner: boolean;
}

const CATEGORY_LABELS: Record<BillingCategory, string> = {
  procedure: 'Procedure / Nursing',
  medicine: 'Medicine',
  lab: 'Lab / Diagnostic',
  consultation: 'Doctor Consultation',
  other: 'Other Charge',
};

export default function BillingSettingsTab({ clinicId, userId, isClinicOwner }: BillingSettingsTabProps) {
  const queryClient = useQueryClient();

  const { data: settingsRes, isLoading: loadingSettings } = useQuery({
    queryKey: ['clinicBillingSettings', clinicId],
    enabled: !!clinicId,
    queryFn: () => fetchClinicBillingSettings(clinicId),
  });

  const { data: catalog = [], isLoading: loadingCatalog, refetch: refetchCatalog } = useQuery({
    queryKey: ['clinicBillingCatalog', clinicId],
    enabled: !!clinicId,
    queryFn: () => fetchBillingCatalog(clinicId),
  });

  const [form, setForm] = useState<ClinicBillingSettings>(() => getDefaultBillingSettings(clinicId || ''));
  const [saving, setSaving] = useState(false);

  const [newCategory, setNewCategory] = useState<BillingCategory>('procedure');
  const [newName, setNewName] = useState('');
  const [newPrice, setNewPrice] = useState('');
  const [addingItem, setAddingItem] = useState(false);
  const [deleteItemTarget, setDeleteItemTarget] = useState<{ id: string; name: string } | null>(null);
  const [deletingItem, setDeletingItem] = useState(false);

  useEffect(() => {
    if (settingsRes?.settings) {
      setForm(settingsRes.settings);
    }
  }, [settingsRes?.settings]);

  const schemaMissing = Boolean(settingsRes?.schemaMissing);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clinicId || !isClinicOwner) return;
    setSaving(true);
    try {
      await saveClinicBillingSettings({ ...form, clinic_id: clinicId }, userId);
      queryClient.invalidateQueries({ queryKey: ['clinicBillingSettings', clinicId] });
      toast.success('Billing settings saved!');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to save billing settings');
    } finally {
      setSaving(false);
    }
  };

  const handleAddCatalogItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clinicId || !isClinicOwner) return;
    if (!newName.trim()) {
      toast.error('Enter an item/service name');
      return;
    }
    const price = parseFloat(newPrice);
    if (isNaN(price) || price < 0) {
      toast.error('Enter a valid price');
      return;
    }

    setAddingItem(true);
    try {
      await addBillingCatalogItem({
        clinic_id: clinicId,
        category: newCategory,
        name: newName,
        unit_price: price,
      });
      setNewName('');
      setNewPrice('');
      await refetchCatalog();
      toast.success('Added to clinic fee catalog');
    } catch (err: any) {
      toast.error(err?.message || 'Could not add catalog item');
    } finally {
      setAddingItem(false);
    }
  };

  const confirmDeleteItem = async () => {
    if (!isClinicOwner || !deleteItemTarget) return;
    setDeletingItem(true);
    try {
      await deleteBillingCatalogItem(deleteItemTarget.id);
      await refetchCatalog();
      toast.success('Removed from catalog');
      setDeleteItemTarget(null);
    } catch (err: any) {
      toast.error(err?.message || 'Could not remove item');
    } finally {
      setDeletingItem(false);
    }
  };

  if (loadingSettings) {
    return (
      <div className="py-16 flex flex-col items-center justify-center gap-3 text-muted-foreground">
        <Loader2 className="w-7 h-7 animate-spin text-primary" />
        <p className="text-xs font-bold uppercase tracking-wider">Loading Billing Configuration...</p>
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      {schemaMissing && (
        <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 flex items-start gap-3 text-amber-800 dark:text-amber-300">
          <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
          <div className="text-xs space-y-1">
            <p className="font-black uppercase tracking-wider">Database Migration Pending</p>
            <p className="font-medium leading-relaxed">
              Run <code className="px-1.5 py-0.5 rounded bg-amber-200/50 dark:bg-amber-900/60 font-mono">supabase/migrations/20261212010000_clinic_billing_beta.sql</code> in your Supabase SQL Editor to activate Billing tables.
            </p>
          </div>
        </div>
      )}

      {/* 1. Core Owner Billing Rules */}
      <Card className="rounded-[2rem] border-slate-200/80 dark:border-slate-800 p-6 space-y-6 bg-white dark:bg-slate-900 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600">
              <Receipt className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-black text-base text-slate-900 dark:text-white">Billing &amp; Pricing Controls</h2>
              </div>
              <p className="text-xs text-slate-500 font-medium">Owner-controlled consultation fees, tax, discount caps &amp; receipt format.</p>
            </div>
          </div>

          <div className="flex items-center gap-3 bg-slate-50 dark:bg-slate-800/60 px-4 py-2.5 rounded-2xl border border-slate-200/70 dark:border-slate-700">
            <div className="text-right">
              <p className="text-xs font-black text-slate-800 dark:text-slate-100">Enable Billing</p>
              <p className="text-[10px] text-slate-500 font-medium">
                {form.is_enabled ? 'Active in Billing & Print Queue' : 'Hidden from clinic workflow'}
              </p>
            </div>
            <Switch
              checked={form.is_enabled}
              disabled={!isClinicOwner || schemaMissing}
              onCheckedChange={(checked) => setForm(f => ({ ...f, is_enabled: checked }))}
            />
          </div>
        </div>

        <form onSubmit={handleSaveSettings} className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div className="space-y-1.5">
              <Label className="text-xs font-bold text-slate-600 dark:text-slate-300">Default Consultation Fee (₹)</Label>
              <Input
                type="number"
                min="0"
                step="1"
                disabled={!isClinicOwner}
                value={form.default_consultation_fee}
                onChange={(e) => setForm(f => ({ ...f, default_consultation_fee: Number(e.target.value) }))}
                className="rounded-xl font-bold"
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-bold text-slate-600 dark:text-slate-300">Follow-Up Window (Days)</Label>
              <Input
                type="number"
                min="0"
                max="60"
                disabled={!isClinicOwner}
                value={form.followup_free_days}
                onChange={(e) => setForm(f => ({ ...f, followup_free_days: Number(e.target.value) }))}
                className="rounded-xl font-bold"
              />
              <p className="text-[10px] text-slate-400">0 = always charge normal fee</p>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-bold text-slate-600 dark:text-slate-300">Follow-Up Visit Fee (₹)</Label>
              <Input
                type="number"
                min="0"
                step="1"
                disabled={!isClinicOwner || form.followup_free_days <= 0}
                value={form.followup_fee}
                onChange={(e) => setForm(f => ({ ...f, followup_fee: Number(e.target.value) }))}
                className="rounded-xl font-bold"
              />
              <p className="text-[10px] text-slate-400">Set 0 for free follow-up within window</p>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-bold text-slate-600 dark:text-slate-300">Tax / GST (%)</Label>
              <Input
                type="number"
                min="0"
                max="100"
                step="0.5"
                disabled={!isClinicOwner}
                value={form.tax_percent}
                onChange={(e) => setForm(f => ({ ...f, tax_percent: Number(e.target.value) }))}
                className="rounded-xl font-bold"
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-bold text-slate-600 dark:text-slate-300">Max Staff Discount (%)</Label>
              <Input
                type="number"
                min="0"
                max="100"
                disabled={!isClinicOwner}
                value={form.max_staff_discount_percent}
                onChange={(e) => setForm(f => ({ ...f, max_staff_discount_percent: Number(e.target.value) }))}
                className="rounded-xl font-bold"
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-bold text-slate-600 dark:text-slate-300">Receipt Print Format</Label>
              <Select
                disabled={!isClinicOwner}
                value={form.receipt_format}
                onValueChange={(v: 'a4' | 'thermal') => setForm(f => ({ ...f, receipt_format: v }))}
              >
                <SelectTrigger className="rounded-xl font-bold">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="a4">A4 Standard Invoice</SelectItem>
                  <SelectItem value="thermal">Thermal 80mm Slip</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-bold text-slate-600 dark:text-slate-300">Invoice Number Prefix</Label>
              <Input
                disabled={!isClinicOwner}
                maxLength={12}
                value={form.invoice_prefix}
                onChange={(e) => setForm(f => ({ ...f, invoice_prefix: e.target.value.toUpperCase() }))}
                placeholder="INV"
                className="rounded-xl font-bold uppercase"
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-bold text-slate-600 dark:text-slate-300">GSTIN (Optional)</Label>
              <Input
                disabled={!isClinicOwner}
                value={form.gstin || ''}
                onChange={(e) => setForm(f => ({ ...f, gstin: e.target.value }))}
                placeholder="e.g. 33AAAAA0000A1Z5"
                className="rounded-xl"
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-bold text-slate-600 dark:text-slate-300">Receipt Footer Note</Label>
              <Input
                disabled={!isClinicOwner}
                value={form.footer_note || ''}
                onChange={(e) => setForm(f => ({ ...f, footer_note: e.target.value }))}
                placeholder="Thank you for visiting!"
                className="rounded-xl"
              />
            </div>
          </div>

          <div className="flex justify-end pt-2">
            {isClinicOwner ? (
              <Button
                type="submit"
                disabled={saving || schemaMissing}
                className="rounded-xl gap-2 font-bold px-6 bg-emerald-600 hover:bg-emerald-700 text-white"
              >
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                Save Billing Rules
              </Button>
            ) : (
              <div className="flex items-center gap-2 text-xs font-bold text-amber-600 bg-amber-50 dark:bg-amber-950/30 px-3 py-2 rounded-xl">
                <Lock className="w-3.5 h-3.5" /> Only the Clinic Owner can modify billing rules.
              </div>
            )}
          </div>
        </form>
      </Card>

      {/* 2. Owner Master Service / Procedure / Medicine Catalog */}
      <Card className="rounded-[2rem] border-slate-200/80 dark:border-slate-800 p-6 space-y-5 bg-white dark:bg-slate-900 shadow-sm">
        <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-2xl bg-blue-50 dark:bg-blue-950/40 text-blue-600">
              <IndianRupee className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-black text-base text-slate-900 dark:text-white">Service &amp; Fee Catalog</h3>
              <p className="text-xs text-slate-500 font-medium">
                Pre-define procedures (IV, Nebulization, ECG), medicines, or lab charges for 1-click billing.
              </p>
            </div>
          </div>
          <span className="text-xs font-black text-muted-foreground">{catalog.length} active items</span>
        </div>

        {isClinicOwner && (
          <form onSubmit={handleAddCatalogItem} className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end bg-slate-50/70 dark:bg-slate-800/40 p-4 rounded-2xl border border-slate-200/60 dark:border-slate-800">
            <div className="sm:col-span-4 space-y-1">
              <Label className="text-[11px] font-bold">Category</Label>
              <Select value={newCategory} onValueChange={(v: BillingCategory) => setNewCategory(v)}>
                <SelectTrigger className="rounded-xl bg-background">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="procedure">Procedure / Nursing</SelectItem>
                  <SelectItem value="medicine">Medicine</SelectItem>
                  <SelectItem value="lab">Lab / Diagnostic</SelectItem>
                  <SelectItem value="consultation">Consultation</SelectItem>
                  <SelectItem value="other">Other Charge</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="sm:col-span-5 space-y-1">
              <Label className="text-[11px] font-bold">Item / Service Name</Label>
              <Input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. IV Fluid / Nebulization / ECG"
                className="rounded-xl bg-background"
              />
            </div>
            <div className="sm:col-span-2 space-y-1">
              <Label className="text-[11px] font-bold">Price (₹)</Label>
              <Input
                type="number"
                min="0"
                step="1"
                value={newPrice}
                onChange={(e) => setNewPrice(e.target.value)}
                placeholder="150"
                className="rounded-xl bg-background font-bold"
              />
            </div>
            <div className="sm:col-span-1">
              <Button
                type="submit"
                disabled={addingItem || schemaMissing}
                className="w-full rounded-xl gap-1 bg-blue-600 hover:bg-blue-700 text-white"
              >
                {addingItem ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                <span className="sm:hidden">Add</span>
              </Button>
            </div>
          </form>
        )}

        {loadingCatalog ? (
          <div className="py-6 text-center text-xs text-muted-foreground">Loading catalog...</div>
        ) : catalog.length === 0 ? (
          <div className="py-8 text-center text-xs text-muted-foreground border border-dashed rounded-2xl">
            <Sparkles className="w-5 h-5 mx-auto mb-1.5 opacity-40" />
            No catalog items yet. Add procedures or common charges above.
          </div>
        ) : (
          <div className="divide-y divide-border/60 rounded-2xl border border-border overflow-hidden">
            {catalog.map((item) => (
              <div key={item.id} className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-muted/30 transition-colors">
                <div className="min-w-0 flex-1 flex items-center gap-2.5">
                  <Badge variant="secondary" className="text-[10px] font-bold shrink-0">
                    {CATEGORY_LABELS[item.category] || item.category}
                  </Badge>
                  <span className="font-bold text-sm text-foreground truncate">{item.name}</span>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span className="font-black text-sm tabular-nums text-emerald-600 dark:text-emerald-400">
                    ₹{item.unit_price.toFixed(0)}
                  </span>
                  {isClinicOwner && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => setDeleteItemTarget({ id: item.id, name: item.name })}
                      className="h-8 w-8 text-destructive hover:bg-destructive/10 hover:text-destructive rounded-lg"
                      title="Remove item"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Hold-to-Delete Catalog Item Dialog */}
      <Dialog open={!!deleteItemTarget} onOpenChange={(open) => !open && !deletingItem && setDeleteItemTarget(null)}>
        <DialogContent className="sm:max-w-md rounded-3xl p-6">
          <DialogHeader className="space-y-2">
            <div className="w-11 h-11 rounded-2xl bg-red-500/15 text-red-600 flex items-center justify-center">
              <Trash2 className="w-5 h-5" />
            </div>
            <DialogTitle className="text-lg font-black text-foreground">
              Delete &quot;{deleteItemTarget?.name}&quot;?
            </DialogTitle>
            <DialogDescription className="text-xs leading-relaxed">
              This will remove this service/fee from your clinic quick-add catalog. Existing invoices will not be affected.
            </DialogDescription>
          </DialogHeader>
          <div className="py-2">
            <HoldToDeleteButton
              loading={deletingItem}
              durationMs={1500}
              idleLabel="Hold 1.5s to Delete Fee Item"
              holdingLabel="Deleting item..."
              onConfirm={confirmDeleteItem}
            />
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={deletingItem}
              onClick={() => setDeleteItemTarget(null)}
              className="w-full rounded-xl font-bold text-xs"
            >
              Cancel
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
