import React from 'react';
import { motion } from 'framer-motion';

interface PikoMascotProps {
  /** Pixel size of the mascot (square). */
  size?: number;
  /** thinking = searching/typing animation, idle = gentle float + blink. */
  state?: 'idle' | 'thinking';
  className?: string;
}

/**
 * Cute animated ぴこ AI mascot (cartoon robot) used in the chat welcome screen
 * and while ぴこ AI is searching for an answer.
 */
export const PikoMascot: React.FC<PikoMascotProps> = ({ size = 64, state = 'idle', className }) => {
  const thinking = state === 'thinking';
  return (
    <motion.div
      className={className}
      style={{ width: size, height: size }}
      initial={{ opacity: 0, scale: 0.8 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
      aria-hidden="true"
    >
      <motion.svg
        viewBox="0 0 120 120"
        width={size}
        height={size}
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        animate={{ y: thinking ? [0, -5, 0] : [0, -3, 0] }}
        transition={{ duration: thinking ? 1.1 : 2.4, repeat: Infinity, ease: 'easeInOut' }}
        style={{ willChange: 'transform' }}
      >
        <defs>
          <linearGradient id="pikoBodyGrad" x1="20" y1="24" x2="100" y2="104" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#818cf8" />
            <stop offset="55%" stopColor="#6366f1" />
            <stop offset="100%" stopColor="#38bdf8" />
          </linearGradient>
          <linearGradient id="pikoFaceGrad" x1="32" y1="40" x2="88" y2="92" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="100%" stopColor="#eef2ff" />
          </linearGradient>
        </defs>

        {/* Soft glow under mascot */}
        <motion.ellipse
          cx="60"
          cy="112"
          rx="26"
          ry="5"
          fill="#6366f1"
          opacity="0.18"
          animate={{ rx: thinking ? [26, 21, 26] : [26, 24, 26], opacity: thinking ? [0.22, 0.12, 0.22] : [0.18, 0.14, 0.18] }}
          transition={{ duration: thinking ? 1.1 : 2.4, repeat: Infinity, ease: 'easeInOut' }}
        />

        {/* Antenna */}
        <line x1="60" y1="26" x2="60" y2="14" stroke="#6366f1" strokeWidth="4" strokeLinecap="round" />
        <motion.circle
          cx="60"
          cy="11"
          r="6"
          fill="#fbbf24"
          animate={{
            r: thinking ? [6, 7.5, 6] : [6, 6.8, 6],
            opacity: thinking ? [1, 0.65, 1] : [1, 0.85, 1],
          }}
          transition={{ duration: thinking ? 0.7 : 1.8, repeat: Infinity, ease: 'easeInOut' }}
        />
        <motion.circle
          cx="60"
          cy="11"
          r="11"
          fill="#fbbf24"
          opacity="0.22"
          animate={{ r: thinking ? [10, 16, 10] : [10, 13, 10], opacity: thinking ? [0.3, 0, 0.3] : [0.22, 0.06, 0.22] }}
          transition={{ duration: thinking ? 1.1 : 2.4, repeat: Infinity, ease: 'easeOut' }}
        />

        {/* Ears / side pods */}
        <motion.circle
          cx="22"
          cy="66"
          r="8"
          fill="#818cf8"
          animate={{ scale: thinking ? [1, 1.12, 1] : 1 }}
          transition={{ duration: 0.9, repeat: Infinity, ease: 'easeInOut' }}
          style={{ transformOrigin: '22px 66px' }}
        />
        <motion.circle
          cx="98"
          cy="66"
          r="8"
          fill="#38bdf8"
          animate={{ scale: thinking ? [1, 1.12, 1] : 1 }}
          transition={{ duration: 0.9, repeat: Infinity, ease: 'easeInOut', delay: 0.15 }}
          style={{ transformOrigin: '98px 66px' }}
        />

        {/* Head / body */}
        <rect x="20" y="28" width="80" height="76" rx="34" fill="url(#pikoBodyGrad)" />
        <rect x="20" y="28" width="80" height="76" rx="34" fill="white" opacity="0.08" />

        {/* Face screen */}
        <rect x="31" y="41" width="58" height="48" rx="22" fill="url(#pikoFaceGrad)" />

        {/* Eyes with smooth blink */}
        <motion.g
          animate={{ scaleY: thinking ? [1, 1, 0.12, 1] : [1, 1, 0.12, 1] }}
          transition={{ duration: thinking ? 1.6 : 4, times: [0, 0.86, 0.92, 1], repeat: Infinity, ease: 'easeInOut' }}
          style={{ transformOrigin: '60px 62px' }}
        >
          <motion.circle
            cx="46"
            cy="60"
            r="5"
            fill="#312e81"
            animate={thinking ? { cx: [46, 48, 46] } : { cx: 46 }}
            transition={{ duration: 1.4, repeat: Infinity, ease: 'easeInOut' }}
          />
          <motion.circle
            cx="74"
            cy="60"
            r="5"
            fill="#312e81"
            animate={thinking ? { cx: [74, 76, 74] } : { cx: 74 }}
            transition={{ duration: 1.4, repeat: Infinity, ease: 'easeInOut' }}
          />
          <circle cx="47.6" cy="58.2" r="1.7" fill="white" />
          <circle cx="75.6" cy="58.2" r="1.7" fill="white" />
        </motion.g>

        {/* Cheeks */}
        <circle cx="39" cy="72" r="4" fill="#fda4af" opacity="0.55" />
        <circle cx="81" cy="72" r="4" fill="#fda4af" opacity="0.55" />

        {/* Mouth: smiling line that gently opens while thinking */}
        {thinking ? (
          <motion.ellipse
            cx="60"
            cy="77"
            rx="6"
            ry="2.6"
            fill="#312e81"
            animate={{ ry: [2.2, 4.4, 2.2] }}
            transition={{ duration: 0.8, repeat: Infinity, ease: 'easeInOut' }}
          />
        ) : (
          <motion.path
            d="M52 75.5 Q60 82.5 68 75.5"
            stroke="#312e81"
            strokeWidth="3.6"
            strokeLinecap="round"
            fill="none"
            animate={{ d: ['M52 75.5 Q60 82.5 68 75.5', 'M52 76 Q60 80.5 68 76', 'M52 75.5 Q60 82.5 68 75.5'] }}
            transition={{ duration: 3, repeat: Infinity, ease: 'easeInOut' }}
          />
        )}

        {/* Orbiting sparkle dots while thinking */}
        {thinking && (
          <motion.g
            animate={{ rotate: 360 }}
            transition={{ duration: 2.2, repeat: Infinity, ease: 'linear' }}
            style={{ transformOrigin: '60px 66px' }}
          >
            <circle cx="60" cy="10" r="0" />
            <circle cx="108" cy="58" r="3.2" fill="#a5b4fc" />
            <circle cx="12" cy="78" r="2.6" fill="#7dd3fc" />
          </motion.g>
        )}
      </motion.svg>
    </motion.div>
  );
};

export default PikoMascot;
