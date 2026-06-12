import { motion } from 'framer-motion';
import { useState, useEffect } from 'react';

const CREW = [
  { role: 'Foreman', count: 1, cost: '$85.50', sell: '$125.00' },
  { role: 'Lineman', count: 4, cost: '$72.25', sell: '$110.00' },
  { role: 'Apprentice', count: 2, cost: '$55.00', sell: '$85.00' },
];

export function Scene4() {
  const [phase, setPhase] = useState(0);

  useEffect(() => {
    const timers = [
      setTimeout(() => setPhase(1), 500), // Slide in
      setTimeout(() => setPhase(2), 1500), // Select local
      setTimeout(() => setPhase(3), 2500), // Add Foreman
      setTimeout(() => setPhase(4), 3000), // Add Linemen
      setTimeout(() => setPhase(5), 3500), // Add Apprentice
      setTimeout(() => setPhase(6), 4500), // Add to Quote click
      setTimeout(() => setPhase(7), 6500), // Exit
    ];
    return () => timers.forEach(t => clearTimeout(t));
  }, []);

  return (
    <motion.div
      className="absolute inset-0 flex flex-col bg-gray-50 pt-16 px-16 pb-8"
      initial={{ opacity: 0, x: 50 }}
      animate={{ opacity: phase >= 7 ? 0 : 1, x: phase >= 7 ? -50 : 0 }}
      exit={{ opacity: 0, x: -50 }}
      transition={{ duration: 0.8 }}
    >
      <div className="w-full max-w-[1200px] mx-auto flex flex-col h-full bg-white shadow-xl rounded-xl border border-gray-200 overflow-hidden">
        
        {/* App Header (Mock) */}
        <div className="h-14 bg-white border-b border-gray-200 flex items-center px-6 justify-between opacity-50">
          <div>
            <h2 className="text-lg font-bold text-[#212934]">Vantage-Pomona 230kV Rebuild</h2>
          </div>
        </div>
        <div className="flex border-b border-gray-200 bg-gray-50 opacity-50">
          <div className="px-6 py-3 text-sm font-bold border-r border-gray-200 text-gray-400">1. Info</div>
          <div className="px-6 py-3 text-sm font-bold border-r border-gray-200 text-gray-400">2. Pricing</div>
          <div className="px-6 py-3 text-sm font-bold border-r border-gray-200 text-gray-400">3. Line Items</div>
          <div className="px-6 py-3 text-sm font-bold border-r border-gray-200 text-[#212934] bg-white relative">4. Crew
            <div className="absolute top-0 left-0 right-0 h-1 bg-[#FCB033]" />
          </div>
        </div>

        {/* Crew Builder */}
        <div className="p-8 flex-1 flex flex-col relative">
          <h3 className="text-xl font-bold text-[#212934] mb-6">Lineman Rate Builder</h3>

          <div className="flex gap-8">
            {/* Left panel */}
            <div className="w-1/3 flex flex-col gap-6">
              <div>
                <label className="text-xs font-semibold text-gray-500 uppercase mb-2 block">Select IBEW Local</label>
                <div className="h-10 border border-gray-300 rounded px-3 flex items-center bg-white shadow-sm">
                  {phase >= 2 ? (
                    <motion.span initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="text-sm font-medium text-[#212934]">
                      IBEW Local 125 — Oregon
                    </motion.span>
                  ) : (
                    <span className="text-sm text-gray-400">Select...</span>
                  )}
                </div>
              </div>

              <motion.div 
                className="bg-gray-50 p-6 rounded-lg border border-gray-200 flex flex-col gap-4"
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: phase >= 2 ? 1 : 0, y: phase >= 2 ? 0 : 20 }}
              >
                <div className="flex justify-between">
                  <span className="text-sm text-gray-500">Base Burden</span>
                  <span className="text-sm font-medium text-[#212934]">42.5%</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-sm text-gray-500">Margin</span>
                  <span className="text-sm font-medium text-[#212934]">18.0%</span>
                </div>
                <div className="border-t border-gray-200 pt-4 flex justify-between items-center">
                  <span className="text-sm font-bold text-[#212934]">Blended Sell Rate</span>
                  <span className="text-xl font-bold text-[#FCB033]">$105.75 /hr</span>
                </div>
              </motion.div>
            </div>

            {/* Right panel - Matrix */}
            <motion.div 
              className="w-2/3 border border-gray-200 rounded-lg overflow-hidden flex flex-col"
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: phase >= 2 ? 1 : 0, x: phase >= 2 ? 0 : 20 }}
            >
              <table className="w-full text-left">
                <thead className="bg-[#212934] text-white">
                  <tr>
                    <th className="px-4 py-3 text-xs font-semibold uppercase">Classification</th>
                    <th className="px-4 py-3 text-xs font-semibold uppercase text-center">Count</th>
                    <th className="px-4 py-3 text-xs font-semibold uppercase text-right">Cost/hr</th>
                    <th className="px-4 py-3 text-xs font-semibold uppercase text-right">Sell/hr</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 bg-white">
                  {CREW.map((c, i) => {
                    const isActive = phase >= 3 + i;
                    return (
                      <tr key={i}>
                        <td className="px-4 py-4 text-sm font-medium text-[#212934]">{c.role}</td>
                        <td className="px-4 py-4">
                          <div className="flex items-center justify-center gap-3">
                            <div className="w-6 h-6 rounded bg-gray-100 flex items-center justify-center text-xs font-bold text-gray-400">-</div>
                            <span className="w-4 text-center text-sm font-bold text-[#212934]">
                              {isActive ? c.count : 0}
                            </span>
                            <motion.div 
                              className="w-6 h-6 rounded bg-[#212934] flex items-center justify-center text-xs font-bold text-white"
                              animate={{ scale: (phase === 3 + i) ? [1, 1.2, 1] : 1 }}
                              transition={{ duration: 0.3 }}
                            >+</motion.div>
                          </div>
                        </td>
                        <td className="px-4 py-4 text-sm text-gray-500 text-right">{isActive ? c.cost : '-'}</td>
                        <td className="px-4 py-4 text-sm font-bold text-[#FCB033] text-right">{isActive ? c.sell : '-'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <div className="mt-auto p-4 bg-gray-50 border-t border-gray-200 flex justify-end">
                <motion.div
                  className="h-10 px-6 rounded bg-[#FCB033] flex items-center font-bold text-sm text-[#212934] shadow-sm"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: phase >= 5 ? 1 : 0, scale: phase === 6 ? 0.95 : 1 }}
                >
                  Add Crew to Quote
                </motion.div>
              </div>
            </motion.div>
          </div>
        </div>

      </div>
    </motion.div>
  );
}