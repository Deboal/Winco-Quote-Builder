import { motion } from 'framer-motion';
import { useState, useEffect } from 'react';

export function Scene5() {
  const [phase, setPhase] = useState(0);

  useEffect(() => {
    const timers = [
      setTimeout(() => setPhase(1), 500), // Scale up doc
      setTimeout(() => setPhase(2), 1500), // Show content
      setTimeout(() => setPhase(3), 2500), // Highlight total
      setTimeout(() => setPhase(4), 5500), // Exit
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
        className="w-[50vw] h-[85vh] bg-white shadow-2xl flex flex-col"
        initial={{ y: 100 }}
        animate={{ y: 0 }}
        transition={{ type: 'spring', damping: 25, stiffness: 200 }}
      >
        {/* Document Header */}
        <div className="bg-[#212934] text-white py-6 px-10 flex flex-col items-center justify-center relative">
          <h1 className="text-3xl font-black tracking-widest uppercase text-white mb-2">
            Winco Powerline Services
          </h1>
          <div className="absolute bottom-0 left-0 right-0 h-8 bg-[#FCB033] flex items-center justify-center translate-y-1/2">
            <span className="text-xs font-bold text-[#212934] uppercase tracking-widest">
              A Quanta Services Company — Industry Leading Precision
            </span>
          </div>
        </div>

        {/* Doc Body */}
        <div className="flex-1 px-16 py-12 flex flex-col">
          <div className="mt-4 mb-10 flex justify-between">
            <div className="text-xs text-gray-500 leading-relaxed">
              14476 Ehlen Rd NE<br/>
              Aurora, OR 97002<br/>
              (503) 678-2280
            </div>
            <div className="text-right">
              <h2 className="text-xl font-bold text-[#212934]">2025 PROJECT ESTIMATE</h2>
              <p className="text-sm text-gray-500 mt-1">Date: {new Date().toLocaleDateString()}</p>
            </div>
          </div>

          <div className="flex gap-16 mb-12">
            <div>
              <h3 className="text-xs font-bold text-gray-400 uppercase mb-2 border-b border-gray-200 pb-1">Prepared For</h3>
              <p className="text-sm font-bold text-[#212934]">Pacific Power</p>
              <p className="text-sm text-gray-500">Attn: Project Management</p>
            </div>
            <div>
              <h3 className="text-xs font-bold text-gray-400 uppercase mb-2 border-b border-gray-200 pb-1">Project Details</h3>
              <p className="text-sm font-bold text-[#212934]">Vantage-Pomona 230kV Rebuild</p>
              <p className="text-sm text-gray-500">Duration: 28 Weeks</p>
            </div>
          </div>

          <motion.div 
            className="flex-1"
            initial={{ opacity: 0 }}
            animate={{ opacity: phase >= 2 ? 1 : 0 }}
          >
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b-2 border-[#212934]">
                  <th className="py-2 text-xs font-bold text-[#212934] uppercase">Description</th>
                  <th className="py-2 text-xs font-bold text-[#212934] uppercase text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
                <tr><td className="py-3 text-sm text-gray-600">Mobilization / Demobilization</td><td className="py-3 text-sm font-medium text-[#212934] text-right">$45,000.00</td></tr>
                <tr><td className="py-3 text-sm text-gray-600">Foundation Install - Rock</td><td className="py-3 text-sm font-medium text-[#212934] text-right">$175,000.00</td></tr>
                <tr><td className="py-3 text-sm text-gray-600">Structure Assembly</td><td className="py-3 text-sm font-medium text-[#212934] text-right">$117,600.00</td></tr>
                <tr><td className="py-3 text-sm text-gray-600">Wire Stringing (Bundle)</td><td className="py-3 text-sm font-medium text-[#212934] text-right">$396,000.00</td></tr>
              </tbody>
            </table>
          </motion.div>

          <motion.div 
            className="mt-auto bg-[#212934] p-6 flex justify-between items-center"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: phase >= 3 ? 1 : 0, y: phase >= 3 ? 0 : 20 }}
          >
            <span className="text-white font-bold tracking-wider uppercase">Grand Total</span>
            <span className="text-2xl font-black text-[#FCB033]">$733,600.00</span>
          </motion.div>

        </div>
      </motion.div>
    </motion.div>
  );
}