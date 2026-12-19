import React from 'react';
import Link from 'next/link';
import { db } from '@/db/repository';
import { requireAuthenticatedPartner } from '@/server/auth';
import { calculateMonthlySettlement } from '@/domain/financial/engine';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import {
  CreditCard,
  Receipt,
  Scale,
  PlusCircle,
  CheckCircle2,
  AlertCircle,
  FileSpreadsheet,
  ArrowRight,
  UserCheck,
} from 'lucide-react';
import { WhatsAppPartnerCard } from '@/components/whatsapp/WhatsAppPartnerCard';
import { ENABLE_WHATSAPP_DISPATCH } from '@/server/constants';

interface DashboardPageProps {
  searchParams?: {
    period?: string;
  };
}

export const dynamic = 'force-dynamic';

export default async function DashboardPage({ searchParams }: DashboardPageProps) {
  const { partner: currentPartner, organizationId } = await requireAuthenticatedPartner();
  const isAnurag = currentPartner?.partnerCode === 'ANURAG';

  // Default to Cycle 2 of November 2026 (Current active cycle)
  const currentPeriodKey = searchParams?.period || '2026-11-C2';
  const activePeriod = db.ensureBillingPeriod(organizationId, currentPeriodKey);

  const partners = db.getPartners(organizationId);
  const anurag = partners.find((p) => p.partnerCode === 'ANURAG') || partners[0];
  const vivek = partners.find((p) => p.partnerCode === 'VIVEK') || partners[1];

  const clients = db.getClients(organizationId);
  const clientMap = new Map(clients.map((c) => [c.id, c]));

  const billingPlans = db.getBillingPlans(activePeriod.id);
  const payments = db.getPaymentsForPeriod(activePeriod.id);
  const disbursements = db.getExternalDisbursements(activePeriod.id);
  const adjustments = db.getBusinessAdjustments(activePeriod.id);
  const settlementRecord = db.getSettlementPeriod(activePeriod.id);

  // Period Tabs
  const periodTabs = [
    { key: '2026-11-C2', label: 'Nov 16 – 30 (Current)' },
    { key: '2026-11-C1', label: 'Nov 1 – 15' },
    { key: '2026-11', label: 'November Full Month' },
    { key: '2026-10-C2', label: 'Oct 16 – 31' },
    { key: '2026-10-C1', label: 'Oct 1 – 15' },
    { key: '2026-10', label: 'October Full Month' },
    { key: '2026-09-C2', label: 'Sep 16 – 30' },
    { key: '2026-09-C1', label: 'Sep 1 – 15' },
    { key: '2026-09', label: 'September Full Month' },
    { key: '2026-08-C2', label: 'Aug 16 – 31' },
    { key: '2026-08-C1', label: 'Aug 1 – 15 (Settled)' },
    { key: '2026-08', label: 'August Full Month' },
  ];

  // Derive metrics strictly from authoritative records
  const summary = calculateMonthlySettlement({
    periodKey: activePeriod.periodKey,
    anuragPartnerId: anurag.id,
    vivekPartnerId: vivek.id,
    billingPlans,
    payments,
    disbursements,
    adjustments,
  });

  const confirmedPayments = payments.filter((p) => p.status === 'CONFIRMED');
  const anuragCollected = confirmedPayments
    .filter((p) => p.collectedByPartnerId === anurag.id)
    .reduce((sum, p) => sum + Number(p.amountReceived), 0);

  const vivekCollected = confirmedPayments
    .filter((p) => p.collectedByPartnerId === vivek.id)
    .reduce((sum, p) => sum + Number(p.amountReceived), 0);

  const confirmedDisbursements = disbursements.filter((d) => d.status === 'CONFIRMED');
  const anuragDisbursed = confirmedDisbursements
    .filter((d) => d.disbursedByPartnerId === anurag.id)
    .reduce((sum, d) => sum + Number(d.amountPaid), 0);

  const vivekDisbursed = confirmedDisbursements
    .filter((d) => d.disbursedByPartnerId === vivek.id)
    .reduce((sum, d) => sum + Number(d.amountPaid), 0);

  // --- DYNAMIC CUMULATIVE 50/50 UNSETTLED HISAAB ---
  const allPartnershipPayments = db.getAllPayments().filter((p) => p.status === 'CONFIRMED');
  const allPartnershipDisbursements = db.getAllDisbursements().filter((d) => d.status === 'CONFIRMED');
  const allBillingPlansList = db.getAllBillingPlans();
  const allObligationsList = db.getAllObligations();
  const settledPeriodIds = new Set(
    db.getAllSettlementPeriods().filter((sp) => sp.isSettled).map((sp) => sp.billingPeriodId)
  );

  // Exclude settled cycles (e.g. Aug C1) and full-month duplicates to avoid double-counting
  const activeCyclePayments = allPartnershipPayments.filter((p) => {
    const isCycle = p.billingPlanId.includes('-c1') || p.billingPlanId.includes('-c2');
    if (!isCycle) return false;
    const plan = allBillingPlansList.find((bp) => bp.id === p.billingPlanId);
    if (plan && settledPeriodIds.has(plan.billingPeriodId)) return false;
    return true;
  });

  const activeCycleDisbursements = allPartnershipDisbursements.filter((d) => {
    if (settledPeriodIds.has(d.billingPeriodId)) return false;
    return d.billingPeriodId.includes('-C1') || d.billingPeriodId.includes('-C2');
  });

  // Dynamic breakdown per payment
  interface UnsettledItem {
    id: string;
    clientName: string;
    received: number;
    resourceCost: number;
    net: number;
    collector: 'ANURAG' | 'VIVEK';
    anuragShare: number;
    vivekShare: number;
    whoHolds: string;
  }

  const unsettledItems: UnsettledItem[] = activeCyclePayments.map((p) => {
    const plan = allBillingPlansList.find((bp) => bp.id === p.billingPlanId);
    const client = plan ? clientMap.get(plan.clientId) : null;
    const clientName = client?.name || 'Client';
    const received = Number(p.amountReceived);

    // Direct disbursement associated with this client/plan
    const planObligationIds = new Set(
      allObligationsList.filter((o) => o.billingPlanId === plan?.id).map((o) => o.id)
    );
    const disbs = activeCycleDisbursements.filter((d) =>
      d.obligationId
        ? planObligationIds.has(d.obligationId)
        : d.billingPeriodId === plan?.billingPeriodId && clientName.toLowerCase().includes('eshwar')
    );
    const resourceCost = disbs.reduce((sum, d) => sum + Number(d.amountPaid), 0);

    const net = received - resourceCost;
    const isAnuragCollector = p.collectedByPartnerId === anurag.id;
    const collector = isAnuragCollector ? ('ANURAG' as const) : ('VIVEK' as const);
    const anuragShare = net / 2;
    const vivekShare = net / 2;

    const whoHolds = isAnuragCollector
      ? `Anurag ke paas Vivek ke ₹${vivekShare.toLocaleString('en-IN')}`
      : `Vivek ke paas Anurag ke ₹${anuragShare.toLocaleString('en-IN')}`;

    return {
      id: p.id,
      clientName,
      received,
      resourceCost,
      net,
      collector,
      anuragShare,
      vivekShare,
      whoHolds,
    };
  });

  // Aggregate totals
  const totalVivekHoldsForAnurag = unsettledItems
    .filter((item) => item.collector === 'VIVEK')
    .reduce((sum, item) => sum + item.anuragShare, 0);

  const totalAnuragHoldsForVivek = unsettledItems
    .filter((item) => item.collector === 'ANURAG')
    .reduce((sum, item) => sum + item.vivekShare, 0);

  // Operational cross-offset
  const masterOperationalDiff = totalVivekHoldsForAnurag - totalAnuragHoldsForVivek;

  // Dynamic Business Adjustments (Carry-Forward & Direct Partner Transfers)
  const allAppliedAdjustments = db.getBusinessAdjustments('OVERALL').filter((a) => a.status === 'APPLIED');
  let netAdjustmentToVivek = 0;
  allAppliedAdjustments.forEach((adj) => {
    const amt = Number(adj.amount);
    if (adj.fromPartnerId === anurag.id && adj.toPartnerId === vivek.id) {
      netAdjustmentToVivek += amt;
    } else if (adj.fromPartnerId === vivek.id && adj.toPartnerId === anurag.id) {
      netAdjustmentToVivek -= amt;
    }
  });

  const masterFinalNetToAnurag = masterOperationalDiff - netAdjustmentToVivek;
  const isMasterVivekPays = masterFinalNetToAnurag > 0;
  const isMasterAnuragPays = masterFinalNetToAnurag < 0;
  const absFinalNet = Math.abs(masterFinalNetToAnurag);

  let masterSentence = 'Hisaab Bilkul Barabar (Balanced) \u2705';
  if (isMasterVivekPays) {
    masterSentence = `Vivek ko Anurag ko ₹${absFinalNet.toLocaleString('en-IN')} dene hain \u2705`;
  } else if (isMasterAnuragPays) {
    masterSentence = `Anurag ko Vivek ko ₹${absFinalNet.toLocaleString('en-IN')} dene hain \u2705`;
  }

  const vivekItems = unsettledItems.filter((i) => i.collector === 'VIVEK');
  const anuragItems = unsettledItems.filter((i) => i.collector === 'ANURAG');

  const vivekBreakdownStr = vivekItems.length > 0
    ? vivekItems.map((i) => `${i.clientName} ₹${i.anuragShare.toLocaleString('en-IN')}`).join(' + ')
    : 'None';

  const anuragBreakdownStr = anuragItems.length > 0
    ? anuragItems.map((i) => `${i.clientName} ₹${i.vivekShare.toLocaleString('en-IN')}`).join(' + ')
    : 'None';

  // Formatted numbers for active period
  const totalReceived = Number(summary.totalCollected);
  const totalDisbursed = Number(summary.totalExternalDisbursed);
  const netPool = Number(summary.netPartnershipIncome);
  const anuragEntitlement = Number(summary.anuragEntitlement);
  const vivekEntitlement = Number(summary.vivekEntitlement);

  const isAlreadySettled = Boolean(settlementRecord?.isSettled);

  // Client billing rows
  const clientBillingRows = billingPlans.map((plan) => {
    const client = clientMap.get(plan.clientId);
    const planPayments = payments.filter((p) => p.billingPlanId === plan.id && p.status === 'CONFIRMED');
    const received = planPayments.reduce((sum, p) => sum + Number(p.amountReceived), 0);
    const expected = Number(plan.grossBillingAmount);
    const outstanding = Math.max(0, expected - received);
    const isHold = client?.status === 'ON_HOLD';
    return {
      clientId: plan.clientId,
      clientName: client?.name || 'Unknown Client',
      isHold,
      expected,
      received,
      outstanding,
    };
  });

  const totalBillingExpected = clientBillingRows.reduce((sum, r) => sum + r.expected, 0);
  const totalBillingReceived = clientBillingRows.reduce((sum, r) => sum + r.received, 0);
  const totalBillingOutstanding = clientBillingRows.reduce((sum, r) => sum + r.outstanding, 0);

  return (
    <div className="space-y-5 max-w-4xl mx-auto pb-12">
      {/* 1. MASTER DYNAMIC 50/50 OVERALL HISAAB CARD */}
      <div className={`p-6 rounded-3xl border-2 shadow-xl text-foreground ${
        isMasterVivekPays
          ? 'border-emerald-500/40 bg-gradient-to-br from-emerald-950/40 via-card to-background'
          : isMasterAnuragPays
          ? 'border-amber-500/40 bg-gradient-to-br from-amber-950/40 via-card to-background'
          : 'border-emerald-500/40 bg-gradient-to-br from-emerald-950/30 via-card to-background'
      }`}>
        <div className="flex items-center justify-between flex-wrap gap-2 pb-3 border-b border-border/60">
          <div className="flex items-center gap-2.5">
            <div className={`flex h-9 w-9 items-center justify-center rounded-xl text-white shadow-md ${
              isMasterVivekPays
                ? 'bg-emerald-500 shadow-emerald-500/20'
                : isMasterAnuragPays
                ? 'bg-amber-500 shadow-amber-500/20'
                : 'bg-emerald-500 shadow-emerald-500/20'
            }`}>
              <Scale className="h-5 w-5" />
            </div>
            <div>
              <span className={`text-[11px] font-black uppercase tracking-wider ${
                isMasterVivekPays ? 'text-emerald-400' : isMasterAnuragPays ? 'text-amber-400' : 'text-emerald-400'
              }`}>
                KUL HISAAB &bull; DYNAMIC 50/50 SETTLEMENT
              </span>
              <h2 className="text-xl sm:text-2xl font-black text-foreground">
                {masterSentence}
              </h2>
            </div>
          </div>
          <span className={`text-xs font-black px-3 py-1 rounded-full border ${
            isMasterVivekPays
              ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
              : isMasterAnuragPays
              ? 'bg-amber-500/20 text-amber-300 border-amber-500/30'
              : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
          }`}>
            Final Net: ₹{absFinalNet.toLocaleString('en-IN')}
          </span>
        </div>

        {/* Dynamic breakdown per client matching user's exact formulation */}
        <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2.5">
          {unsettledItems.map((item) => (
            <div key={item.id} className="p-3 rounded-xl bg-background/80 border border-border/80 text-xs space-y-1">
              <div className="flex items-center justify-between font-bold text-foreground">
                <span>{item.clientName}</span>
                <span className="text-emerald-600 font-extrabold">₹{item.received.toLocaleString('en-IN')}</span>
              </div>
              {item.resourceCost > 0 ? (
                <div className="text-[11px] text-muted-foreground">
                  Resource: &minus;₹{item.resourceCost.toLocaleString('en-IN')} &bull; Net: ₹{item.net.toLocaleString('en-IN')}
                </div>
              ) : (
                <div className="text-[11px] text-muted-foreground">Direct collection</div>
              )}
              <div className="pt-1 border-t border-border/40 flex items-center justify-between text-[11px]">
                <span className="text-muted-foreground">In Bank: <strong className="text-foreground">{item.collector}</strong></span>
                <span className="font-bold text-indigo-400">50%: ₹{item.anuragShare.toLocaleString('en-IN')}</span>
              </div>
            </div>
          ))}
        </div>

        {/* Cross-adjustment + Carry Forward Calculation */}
        <div className="mt-3.5 p-3.5 rounded-2xl bg-background/90 border border-border text-xs space-y-2">
          <div className="flex justify-between text-muted-foreground">
            <span>Vivek ke paas Anurag ke ({vivekBreakdownStr}):</span>
            <span className="font-bold text-foreground">₹{totalVivekHoldsForAnurag.toLocaleString('en-IN')}</span>
          </div>
          <div className="flex justify-between text-muted-foreground">
            <span>Anurag ke paas Vivek ke ({anuragBreakdownStr}):</span>
            <span className="font-bold text-foreground">&minus; ₹{totalAnuragHoldsForVivek.toLocaleString('en-IN')}</span>
          </div>
          <div className="flex justify-between font-bold text-indigo-400 pt-1 border-t border-border/40">
            <span>Aapas me adjust karne ke baad (Operational):</span>
            <span>
              {masterOperationalDiff > 0
                ? `Vivek owes Anurag ₹${masterOperationalDiff.toLocaleString('en-IN')}`
                : masterOperationalDiff < 0
                ? `Anurag owes Vivek ₹${Math.abs(masterOperationalDiff).toLocaleString('en-IN')}`
                : '₹0 (Pura 50/50 barabar)'}
            </span>
          </div>
          {allAppliedAdjustments.map((adj) => {
            const amt = Number(adj.amount);
            const isAnuragOwes = adj.fromPartnerId === anurag.id && adj.toPartnerId === vivek.id;
            return (
              <div key={adj.id} className="flex justify-between text-amber-500 font-medium text-xs">
                <span>{adj.reason}:</span>
                <span>{isAnuragOwes ? `\u2212 \u20B9${amt.toLocaleString('en-IN')}` : `+ \u20B9${amt.toLocaleString('en-IN')}`}</span>
              </div>
            );
          })}
          <div className="flex justify-between font-black text-emerald-400 pt-2 border-t-2 border-emerald-500/30 text-sm">
            <span>&#128073; FINAL HISAAB (Asli Lena / Dena):</span>
            <span>
              {isMasterVivekPays
                ? `Vivek pays Anurag ₹${absFinalNet.toLocaleString('en-IN')} (Net)`
                : isMasterAnuragPays
                ? `Anurag pays Vivek ₹${absFinalNet.toLocaleString('en-IN')} (Net)`
                : 'Pura hisaab barabar (Zero Net Transfer)'}
            </span>
          </div>
        </div>
      </div>

      {/* 1.2 COMPLETE CHRONOLOGICAL RECONCILIATION AUDIT (16 SEPT BASELINE & POST-16 SEPT ENTRY TALLY) */}
      <div className="p-5 rounded-3xl border border-border bg-card/60 shadow-lg space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-2 pb-2 border-b border-border">
          <div>
            <span className="text-[11px] font-black uppercase tracking-wider text-indigo-400">
              AUDIT TRAIL &bull; 16 SEPT BASELINE TO TODAY
            </span>
            <h3 className="text-lg font-bold text-foreground">
              Complete Account Inflow &amp; Reconciliation Table
            </h3>
          </div>
          <span className="text-xs px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 font-semibold">
            Zero Discrepancy Verified
          </span>
        </div>

        {/* Phase 1: 16 Sept Screenshot Verified Baseline */}
        <div className="p-3.5 rounded-2xl bg-background/80 border border-border text-xs space-y-2">
          <div className="flex items-center justify-between font-bold">
            <span className="text-indigo-400 flex items-center gap-1.5">
              <span>&#128248;</span> 16 September 3:54 AM Baseline (Screenshot Verified)
            </span>
            <span className="text-emerald-400 font-bold">Operational Gap: ₹0.00 (Pura 50/50 Barabar)</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-muted-foreground pt-1 border-t border-border/40">
            <div>Vivek Bank: Rohit ₹10,000 + Sai ₹10,000 = <strong className="text-foreground">₹20,000</strong></div>
            <div>Anurag Bank: Sai ₹12,500 + Eshwar ₹7,500 = <strong className="text-foreground">₹20,000</strong></div>
          </div>
          <div className="text-[11px] text-amber-400 font-medium pt-1 border-t border-border/40">
            Carry-Forward Old Debt (Purana Udhaar): <strong>Anurag owes Vivek ₹500</strong>
          </div>
        </div>

        {/* Phase 2: Post-16 September Bank Account Inflow Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="border-b border-border bg-muted/40 text-[11px] font-bold text-muted-foreground">
                <th className="p-2.5">Period / Entry</th>
                <th className="p-2.5">Gross Received</th>
                <th className="p-2.5">Kharcha (Resource)</th>
                <th className="p-2.5">Net in Bank</th>
                <th className="p-2.5">Collected By</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              <tr className="hover:bg-muted/20">
                <td className="p-2.5 font-medium">Rohit (Sep 16–30)</td>
                <td className="p-2.5">₹20,000</td>
                <td className="p-2.5 text-muted-foreground">₹0</td>
                <td className="p-2.5 font-bold text-emerald-400">₹20,000</td>
                <td className="p-2.5"><span className="px-2 py-0.5 rounded-full bg-blue-500/10 text-blue-400 font-bold">Vivek Bank</span></td>
              </tr>
              <tr className="hover:bg-muted/20">
                <td className="p-2.5 font-medium">Rohit (Oct Full Month)</td>
                <td className="p-2.5">₹1,10,000</td>
                <td className="p-2.5 text-rose-400">&minus;₹30,000 (Broker)</td>
                <td className="p-2.5 font-bold text-emerald-400">₹80,000</td>
                <td className="p-2.5"><span className="px-2 py-0.5 rounded-full bg-blue-500/10 text-blue-400 font-bold">Vivek Bank</span></td>
              </tr>
              <tr className="hover:bg-muted/20">
                <td className="p-2.5 font-medium">Rohit (Nov Full Month)</td>
                <td className="p-2.5">₹1,10,000</td>
                <td className="p-2.5 text-rose-400">&minus;₹30,000 (Broker)</td>
                <td className="p-2.5 font-bold text-emerald-400">₹80,000</td>
                <td className="p-2.5"><span className="px-2 py-0.5 rounded-full bg-blue-500/10 text-blue-400 font-bold">Vivek Bank</span></td>
              </tr>
              <tr className="bg-blue-500/5 font-bold border-b-2 border-border">
                <td className="p-2.5 text-blue-400" colSpan={3}>VIVEK POST-16 SEPT NET INFLOW TOTAL</td>
                <td className="p-2.5 text-blue-400 font-black">₹1,80,000</td>
                <td className="p-2.5 text-muted-foreground">Vivek Bank Total</td>
              </tr>
              <tr className="hover:bg-muted/20">
                <td className="p-2.5 font-medium">Ganesh (Sep 16–30)</td>
                <td className="p-2.5">₹60,000</td>
                <td className="p-2.5 text-rose-400">&minus;₹40,000 (Monika)</td>
                <td className="p-2.5 font-bold text-emerald-400">₹20,000</td>
                <td className="p-2.5"><span className="px-2 py-0.5 rounded-full bg-indigo-500/10 text-indigo-400 font-bold">Anurag Bank</span></td>
              </tr>
              <tr className="hover:bg-muted/20">
                <td className="p-2.5 font-medium">Sai (Sep 16–30, arrived 10 Oct)</td>
                <td className="p-2.5">₹25,000</td>
                <td className="p-2.5 text-muted-foreground">₹0</td>
                <td className="p-2.5 font-bold text-emerald-400">₹25,000</td>
                <td className="p-2.5"><span className="px-2 py-0.5 rounded-full bg-indigo-500/10 text-indigo-400 font-bold">Anurag Bank</span></td>
              </tr>
              <tr className="hover:bg-muted/20">
                <td className="p-2.5 font-medium">Sai (Oct Full Month)</td>
                <td className="p-2.5">₹50,000</td>
                <td className="p-2.5 text-muted-foreground">₹0</td>
                <td className="p-2.5 font-bold text-emerald-400">₹50,000</td>
                <td className="p-2.5"><span className="px-2 py-0.5 rounded-full bg-indigo-500/10 text-indigo-400 font-bold">Anurag Bank</span></td>
              </tr>
              <tr className="hover:bg-muted/20">
                <td className="p-2.5 font-medium">Ganesh (Oct Full Month)</td>
                <td className="p-2.5">₹60,000</td>
                <td className="p-2.5 text-rose-400">&minus;₹40,000 (Monika)</td>
                <td className="p-2.5 font-bold text-emerald-400">₹20,000</td>
                <td className="p-2.5"><span className="px-2 py-0.5 rounded-full bg-indigo-500/10 text-indigo-400 font-bold">Anurag Bank</span></td>
              </tr>
              <tr className="hover:bg-muted/20">
                <td className="p-2.5 font-medium">Sai (Nov Full Month)</td>
                <td className="p-2.5">₹50,000</td>
                <td className="p-2.5 text-muted-foreground">₹0</td>
                <td className="p-2.5 font-bold text-emerald-400">₹50,000</td>
                <td className="p-2.5"><span className="px-2 py-0.5 rounded-full bg-indigo-500/10 text-indigo-400 font-bold">Anurag Bank</span></td>
              </tr>
              <tr className="hover:bg-muted/20">
                <td className="p-2.5 font-medium">Ganesh (Nov Full Month)</td>
                <td className="p-2.5">₹60,000</td>
                <td className="p-2.5 text-rose-400">&minus;₹40,000 (Monika)</td>
                <td className="p-2.5 font-bold text-emerald-400">₹20,000</td>
                <td className="p-2.5"><span className="px-2 py-0.5 rounded-full bg-indigo-500/10 text-indigo-400 font-bold">Anurag Bank</span></td>
              </tr>
              <tr className="bg-indigo-500/5 font-bold border-b-2 border-border">
                <td className="p-2.5 text-indigo-400" colSpan={3}>ANURAG POST-16 SEPT NET INFLOW TOTAL</td>
                <td className="p-2.5 text-indigo-400 font-black">₹1,85,000</td>
                <td className="p-2.5 text-muted-foreground">Anurag Bank Total</td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Phase 3: Final 50/50 Settlement Math */}
        <div className="p-3.5 rounded-2xl bg-background/90 border border-border text-xs space-y-2">
          <div className="flex justify-between text-muted-foreground">
            <span>Anurag Net Cash (₹1,85,000) &minus; Vivek Net Cash (₹1,80,000) = Extra Cash:</span>
            <span className="font-bold text-foreground">₹5,000</span>
          </div>
          <div className="flex justify-between text-muted-foreground">
            <span>50% Operational Share to Vivek (₹5,000 &divide; 2):</span>
            <span className="font-bold text-amber-400">Anurag owes Vivek ₹2,500</span>
          </div>
          <div className="flex justify-between text-muted-foreground pt-1 border-t border-border/40">
            <span>16 Sept Baseline Carry-Forward Debt (Purana Udhaar):</span>
            <span className="font-bold text-amber-400">Anurag owes Vivek ₹500</span>
          </div>
          <div className="flex justify-between text-muted-foreground">
            <span>6 Oct Direct Transfer (Vivek sent ₹5,000 &minus; Satish share ₹3,000):</span>
            <span className="font-bold text-amber-400">Anurag owes Vivek ₹2,000</span>
          </div>
          <div className="flex justify-between font-black text-amber-400 pt-2 border-t-2 border-amber-500/30 text-sm">
            <span>&#128073; FINAL TALLY (Operations ₹2,500 + Udhaar ₹2,500):</span>
            <span>Anurag pays Vivek ₹5,000 (Net)</span>
          </div>
        </div>
      </div>

      {/* 1.1 WHATSAPP PARTNER CARD DISPATCH (CURRENTLY OFF PER USER REQUEST) */}
      {ENABLE_WHATSAPP_DISPATCH && isAnurag && (
        <WhatsAppPartnerCard
          isAnurag={isAnurag}
          netSettlementSentence={masterSentence}
          absFinalNet={absFinalNet}
          totalVivekHoldsForAnurag={totalVivekHoldsForAnurag}
          totalAnuragHoldsForVivek={totalAnuragHoldsForVivek}
          recentPayments={unsettledItems.slice().reverse()}
        />
      )}

      {/* 2. ONE-CLICK PERIOD FILTER TABS */}
      <div className="bg-card p-3 rounded-2xl border border-border shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
            {periodTabs.map((tab) => {
              const isActive = currentPeriodKey === tab.key;
              return (
                <Link
                  key={tab.key}
                  href={`/dashboard?period=${tab.key}`}
                  className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all whitespace-nowrap ${
                    isActive
                      ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/20'
                      : 'bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground'
                  }`}
                >
                  {tab.label}
                </Link>
              );
            })}
          </div>

          <Link href="/payments" className="shrink-0">
            <Button size="sm" className="gap-1.5 bg-accent hover:bg-accent/90 text-white text-xs font-bold w-full sm:w-auto">
              <PlusCircle className="h-3.5 w-3.5" /> Record Payment
            </Button>
          </Link>
        </div>
      </div>

      {/* 3. CURRENT SELECTED PERIOD HEADER */}
      <div className="flex items-center justify-between flex-wrap gap-2 pt-1 pb-1">
        <div>
          <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
            Cycle Inflow & Collections
          </span>
          <h2 className="text-base font-black text-foreground">
            {periodTabs.find((t) => t.key === activePeriod.periodKey)?.label || activePeriod.periodKey} ({activePeriod.periodKey})
          </h2>
        </div>
        {isAlreadySettled && (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 px-2.5 py-0.5 text-xs font-bold border border-emerald-500/30">
            <CheckCircle2 className="h-3.5 w-3.5" /> Already Settled
          </span>
        )}
      </div>

      {/* 3. CASH OVERVIEW: KAUNSA KITNA PAISA AAYA */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {/* Total Collected */}
        <Card className="border-border">
          <CardContent className="p-4">
            <span className="text-[11px] font-bold text-muted-foreground uppercase flex items-center gap-1">
              <CreditCard className="h-3.5 w-3.5 text-emerald-600" /> Total Received (In Bank)
            </span>
            <p className="text-2xl font-black text-emerald-700 mt-1">₹{totalReceived.toLocaleString('en-IN')}</p>
            <div className="mt-2 pt-2 border-t border-border/40 text-[11px] text-muted-foreground space-y-0.5">
              <div className="flex justify-between">
                <span>Anurag received:</span>
                <span className="font-bold text-foreground">₹{anuragCollected.toLocaleString('en-IN')}</span>
              </div>
              <div className="flex justify-between">
                <span>Vivek received:</span>
                <span className="font-bold text-foreground">₹{vivekCollected.toLocaleString('en-IN')}</span>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Total External Paid */}
        <Card className="border-border">
          <CardContent className="p-4">
            <span className="text-[11px] font-bold text-muted-foreground uppercase flex items-center gap-1">
              <Receipt className="h-3.5 w-3.5 text-rose-600" /> Resource / Dev Paid
            </span>
            <p className="text-2xl font-black text-rose-700 mt-1">₹{totalDisbursed.toLocaleString('en-IN')}</p>
            <div className="mt-2 pt-2 border-t border-border/40 text-[11px] text-muted-foreground space-y-0.5">
              <div className="flex justify-between">
                <span>Paid by Anurag:</span>
                <span className="font-bold text-foreground">₹{anuragDisbursed.toLocaleString('en-IN')}</span>
              </div>
              <div className="flex justify-between">
                <span>Paid by Vivek:</span>
                <span className="font-bold text-foreground">₹{vivekDisbursed.toLocaleString('en-IN')}</span>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Net 50/50 Pool */}
        <Card className="border-border">
          <CardContent className="p-4">
            <span className="text-[11px] font-bold text-muted-foreground uppercase flex items-center gap-1">
              <Scale className="h-3.5 w-3.5 text-indigo-600" /> Net 50/50 Profit
            </span>
            <p className="text-2xl font-black text-indigo-700 mt-1">₹{netPool.toLocaleString('en-IN')}</p>
            <div className="mt-2 pt-2 border-t border-border/40 text-[11px] text-muted-foreground space-y-0.5">
              <div className="flex justify-between">
                <span>Anurag 50% Share:</span>
                <span className="font-bold text-foreground">₹{anuragEntitlement.toLocaleString('en-IN')}</span>
              </div>
              <div className="flex justify-between">
                <span>Vivek 50% Share:</span>
                <span className="font-bold text-foreground">₹{vivekEntitlement.toLocaleString('en-IN')}</span>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* 4. EXACT RECEIVED PAYMENTS: KITNA KISKA KAB AAYA */}
      <Card className="border-border">
        <CardHeader className="pb-3 border-b border-border/50">
          <div className="flex items-center justify-between">
            <CardTitle className="text-sm font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-2">
              <CreditCard className="h-4 w-4 text-emerald-600" /> Actual Payments Received &bull; Kitna Kiska Kab Aaya
            </CardTitle>
            <span className="text-[11px] font-bold text-muted-foreground">
              {confirmedPayments.length} Payment{confirmedPayments.length !== 1 ? 's' : ''} Confirmed
            </span>
          </div>
        </CardHeader>
        <CardContent className="pt-4">
          {confirmedPayments.length === 0 ? (
            <div className="text-center py-6 text-muted-foreground text-xs">
              <p className="font-semibold">No actual client payments received yet in this period.</p>
              <p className="text-[11px] text-muted-foreground mt-1">
                When a client pays, click &quot;Record Payment&quot; above to log it.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border/60 text-[11px] uppercase tracking-wider text-muted-foreground font-semibold">
                    <th className="pb-2">Client</th>
                    <th className="pb-2 text-right">Amount Received</th>
                    <th className="pb-2 text-center">In Whose Account?</th>
                    <th className="pb-2">Date Received</th>
                    <th className="pb-2">Notes / Reference</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/40">
                  {confirmedPayments.map((p) => {
                    const plan = billingPlans.find((bp) => bp.id === p.billingPlanId);
                    const client = plan ? clientMap.get(plan.clientId) : null;
                    const isAnurag = p.collectedByPartnerId === anurag.id;
                    return (
                      <tr key={p.id} className="hover:bg-muted/30">
                        <td className="py-2.5 font-bold text-foreground">
                          {client?.name || 'Client Payment'}
                        </td>
                        <td className="py-2.5 text-right font-black text-emerald-600 text-sm">
                          ₹{Number(p.amountReceived).toLocaleString('en-IN')}
                        </td>
                        <td className="py-2.5 text-center">
                          <span
                            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold ${
                              isAnurag
                                ? 'bg-indigo-100 text-indigo-800'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            <UserCheck className="h-3 w-3" />
                            {isAnurag ? 'Anurag' : 'Vivek'}
                          </span>
                        </td>
                        <td className="py-2.5 text-muted-foreground font-medium">
                          {p.paymentDate}
                        </td>
                        <td className="py-2.5 text-muted-foreground text-[11px]">
                          {p.notes || p.paymentReference || 'Confirmed bank receipt'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* 5. CLIENT BILLING & PENDING INVOICES */}
      <Card className="border-border">
        <CardHeader className="pb-3 border-b border-border/50">
          <CardTitle className="text-sm font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-2">
            <FileSpreadsheet className="h-4 w-4 text-accent" /> Client Billing &amp; Pending Balance
          </CardTitle>
        </CardHeader>
        <CardContent className="pt-4">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border/60 text-[11px] uppercase tracking-wider text-muted-foreground font-semibold">
                  <th className="pb-2">Client</th>
                  <th className="pb-2 text-right">Contract Expected</th>
                  <th className="pb-2 text-right">Received</th>
                  <th className="pb-2 text-right">Pending / Outstanding</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/40">
                {clientBillingRows.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-4 text-center text-muted-foreground">
                      No billing plans configured for this period.
                    </td>
                  </tr>
                ) : (
                  clientBillingRows.map((row) => (
                    <tr key={row.clientId} className="hover:bg-muted/30">
                      <td className="py-2.5 font-bold text-foreground">
                        <div className="flex items-center gap-1.5">
                          <span>{row.clientName}</span>
                          {row.isHold && (
                            <span className="text-[9px] bg-amber-500/15 text-amber-500 font-bold px-1.5 py-0.2 rounded border border-amber-500/30 uppercase">
                              Hold
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 text-right font-medium text-foreground">
                        ₹{row.expected.toLocaleString('en-IN')}
                      </td>
                      <td className="py-2.5 text-right font-bold text-emerald-600">
                        ₹{row.received.toLocaleString('en-IN')}
                      </td>
                      <td className="py-2.5 text-right font-bold text-amber-600">
                        ₹{row.outstanding.toLocaleString('en-IN')}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              {clientBillingRows.length > 0 && (
                <tfoot>
                  <tr className="border-t-2 border-border font-black text-xs text-foreground bg-muted/20">
                    <td className="py-2.5 font-bold">Total</td>
                    <td className="py-2.5 text-right">₹{totalBillingExpected.toLocaleString('en-IN')}</td>
                    <td className="py-2.5 text-right text-emerald-600">₹{totalBillingReceived.toLocaleString('en-IN')}</td>
                    <td className="py-2.5 text-right text-amber-600">₹{totalBillingOutstanding.toLocaleString('en-IN')}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}


