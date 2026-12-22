import React, { useState, useEffect } from 'react';
import { 
  Boxes, AlertTriangle, Clock, CheckCircle2, ShieldAlert, 
  Trash2, Tag, Percent, RefreshCw, Search, ArrowRight, ShieldCheck 
} from 'lucide-react';
import api from '../lib/api';
import { useFeedback } from '../components/FeedbackProvider';
import { useCapabilities } from '../context/CapabilityContext';
import PageContainer from '../components/layout/PageContainer';
import { PageHeader, Badge, Button, KpiCard } from '../components/UI';

export default function BatchesExpiryPage() {
  const { toast, confirm } = useFeedback();
  const { hasCapability } = useCapabilities();

  const [loading, setLoading] = useState(true);
  const [data, setData] = useState(null);
  const [activeFilter, setActiveFilter] = useState('all'); // all | expired | critical | expiring_soon
  const [searchQuery, setSearchQuery] = useState('');

  const fetchBatches = async () => {
    try {
      setLoading(true);
      const res = await api.get('/inventory/batches/summary');
      setData(res.data);
    } catch (e) {
      toast('Failed to load batch expiry data', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchBatches();
  }, []);

  const summary = data?.summary || {
    total_batch_items: 0,
    expired_count: 0,
    critical_7d_count: 0,
    expiring_30d_count: 0,
    healthy_count: 0,
  };

  const getFilteredItems = () => {
    if (!data) return [];
    let items = [];
    if (activeFilter === 'expired') items = data.expired || [];
    else if (activeFilter === 'critical') items = data.critical_7d || [];
    else if (activeFilter === 'expiring_soon') items = data.expiring_30d || [];
    else items = [...(data.expired || []), ...(data.critical_7d || []), ...(data.expiring_30d || []), ...(data.healthy || [])];

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      items = items.filter(i => 
        i.name.toLowerCase().includes(q) || 
        i.batch_number.toLowerCase().includes(q) ||
        (i.sku && i.sku.toLowerCase().includes(q))
      );
    }
    return items;
  };

  const filteredItems = getFilteredItems();

  return (
    <PageContainer className="pb-3">
      <div className="space-y-6">
        <PageHeader
          eyebrow="Perishable & FEFO Management"
          title="Batch & Expiry Control Center"
          subtitle="Track expiration dates, monitor perishable stock risk zones, and manage inventory turnover."
          action={
            <Button size="sm" onClick={fetchBatches} className="flex items-center gap-2">
              <RefreshCw size={14} className={loading ? "animate-spin" : ""} /> Refresh Data
            </Button>
          }
        />

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4" role="group" aria-label="Batch expiry filters">
          {[
            { filter: "expired", tone: "danger", title: "Past expiry date", value: summary.expired_count, hint: "Write off or return", icon: <ShieldAlert size={18} /> },
            { filter: "critical", tone: "warning", title: "Critical (1–7 days)", value: summary.critical_7d_count, hint: "Urgent clearance markdown", icon: <AlertTriangle size={18} /> },
            { filter: "expiring_soon", tone: "info", title: "Expiring soon (8–30 days)", value: summary.expiring_30d_count, hint: "FEFO priority selling", icon: <Clock size={18} /> },
            { filter: "all", tone: "brand", title: "Total tracked batches", value: summary.total_batch_items, hint: summary.healthy_count + " healthy batches", icon: <CheckCircle2 size={18} /> },
          ].map(({ filter, ...metric }) => (
            <button key={filter} type="button" className="app-metric-filter min-w-0 rounded-2xl text-left"
              aria-pressed={activeFilter === filter} onClick={() => setActiveFilter(filter)}>
              <KpiCard {...metric} className="h-full" />
            </button>
          ))}
        </div>

        {/* Filter & Search Bar */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-4 p-4 rounded-2xl bg-surface-ground dark:bg-slate-900/60 border border-token-border-subtle dark:border-white/10">
          <div className="relative w-full sm:w-80">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500 dark:text-slate-400" size={16} />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by product, batch # or SKU..."
              className="w-full pl-10 pr-4 py-2 bg-surface-input border border-token-border-interactive rounded-xl text-xs text-token-text-primary placeholder:text-token-text-muted focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto overflow-x-auto pb-1 sm:pb-0">
            {['all', 'expired', 'critical', 'expiring_soon'].map(filterKey => (
              <button
                key={filterKey}
                onClick={() => setActiveFilter(filterKey)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer capitalize ${
                  activeFilter === filterKey
                    ? 'bg-indigo-600 text-white'
                    : 'bg-surface-ground dark:bg-white/5 text-token-text-secondary dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-white/10 hover:text-token-text-primary'
                }`}
              >
                {filterKey.replace('_', ' ')}
              </button>
            ))}
          </div>
        </div>

        {/* Batches Table */}
        <div className="rounded-2xl border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-slate-900/60 overflow-hidden shadow-2xl">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-surface-ground dark:bg-black/30 border-b border-token-border-subtle dark:border-white/10 text-[10px] font-black uppercase tracking-widest text-token-text-secondary dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3">Product Name</th>
                  <th className="px-4 py-3">Batch Number</th>
                  <th className="px-4 py-3">Expiry Date</th>
                  <th className="px-4 py-3 text-center">Days Left</th>
                  <th className="px-4 py-3 text-right">Available Qty</th>
                  <th className="px-4 py-3 text-right">Stock Value</th>
                  <th className="px-4 py-3 text-center">Risk Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {filteredItems.map(item => {
                  const isExpired = item.status === 'expired';
                  const isCritical = item.status === 'critical';
                  const isExpiring = item.status === 'expiring_soon';

                  return (
                    <tr key={item.id} className="hover:bg-white/[0.02] transition">
                      <td className="px-4 py-3.5 font-bold text-slate-900 dark:text-white">
                        <div>{item.name}</div>
                        <div className="text-[10px] font-mono text-slate-500">{item.sku || 'No SKU'}</div>
                      </td>
                      <td className="px-4 py-3.5 font-mono text-slate-700 dark:text-slate-300 font-bold">
                        {item.batch_number}
                      </td>
                      <td className="px-4 py-3.5 font-mono text-slate-700 dark:text-slate-300">
                        {item.expiry_date || 'N/A'}
                      </td>
                      <td className="px-4 py-3.5 text-center font-mono font-bold">
                        {item.days_to_expiry !== null ? (
                          <span className={isExpired ? 'text-rose-700 dark:text-rose-400' : isCritical ? 'text-amber-700 dark:text-amber-400' : isExpiring ? 'text-sky-700 dark:text-sky-400' : 'text-emerald-700 dark:text-emerald-400'}>
                            {item.days_to_expiry < 0 ? `${Math.abs(item.days_to_expiry)}d Ago` : `${item.days_to_expiry}d`}
                          </span>
                        ) : (
                          <span className="text-slate-500">-</span>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono font-bold text-slate-900 dark:text-white">
                        {item.quantity} {item.unit_of_measure}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono font-bold text-slate-700 dark:text-slate-300">
                        LKR {item.stock_value.toLocaleString()}
                      </td>
                      <td className="px-4 py-3.5 text-center">
                        <span className={`px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider border ${
                          isExpired 
                            ? 'bg-rose-500/10 text-rose-800 dark:text-rose-400 border-rose-500/30'
                            : isCritical
                            ? 'bg-amber-500/10 text-amber-800 dark:text-amber-400 border-amber-500/30'
                            : isExpiring
                            ? 'bg-sky-500/10 text-sky-800 dark:text-sky-400 border-sky-500/30'
                            : 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-400 border-emerald-500/30'
                        }`}>
                          {item.status.replace('_', ' ')}
                        </span>
                      </td>
                    </tr>
                  );
                })}
                {filteredItems.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-4 py-12 text-center text-slate-500">
                      No batch items match the selected filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

      </div>
    </PageContainer>
  );
}
