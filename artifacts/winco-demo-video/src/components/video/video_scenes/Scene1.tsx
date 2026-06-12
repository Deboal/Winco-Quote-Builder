import { motion } from 'framer-motion';
import { useState, useEffect } from 'react';
import logoPng from '@/assets/winco-logo.png';

export function Scene1() {
  const [phase, setPhase] = useState(0);

  useEffect(() => {
    const timers = [
      setTimeout(() => setPhase(1), 500),
      setTimeout(() => setPhase(2), 1500), // Email filled
      setTimeout(() => setPhase(3), 2500), // Password filled
      setTimeout(() => setPhase(4), 3500), // Button press
      setTimeout(() => setPhase(5), 4500), // Exit
    ];
    return () => timers.forEach(t => clearTimeout(t));
  }, []);

  return (
    <motion.div
      className="absolute inset-0 flex items-center justify-center bg-gray-50"
      initial={{ opacity: 0, scale: 0.95 }}
      animate={{ opacity: phase >= 5 ? 0 : 1, scale: phase >= 5 ? 1.05 : 1 }}
      exit={{ opacity: 0, scale: 1.05 }}
      transition={{ duration: 0.8 }}
    >
      <motion.div
        className="w-[30vw] max-w-[400px] bg-white rounded-xl shadow-2xl overflow-hidden border border-gray-100"
        initial={{ y: 50, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 300, damping: 30, delay: 0.2 }}
      >
        <div className="p-8 pb-6 flex flex-col items-center border-b border-gray-100">
          <motion.img
            src={logoPng}
            className="h-12 w-auto mb-4"
            initial={{ scale: 0.8, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ type: 'spring', delay: 0.4 }}
          />
          <h1 className="text-2xl font-bold text-[#212934]">Quote Builder</h1>
          <p className="text-sm text-gray-500 mt-1">Secure Login</p>
        </div>

        <div className="p-8 flex flex-col gap-5">
          <div>
            <label className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1.5 block">
              Email Address
            </label>
            <div className="h-10 w-full bg-gray-50 border border-gray-200 rounded-md px-3 flex items-center">
              <span className="text-sm text-[#212934] font-medium tracking-wide">
                {phase >= 2 ? 'estimator@wincopowerline.com' : ''}
                {phase === 1 && <motion.span animate={{ opacity: [1, 0] }} transition={{ repeat: Infinity, duration: 0.8 }}>|</motion.span>}
              </span>
            </div>
          </div>

          <div>
            <label className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1.5 block">
              Password
            </label>
            <div className="h-10 w-full bg-gray-50 border border-gray-200 rounded-md px-3 flex items-center text-xl tracking-widest text-gray-400">
              {phase >= 3 ? '••••••••' : ''}
              {phase === 2 && <motion.span animate={{ opacity: [1, 0] }} transition={{ repeat: Infinity, duration: 0.8 }} className="text-sm font-medium tracking-wide text-[#212934]">|</motion.span>}
            </div>
          </div>

          <motion.div
            className="h-11 w-full bg-[#FCB033] rounded-md mt-2 flex items-center justify-center cursor-default shadow-sm"
            animate={{ scale: phase === 4 ? 0.97 : 1 }}
            transition={{ type: 'spring', stiffness: 500, damping: 15 }}
          >
            <span className="text-[#212934] font-bold text-sm">Sign In</span>
          </motion.div>
        </div>
      </motion.div>
    </motion.div>
  );
}