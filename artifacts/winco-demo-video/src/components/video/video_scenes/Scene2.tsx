import { motion } from 'framer-motion';
import { useState, useEffect } from 'react';

export function Scene2() {
  const [phase, setPhase] = useState(0);

  useEffect(() => {
    const timers = [
      setTimeout(() => setPhase(1), 500),
      setTimeout(() => setPhase(2), 1200), // Fill top fields
      setTimeout(() => setPhase(3), 2000), // Select pricing model
      setTimeout(() => setPhase(4), 3000), // Create workspace
      setTimeout(() => setPhase(5), 7200), // Exit
    ];
    return () => timers.forEach(t => clearTimeout(t));
  }, []);

  return (
    <motion.div
      className="absolute inset-0 flex items-center justify-center bg-gray-50"
      initial={{ opacity: 0, x: 100 }}
      animate={{ opacity: phase >= 5 ? 0 : 1, x: phase >= 5 ? -100 : 0 }}
      exit={{ opacity: 0, x: -100 }}
      transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
    >
      <div className="w-[60vw] max-w-[800px] bg-white rounded-xl shadow-xl border border-gray-200 overflow-hidden flex flex-col">
        {/* Header */}
        <div className="h-16 border-b border-gray-200 flex items-center px-6 bg-[#212934]">
          <h2 className="text-lg font-bold text-white tracking-wide">New Quote Workspace</h2>
        </div>

        <div className="p-8 flex gap-8">
          {/* Left Column */}
          <div className="flex-1 flex flex-col gap-6">
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: phase >= 1 ? 1 : 0, y: phase >= 1 ? 0 : 10 }}
              transition={{ delay: 0 }}
            >
              <label className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1.5 block">
                Customer / Utility
              </label>
              <div className="h-10 w-full bg-white border border-gray-200 rounded-md px-3 flex items-center">
                <span className="text-sm text-[#212934] font-medium">
                  {phase >= 2 ? 'Pacific Power' : ''}
                </span>
              </div>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: phase >= 1 ? 1 : 0, y: phase >= 1 ? 0 : 10 }}
              transition={{ delay: 0.1 }}
            >
              <label className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1.5 block">
                Project Name
              </label>
              <div className="h-10 w-full bg-white border border-gray-200 rounded-md px-3 flex items-center">
                <span className="text-sm text-[#212934] font-medium">
                  {phase >= 2 ? 'Vantage-Pomona 230kV Rebuild' : ''}
                </span>
              </div>
            </motion.div>

            <div className="flex gap-4">
              <motion.div className="flex-1"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: phase >= 1 ? 1 : 0, y: phase >= 1 ? 0 : 10 }}
                transition={{ delay: 0.2 }}
              >
                <label className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1.5 block">
                  Start Date
                </label>
                <div className="h-10 w-full bg-white border border-gray-200 rounded-md px-3 flex items-center text-sm text-[#212934]">
                  {phase >= 2 ? '04/15/2025' : ''}
                </div>
              </motion.div>
              <motion.div className="flex-1"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: phase >= 1 ? 1 : 0, y: phase >= 1 ? 0 : 10 }}
                transition={{ delay: 0.2 }}
              >
                <label className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1.5 block">
                  End Date
                </label>
                <div className="h-10 w-full bg-white border border-gray-200 rounded-md px-3 flex items-center text-sm text-[#212934]">
                  {phase >= 2 ? '10/27/2025' : ''}
                </div>
              </motion.div>
            </div>

            <motion.div
              className="flex items-center gap-2 text-xs text-gray-500"
              initial={{ opacity: 0 }}
              animate={{ opacity: phase >= 2 ? 1 : 0 }}
              transition={{ delay: 0.3 }}
            >
              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#FCB033]/15 text-[#212934] font-semibold">
                ≈ 28 weeks
              </span>
              <span>on project; pricing years are derived automatically.</span>
            </motion.div>
          </div>

          {/* Right Column (Pricing Model) */}
          <div className="flex-1 flex flex-col gap-4 border-l border-gray-100 pl-8">
            <h3 className="text-sm font-bold text-[#212934] uppercase tracking-wider">Pricing Model</h3>
            
            <motion.div
              className={`p-4 rounded-lg border-2 flex flex-col gap-1 ${phase >= 3 ? 'border-gray-200 bg-white opacity-50' : 'border-[#FCB033] bg-[#FCB033]/5'}`}
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: phase >= 1 ? (phase >= 3 ? 0.5 : 1) : 0, x: phase >= 1 ? 0 : 20 }}
              transition={{ delay: 0.3 }}
            >
              <span className="font-bold text-[#212934] text-sm">Standard Rate Schedule</span>
              <span className="text-xs text-gray-500">Fixed annual rates based on configured schedules.</span>
            </motion.div>

            <motion.div
              className={`p-4 rounded-lg border-2 flex flex-col gap-1 relative overflow-hidden ${phase >= 3 ? 'border-[#FCB033] bg-[#FCB033]/5' : 'border-gray-200 bg-white'}`}
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: phase >= 1 ? 1 : 0, x: phase >= 1 ? 0 : 20 }}
              transition={{ delay: 0.4 }}
            >
              {phase >= 3 && (
                <motion.div className="absolute inset-0 bg-[#FCB033]/10" layoutId="pricing-highlight" />
              )}
              <span className="font-bold text-[#212934] text-sm relative z-10">Large Project Pricing</span>
              <span className="text-xs text-gray-500 relative z-10">Cost-buildup approach with configurable margins.</span>
            </motion.div>

            <div className="mt-auto pt-4 flex justify-end">
              <motion.div
                className="h-10 px-6 bg-[#FCB033] rounded-md flex items-center justify-center"
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ 
                  opacity: phase >= 2 ? 1 : 0, 
                  scale: phase >= 4 ? 0.95 : (phase >= 2 ? 1 : 0.9),
                }}
                transition={{ type: 'spring', stiffness: 400 }}
              >
                <span className="text-[#212934] font-bold text-sm">Create Workspace</span>
              </motion.div>
            </div>
          </div>
        </div>
      </div>
    </motion.div>
  );
}