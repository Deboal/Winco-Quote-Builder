import { motion } from 'framer-motion';
import { useState, useEffect } from 'react';

const TABS = ['1. Info', '2. Pricing Path', '3. Line Items', '4. Crew', '5. Preview'];

const LINE_ITEMS = [
  { label: 'Mobilization / Demobilization', td: '1.00', units: '1.00', rate: '$45,000.00', ext: '$45,000.00' },
  { label: 'Foundation Install - Rock', td: '14.00', units: '1.00', rate: '$12,500.00', ext: '$175,000.00' },
  { label: 'Structure Assembly', td: '28.00', units: '1.00', rate: '$4,200.00', ext: '$117,600.00' },
  { label: 'Wire Stringing (Bundle)', td: '18.00', units: '1.00', rate: '$22,000.00', ext: '$396,000.00' },
];

export function Scene3() {
  const [phase, setPhase] = useState(0);

  useEffect(() => {
    const timers = [
      setTimeout(() => setPhase(1), 500), // Show UI
      setTimeout(() => setPhase(2), 1500), // Click Auto-Generate
      setTimeout(() => setPhase(3), 2000), // Row 1
      setTimeout(() => setPhase(4), 2200), // Row 2
      setTimeout(() => setPhase(5), 2400), // Row 3
      setTimeout(() => setPhase(6), 2600), // Row 4
      setTimeout(() => setPhase(7), 8300), // Exit
    ];
    return () => timers.forEach(t => clearTimeout(t));
  }, []);

  return (
    <motion.div
      className="absolute inset-0 flex flex-col bg-gray-50 pt-16 px-16 pb-8"
      initial={{ opacity: 0, y: 50 }}
      animate={{ opacity: phase >= 7 ? 0 : 1, y: phase >= 7 ? -50 : 0 }}
      exit={{ opacity: 0, y: -50 }}
      transition={{ duration: 0.8 }}
    >
      <div className="w-full max-w-[1200px] mx-auto flex flex-col h-full bg-white shadow-xl rounded-xl border border-gray-200 overflow-hidden">
        
        {/* App Header */}
        <div className="h-14 bg-white border-b border-gray-200 flex items-center px-6 justify-between">
          <div>
            <h2 className="text-lg font-bold text-[#212934]">Vantage-Pomona 230kV Rebuild</h2>
            <p className="text-xs text-gray-500">Pacific Power</p>
          </div>
          <div className="flex items-center gap-4">
            <span className="text-sm font-bold text-[#FCB033]">Total: $733,600.00</span>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-gray-200 bg-gray-50">
          {TABS.map((tab, i) => (
            <div key={tab} className={`px-6 py-3 text-sm font-bold border-r border-gray-200 relative ${i === 2 ? 'text-[#212934] bg-white' : 'text-gray-400'}`}>
              {tab}
              {i === 2 && <motion.div layoutId="activeTab" className="absolute top-0 left-0 right-0 h-1 bg-[#FCB033]" />}
            </div>
          ))}
        </div>

        {/* Content */}
        <div className="p-8 flex-1 flex flex-col">
          <div className="flex justify-between items-center mb-6">
            <h3 className="text-xl font-bold text-[#212934]">Line Items</h3>
            <motion.div
              className="h-9 px-4 bg-[#212934] text-white rounded flex items-center text-sm font-medium"
              animate={{ scale: phase === 2 ? 0.95 : 1, backgroundColor: phase === 2 ? '#FCB033' : '#212934', color: phase === 2 ? '#212934' : '#ffffff' }}
            >
              Auto-Generate Lines
            </motion.div>
          </div>

          <div className="border border-gray-200 rounded-lg overflow-hidden flex-1">
            {/* Year band */}
            <div className="flex items-center justify-between px-4 py-2.5 bg-[#212934]">
              <span className="text-sm font-bold text-white tracking-wide">Year 2025</span>
              <span className="text-xs font-medium text-gray-300">4 items · $733,600.00</span>
            </div>
            <table className="w-full text-left">
              <thead className="bg-gray-50 border-b border-gray-200">
                <tr>
                  <th className="px-4 py-3 text-xs font-semibold text-gray-500 uppercase w-2/5">Label</th>
                  <th className="px-4 py-3 text-xs font-semibold text-gray-500 uppercase text-right">Time / Dist</th>
                  <th className="px-4 py-3 text-xs font-semibold text-gray-500 uppercase text-right">Units</th>
                  <th className="px-4 py-3 text-xs font-semibold text-gray-500 uppercase text-right">Rate</th>
                  <th className="px-4 py-3 text-xs font-semibold text-gray-500 uppercase text-right">Extension</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {LINE_ITEMS.map((line, i) => {
                  const showRow = phase >= 3 + i;
                  return (
                    <motion.tr 
                      key={i}
                      initial={{ opacity: 0, x: -20, backgroundColor: '#FCB03310' }}
                      animate={showRow ? { opacity: 1, x: 0, backgroundColor: '#ffffff' } : { opacity: 0, x: -20 }}
                      transition={{ duration: 0.4 }}
                    >
                      <td className="px-4 py-3 text-sm font-medium text-[#212934]">{line.label}</td>
                      <td className="px-4 py-3 text-sm text-gray-600 text-right tabular-nums">{line.td}</td>
                      <td className="px-4 py-3 text-sm text-gray-600 text-right tabular-nums">{line.units}</td>
                      <td className="px-4 py-3 text-sm text-gray-600 text-right tabular-nums">{line.rate}</td>
                      <td className="px-4 py-3 text-sm font-bold text-[#212934] text-right tabular-nums">{line.ext}</td>
                    </motion.tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

      </div>
    </motion.div>
  );
}