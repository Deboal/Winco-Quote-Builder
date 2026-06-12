import { motion } from 'framer-motion';
import { useState, useEffect } from 'react';

const YEARS = [
  {
    year: '2025',
    rows: [
      { label: 'Mobilization / Demobilization', amount: '$45,000.00' },
      { label: 'Foundation Install - Rock', amount: '$175,000.00' },
      { label: 'Structure Assembly', amount: '$117,600.00' },
      { label: 'Wire Stringing (Bundle)', amount: '$396,000.00' },
    ],
    total: '$733,600.00',
  },
  {
    year: '2026',
    rows: [
      { label: 'Structure Assembly (Phase 2)', amount: '$142,800.00' },
      { label: 'Wire Stringing (Bundle)', amount: '$228,000.00' },
      { label: 'Restoration & Cleanup', amount: '$58,000.00' },
    ],
    total: '$428,800.00',
  },
];

export function Scene5() {
  const [phase, setPhase] = useState(0);

  useEffect(() => {
    const timers = [
      setTimeout(() => setPhase(1), 500), // Scale up doc
      setTimeout(() => setPhase(2), 1500), // Show content
      setTimeout(() => setPhase(3), 2500), // Highlight total
      setTimeout(() => setPhase(4), 7200), // Exit
    ];
    return () => timers.forEach(t => clearTimeout(t));
  }, []);

  return (
    <motion.div
      className="absolute inset-0 flex items-center justify-center bg-gray-100"
      initial={{ opacity: 0, scale: 0.9 }}
      animate={{ opacity: phase >= 4 ? 0 : 1, scale: phase >= 4 ? 1.1 : 1 }}
      exit={{ opacity: 0, scale: 1.1 }}
      transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
    >
      <motion.div 
        className="w-[52vw] h-[88vh] bg-white shadow-2xl flex flex-col"
        initial={{ y: 100 }}
        animate={{ y: 0 }}
        transition={{ type: 'spring', damping: 25, stiffness: 200 }}
      >
        {/* Document Header */}
        <div className="bg-[#212934] text-white py-5 px-10 flex flex-col items-center justify-center relative">
          <h1 className="text-2xl font-black tracking-widest uppercase text-white mb-1">
            Winco Powerline Services
          </h1>
          <p className="text-[10px] text-gray-300 tracking-wide">
            22300 Yellow Gate Lane NE, Aurora OR 97002 · 503.678.6060
          </p>
          <div className="absolute bottom-0 left-0 right-0 h-7 bg-[#FCB033] flex items-center justify-center translate-y-1/2">
            <span className="text-[11px] font-bold text-[#212934] uppercase tracking-widest">
              A Quanta Services Company — Industry Leading Precision
            </span>
          </div>
        </div>

        {/* Doc Body */}
        <div className="flex-1 px-12 py-9 flex flex-col overflow-hidden">
          <div className="mt-2 mb-6 flex justify-between items-start">
            <div>
              <h3 className="text-[10px] font-bold text-gray-400 uppercase mb-1">Prepared For</h3>
              <p className="text-sm font-bold text-[#212934]">Pacific Power</p>
              <p className="text-xs text-gray-500">Vantage-Pomona 230kV Rebuild</p>
              <p className="text-xs text-gray-500">≈ 28 weeks · pricing years derived automatically</p>
            </div>
            <div className="text-right">
              <h2 className="text-xl font-bold text-[#212934]">2025 PROJECT ESTIMATE</h2>
              <p className="text-xs text-gray-500 mt-1">Date: {new Date().toLocaleDateString()}</p>
            </div>
          </div>

          <motion.div 
            className="flex-1 flex flex-col gap-6"
            initial={{ opacity: 0 }}
            animate={{ opacity: phase >= 2 ? 1 : 0 }}
          >
            {YEARS.map((yr) => (
              <div key={yr.year}>
                {/* Per-year gold band */}
                <div className="bg-[#FCB033] px-4 py-2">
                  <span className="text-sm font-black text-[#212934] uppercase tracking-wider">
                    {yr.year} Project Estimate
                  </span>
                </div>
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-gray-300 bg-gray-50">
                      <th className="px-4 py-1.5 text-[10px] font-bold text-gray-500 uppercase">Item</th>
                      <th className="px-4 py-1.5 text-[10px] font-bold text-gray-500 uppercase text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {yr.rows.map((r) => (
                      <tr key={r.label}>
                        <td className="px-4 py-2 text-sm text-gray-600">{r.label}</td>
                        <td className="px-4 py-2 text-sm font-medium text-[#212934] text-right tabular-nums">{r.amount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {/* Per-year total */}
                <div className="bg-[#212934] px-4 py-2 flex justify-between items-center">
                  <span className="text-xs font-bold text-white uppercase tracking-wider">
                    Estimated Project Total ({yr.year})
                  </span>
                  <span className="text-sm font-bold text-[#FCB033] tabular-nums">{yr.total}</span>
                </div>
              </div>
            ))}
          </motion.div>

          <motion.div 
            className="mt-6 bg-[#212934] p-5 flex justify-between items-center"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: phase >= 3 ? 1 : 0, y: phase >= 3 ? 0 : 20 }}
          >
            <span className="text-white font-bold tracking-wider uppercase">Grand Total</span>
            <span className="text-2xl font-black text-[#FCB033] tabular-nums">$1,162,400.00</span>
          </motion.div>

        </div>
      </motion.div>
    </motion.div>
  );
}
