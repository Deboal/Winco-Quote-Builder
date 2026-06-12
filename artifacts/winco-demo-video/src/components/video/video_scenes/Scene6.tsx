import { motion } from 'framer-motion';
import { useState, useEffect } from 'react';

export function Scene6() {
  const [phase, setPhase] = useState(0);

  useEffect(() => {
    const timers = [
      setTimeout(() => setPhase(1), 500),  // Button appears
      setTimeout(() => setPhase(2), 1500), // Button clicked
      setTimeout(() => setPhase(3), 2000), // Files pop out
      setTimeout(() => setPhase(4), 5000), // Done
    ];
    return () => timers.forEach(t => clearTimeout(t));
  }, []);

  return (
    <motion.div
      className="absolute inset-0 flex items-center justify-center bg-[#212934] overflow-hidden"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 1 }}
    >
      <div className="relative flex flex-col items-center">
        
        <motion.div
          className="h-16 px-10 bg-[#FCB033] rounded-full flex items-center justify-center shadow-2xl relative z-10"
          initial={{ y: 50, opacity: 0, scale: 0.8 }}
          animate={{ 
            y: phase >= 1 ? 0 : 50, 
            opacity: phase >= 1 ? 1 : 0,
            scale: phase === 2 ? 0.9 : 1
          }}
          transition={{ type: 'spring', stiffness: 300, damping: 20 }}
        >
          <span className="text-[#212934] font-black tracking-widest uppercase text-lg">Produce Documents</span>
        </motion.div>

        {/* PDF File Icon */}
        <motion.div
          className="absolute top-1/2 left-1/2 w-24 h-32 bg-white rounded-lg shadow-xl border border-red-200 flex flex-col items-center justify-center p-2"
          initial={{ x: '-50%', y: '-50%', scale: 0, opacity: 0, rotate: 0 }}
          animate={{ 
            x: phase >= 3 ? '-200%' : '-50%', 
            y: phase >= 3 ? '-100%' : '-50%',
            scale: phase >= 3 ? 1 : 0,
            opacity: phase >= 3 ? 1 : 0,
            rotate: phase >= 3 ? -10 : 0
          }}
          transition={{ type: 'spring', damping: 15, stiffness: 200 }}
        >
          <div className="w-12 h-12 bg-red-100 rounded flex items-center justify-center mb-2">
            <span className="text-red-600 font-black">PDF</span>
          </div>
          <div className="h-1 w-full bg-gray-200 rounded mb-1"/>
          <div className="h-1 w-3/4 bg-gray-200 rounded"/>
        </motion.div>

        {/* Excel File Icon */}
        <motion.div
          className="absolute top-1/2 left-1/2 w-24 h-32 bg-white rounded-lg shadow-xl border border-green-200 flex flex-col items-center justify-center p-2"
          initial={{ x: '-50%', y: '-50%', scale: 0, opacity: 0, rotate: 0 }}
          animate={{ 
            x: phase >= 3 ? '100%' : '-50%', 
            y: phase >= 3 ? '-150%' : '-50%',
            scale: phase >= 3 ? 1 : 0,
            opacity: phase >= 3 ? 1 : 0,
            rotate: phase >= 3 ? 15 : 0
          }}
          transition={{ type: 'spring', damping: 15, stiffness: 200, delay: 0.1 }}
        >
          <div className="w-12 h-12 bg-green-100 rounded flex items-center justify-center mb-2">
            <span className="text-green-600 font-black">XLSX</span>
          </div>
          <div className="h-1 w-full bg-gray-200 rounded mb-1"/>
          <div className="h-1 w-5/6 bg-gray-200 rounded"/>
        </motion.div>

        {/* Particles */}
        {phase >= 3 && (
          <motion.div
            className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-64 h-64 border-2 border-[#FCB033] rounded-full"
            initial={{ scale: 0, opacity: 1 }}
            animate={{ scale: 2, opacity: 0 }}
            transition={{ duration: 1, ease: "easeOut" }}
          />
        )}

      </div>
    </motion.div>
  );
}