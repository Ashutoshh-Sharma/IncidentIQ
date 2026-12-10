import { Bar, BarChart, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

const STATUS_COLORS = {
  Open: '#dc2626',
  Investigating: '#d97706',
  Mitigated: '#2563eb',
  Resolved: '#059669'
};

const SEVERITY_COLORS = {
  SEV1: '#dc2626',
  SEV2: '#d97706',
  SEV3: '#2563eb',
  SEV4: '#6b7280'
};

export default function StatusCharts({ summaryCounts }) {
  const total = summaryCounts?.total || 0;
  const byStatus = summaryCounts?.byStatus || {
    open: 0,
    investigating: 0,
    mitigated: 0,
    resolved: 0
  };
  const bySeverity = summaryCounts?.bySeverity || {
    sev1: 0,
    sev2: 0,
    sev3: 0,
    sev4: 0
  };

  if (total === 0) {
    return (
      <section
        aria-label="Operational distribution charts"
        className="rounded-lg border border-borderSubtle bg-surface px-4 py-3.5 text-xs text-inkMuted shadow-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-medium text-ink">Workflow & Severity Distribution</span>
          <span>Insufficient data — charts populate once incidents exist in the current scope.</span>
        </div>
      </section>
    );
  }

  const statusData = [
    { name: 'Open', count: byStatus.open },
    { name: 'Investigating', count: byStatus.investigating },
    { name: 'Mitigated', count: byStatus.mitigated },
    { name: 'Resolved', count: byStatus.resolved }
  ];

  const severityData = [
    { name: 'SEV1', count: bySeverity.sev1 },
    { name: 'SEV2', count: bySeverity.sev2 },
    { name: 'SEV3', count: bySeverity.sev3 },
    { name: 'SEV4', count: bySeverity.sev4 }
  ];

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <section className="min-w-0 rounded-lg border border-borderSubtle bg-surface px-4 py-3 shadow-xs">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-inkSubtle">
            Workflow Distribution
          </h2>
          <span className="text-[11px] tabular-nums text-inkSubtle">{total} total</span>
        </div>
        <div className="mt-2 h-24 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={statusData}
              layout="vertical"
              margin={{ top: 2, right: 28, left: 4, bottom: 2 }}
            >
              <XAxis type="number" hide domain={[0, (maxVal) => Math.max(maxVal, 1)]} />
              <YAxis
                type="category"
                dataKey="name"
                width={86}
                stroke="#4b5563"
                fontSize={11}
                tickLine={false}
                axisLine={false}
              />
              <Tooltip
                cursor={{ fill: '#f8f9fb' }}
                contentStyle={{
                  backgroundColor: '#ffffff',
                  borderColor: '#e2e6ef',
                  borderRadius: '0.375rem',
                  color: '#111827',
                  fontSize: '12px',
                  boxShadow: '0 1px 3px rgba(15,23,42,0.08)'
                }}
              />
              <Bar
                dataKey="count"
                barSize={10}
                radius={[3, 3, 3, 3]}
                background={{ fill: '#f2f4f8', radius: 3 }}
              >
                {statusData.map((entry) => (
                  <Cell key={entry.name} fill={STATUS_COLORS[entry.name]} />
                ))}
                <LabelList
                  dataKey="count"
                  position="right"
                  fill="#4b5563"
                  fontSize={11}
                  fontWeight={500}
                />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>

      <section className="min-w-0 rounded-lg border border-borderSubtle bg-surface px-4 py-3 shadow-xs">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-inkSubtle">
            Severity Breakdown
          </h2>
          <span className="text-[11px] text-inkSubtle">SEV1–SEV4</span>
        </div>
        <div className="mt-2 h-24 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={severityData}
              layout="vertical"
              margin={{ top: 2, right: 28, left: 4, bottom: 2 }}
            >
              <XAxis type="number" hide domain={[0, (maxVal) => Math.max(maxVal, 1)]} />
              <YAxis
                type="category"
                dataKey="name"
                width={54}
                stroke="#4b5563"
                fontSize={11}
                tickLine={false}
                axisLine={false}
              />
              <Tooltip
                cursor={{ fill: '#f8f9fb' }}
                contentStyle={{
                  backgroundColor: '#ffffff',
                  borderColor: '#e2e6ef',
                  borderRadius: '0.375rem',
                  color: '#111827',
                  fontSize: '12px',
                  boxShadow: '0 1px 3px rgba(15,23,42,0.08)'
                }}
              />
              <Bar
                dataKey="count"
                barSize={10}
                radius={[3, 3, 3, 3]}
                background={{ fill: '#f2f4f8', radius: 3 }}
              >
                {severityData.map((entry) => (
                  <Cell key={entry.name} fill={SEVERITY_COLORS[entry.name]} />
                ))}
                <LabelList
                  dataKey="count"
                  position="right"
                  fill="#4b5563"
                  fontSize={11}
                  fontWeight={500}
                />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>
    </div>
  );
}
