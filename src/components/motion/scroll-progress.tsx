"use client";

import { motion, useScroll, useSpring, useTransform } from "motion/react";

/** Thin page-progress bar pinned to the top edge. Decorative, hidden from assistive tech. */
export function ScrollProgress() {
  const { scrollYProgress } = useScroll();
  const scaleX = useSpring(scrollYProgress, { stiffness: 140, damping: 28, mass: 0.4 });
  // Animate the filled width instead of scaling the gradient itself. Scaling a
  // 2px fixed element can leave sub-pixel gaps while smooth scrolling updates it.
  const width = useTransform(scaleX, [0, 1], [0, 100], (value) => `${value}%`);

  return (
    <motion.div
      aria-hidden="true"
      style={{ width }}
      className="no-print fixed left-0 top-0 z-50 h-0.5 bg-gradient-to-r from-[var(--brand-violet)] via-[var(--brand-cyan)] to-[var(--brand-amber)]"
    />
  );
}
